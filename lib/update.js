/**
 * update.js — 用户侧的版本检查：面板「检测更新」+ 状态条提示。
 *
 * 与 patches/sync-upstream.mjs 的分工（两者别混）：
 *   · sync-upstream.mjs 是**维护者**用的：拉上游 dsh-infinite-gen-n 的新版，重 vendor、
 *     重抽补丁表、重算封印，把本仓库自己更新一遍。
 *   · 本文件是**用户**用的：问 GitHub「你这个仓库有没有新 tag」，有就提示，
 *     点「更新」时 git pull + 重跑 install.sh。
 *
 * 两者查的不是同一个仓库：
 *   上游 = Minglink/dsh-infinite-gen-n（本插件的来源）
 *   本仓库 = package.json 的 dsh.repo（用户装的这个）
 *
 * 三条纪律：
 *   1. 检查更新是**唯一**会联网的地方（除了维护者的 sync 脚本）。破甲动作本身零网络。
 *   2. 失败不报错、不阻塞：网络不通、GitHub 限流、离线都只是「查不到」，
 *      面板照常用，状态条不冒红。
 *   3. 结果落盘带 TTL（默认 6 小时）。面板每 30 秒刷一次，不能每次都打 GitHub——
 *      匿名 API 只有 60 次/小时，一次刷屏就用完了。
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { gennDir, readJson, writeJson, pluginRoot } from './home.js'
import { RUNNING_VERSION, cmpVersion } from './version.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PKG_ROOT = path.dirname(HERE)

/** 检查结果缓存 TTL：6 小时。面板刷得再勤也不会把匿名配额打光。 */
export const UPDATE_TTL_MS = 6 * 60 * 60 * 1000

/** 状态文件：<DSH_HOME>/dsh-genn/update-check.json */
export function updateStatePath(home) {
  return path.join(gennDir(home), 'update-check.json')
}

/** 本仓库地址（用户装的那个），从 package.json 的 dsh.repo 取。 */
export function selfRepo() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8'))
    const repo = String(pkg.dsh?.repo || pkg.repository?.url || '')
    const m = /github\.com[/:]([^/]+)\/([^/.]+)/.exec(repo)
    return m ? { owner: m[1], name: m[2], url: `https://github.com/${m[1]}/${m[2]}` } : null
  } catch {
    return null
  }
}

/** 上游仓库地址（署名与维护者同步用）。 */
export function upstreamRepo() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8'))
    const repo = String(pkg.upstream?.repo || '')
    const m = /^([^/]+)\/([^/]+)$/.exec(repo)
    return m ? { owner: m[1], name: m[2], url: `https://github.com/${m[1]}/${m[2]}` } : null
  } catch {
    return null
  }
}

export function readUpdateState(home) {
  const raw = readJson(updateStatePath(home), null)
  if (!raw || typeof raw !== 'object') return null
  return {
    checkedAt: typeof raw.checkedAt === 'string' ? raw.checkedAt : '',
    latestTag: typeof raw.latestTag === 'string' ? raw.latestTag : '',
    latestVersion: typeof raw.latestVersion === 'string' ? raw.latestVersion : '',
    currentVersion: typeof raw.currentVersion === 'string' ? raw.currentVersion : '',
    available: raw.available === true,
    htmlUrl: typeof raw.htmlUrl === 'string' ? raw.htmlUrl : '',
    publishedAt: typeof raw.publishedAt === 'string' ? raw.publishedAt : '',
    notes: typeof raw.notes === 'string' ? raw.notes : '',
    source: typeof raw.source === 'string' ? raw.source : '',
    error: typeof raw.error === 'string' ? raw.error : '',
    // 上游（维护者侧）
    upstreamTag: typeof raw.upstreamTag === 'string' ? raw.upstreamTag : '',
    upstreamVersion: typeof raw.upstreamVersion === 'string' ? raw.upstreamVersion : '',
    upstreamAvailable: raw.upstreamAvailable === true,
    upstreamHtmlUrl: typeof raw.upstreamHtmlUrl === 'string' ? raw.upstreamHtmlUrl : '',
    upstreamError: typeof raw.upstreamError === 'string' ? raw.upstreamError : '',
  }
}

export function writeUpdateState(home, value) {
  try {
    writeJson(updateStatePath(home), value)
    return true
  } catch {
    return false
  }
}

/** 缓存还新鲜吗。 */
export function isFresh(state, now = Date.now()) {
  if (!state || !state.checkedAt) return false
  const at = Date.parse(state.checkedAt)
  if (!Number.isFinite(at)) return false
  return now - at < UPDATE_TTL_MS
}

/**
 * 缓存能不能直接用。
 *
 * 关键：**查失败的结果不进缓存**。
 * 实测踩过：仓库刚建、还没打 tag 时查了一次 → error='no-release-no-tag' 落盘 →
 * 之后打完 tag，6 小时内面板还显示「已是最新」，用户以为没新版。
 * 所以只有「真的查到了版本号」的结果才算可用缓存；失败/无版本的下次重查。
 */
export function isUsable(state) {
  if (!state) return false
  if (!state.latestVersion) return false
  return true
}

/**
 * 用 node 的 https 问 GitHub（不依赖 curl，Termux/proot 上 curl 参数不一致）。
 * 只读，不写任何东西。
 *
 * 三级回退（顺序不能换）：
 *   1. releases/latest —— 有 release 就它最准（带发布说明与 html_url）；
 *   2. tags?per_page=1 —— 只有 tag 没 release 时用这个（刚建仓库常见）；
 *   3. package.json 的 version —— 网络不通时退回「查不到」，不阻塞。
 * 只查 releases/latest 会在「有 tag 没 release」的仓库上永远返回 no-release，
 * 用户以为「已是最新」，实际早就有新版了。
 *
 * @returns {Promise<{ok:boolean, tag?:string, version?:string, htmlUrl?:string, publishedAt?:string, notes?:string, source?:string, error?:string}>}
 */
export function fetchLatest(owner, name, { timeoutMs = 12_000, token = '' } = {}) {
  const headers = {
    // GitHub 对没有 User-Agent 的请求直接 403（文案是 "Request forbidden by administrative rules"）
    'User-Agent': 'dsh-genn-go-update-check',
    Accept: 'application/vnd.github+json',
  }
  if (token) headers.Authorization = 'Bearer ' + token

  const getJson = (pathname) =>
    new Promise((resolve) => {
      const url = new URL(`https://api.github.com/repos/${owner}/${name}${pathname}`)
      let done = false
      const finish = (v) => {
        if (!done) {
          done = true
          resolve(v)
        }
      }
      import('node:https')
        .then((https) => {
          const req = https.get(url, { headers, timeout: timeoutMs }, (res) => {
            const chunks = []
            res.on('data', (c) => chunks.push(c))
            res.on('end', () => {
              const body = Buffer.concat(chunks).toString('utf8')
              if (res.statusCode !== 200) {
                finish({ ok: false, status: res.statusCode, body: body.slice(0, 160) })
                return
              }
              try {
                finish({ ok: true, json: JSON.parse(body) })
              } catch (error) {
                finish({ ok: false, status: 0, body: 'parse: ' + String((error && error.message) || error) })
              }
            })
          })
          req.on('timeout', () => req.destroy(new Error('timeout')))
          req.on('error', (error) => finish({ ok: false, status: 0, body: String((error && error.message) || error).slice(0, 160) }))
        })
        .catch((error) => finish({ ok: false, status: 0, body: String((error && error.message) || error) }))
    })

  return (async () => {
    // 1) release
    const rel = await getJson('/releases/latest')
    if (rel.ok && rel.json && rel.json.tag_name) {
      const tag = String(rel.json.tag_name)
      return {
        ok: true,
        source: 'release',
        tag,
        version: tag.replace(/^v/, ''),
        htmlUrl: String(rel.json.html_url || ''),
        publishedAt: String(rel.json.published_at || ''),
        notes: String(rel.json.body || '').slice(0, 1200),
      }
    }

    // 2) tags
    const tags = await getJson('/tags?per_page=20')
    if (tags.ok && Array.isArray(tags.json) && tags.json.length) {
      // tags 是按名字排的，不是按版本：挑版本号最大的那个
      const versions = tags.json
        .map((t) => String(t.name || ''))
        .filter((n) => /^v?\d+\.\d+/.test(n))
        .map((n) => ({ tag: n, version: n.replace(/^v/, '') }))
      if (versions.length) {
        versions.sort((a, b) => cmpVersion(b.version, a.version))
        const best = versions[0]
        return {
          ok: true,
          source: 'tag',
          tag: best.tag,
          version: best.version,
          htmlUrl: `https://github.com/${owner}/${name}/releases/tag/${best.tag}`,
          publishedAt: '',
          notes: '',
        }
      }
    }

    // 3) 都没有
    // 404 在两种情况下都正常：仓库还没有任何 release，也还没有任何 tag（刚建的空仓库）。
    // 这不是错误——它就是「没有可比的版本」，报「已是最新」比报错更贴近事实。
    const relNotFound = rel.status === 404
    const tagsNotFound = !tags.ok && tags.status === 404
    const tagsEmpty = tags.ok && Array.isArray(tags.json) && tags.json.length === 0
    if (relNotFound && (tagsNotFound || tagsEmpty)) {
      return { ok: false, error: 'no-release-no-tag' }
    }
    return {
      ok: false,
      error: `http ${rel.status || tags.status || 0}: ${String(rel.body || tags.body || '').slice(0, 120)}`,
    }
  })()
}

/**
 * 检查一次（带缓存）。不传 force 就用缓存。
 * @returns {Promise<object>} 检查结果（总是返回对象，失败也返回 { ok:false, error }）
 */
/**
 * 检查一次（带缓存）。不传 force 就用缓存。
 *
 * **同时查两个仓库**，这是关键：
 *   · self     = 本仓库（用户能直接拉的那个）
 *   · upstream = 上游（要维护者先移植才能到用户手上）
 *
 * 只查 self 会造成「上游发了新版、用户面板显示已是最新、其实永远收不到」的假象。
 * 两个结果分开存、分开显示：self 有新版本 → 给「更新」按钮；
 * upstream 有新版本 → 只提示「等维护者移植」，不给按钮（用户点也拉不到）。
 *
 * @returns {Promise<object>}
 */
export async function checkUpdate(home, opts = {}) {
  const cached = readUpdateState(home)
  if (!opts.force && isFresh(cached) && isUsable(cached)) return { ...cached, cached: true }

  const self = opts.repo || selfRepo()
  const up = opts.upstream || upstreamRepo()
  const token = String(opts.token || process.env.GENN_GH_TOKEN || '').trim()

  const now = new Date().toISOString()
  const out = {
    checkedAt: now,
    currentVersion: RUNNING_VERSION,
    // 本仓库
    latestTag: '',
    latestVersion: '',
    available: false,
    htmlUrl: '',
    publishedAt: '',
    notes: '',
    source: '',
    error: '',
    // 上游
    upstreamTag: '',
    upstreamVersion: '',
    upstreamAvailable: false,
    upstreamHtmlUrl: '',
    upstreamError: '',
  }

  if (!self) {
    out.error = 'no-repo'
  } else {
    const r = await fetchLatest(self.owner, self.name, { token })
    out.latestTag = r.tag || ''
    out.latestVersion = r.version || ''
    out.htmlUrl = r.htmlUrl || ''
    out.publishedAt = r.publishedAt || ''
    out.notes = r.notes || ''
    out.source = r.source || ''
    out.error = r.ok ? '' : String(r.error || 'unknown')
    if (r.ok && r.version) out.available = cmpVersion(r.version, RUNNING_VERSION) > 0
  }

  if (up) {
    const u = await fetchLatest(up.owner, up.name, { token })
    out.upstreamTag = u.tag || ''
    out.upstreamVersion = u.version || ''
    out.upstreamHtmlUrl = u.htmlUrl || ''
    out.upstreamError = u.ok ? '' : String(u.error || 'unknown')
    // 上游比本仓库当前版本新 → 说明「有新版可移植，但还没移植进来」
    if (u.ok && u.version) out.upstreamAvailable = cmpVersion(u.version, RUNNING_VERSION) > 0
  } else {
    out.upstreamError = 'no-upstream'
  }

  writeUpdateState(home, out)
  return { ...out, cached: false }
}

/**
 * 面板/状态条要的一行字。没有更新就返回空串（状态条自己隐藏）。
 *
 * 三种情况分开说，别混成一句：
 *   · 本仓库有新版本 → 用户能直接点「更新」
 *   · 只有上游有新版本 → 用户点也拉不到，要说清「等维护者移植」
 *   · 两者都没有 → 空串
 */
export function updateLine(state) {
  if (!state) return ''
  // 仓库还没有任何 release / tag：不是错误，但也不提示（没有可更新的东西）
  if (state.error === 'no-release-no-tag') return ''
  if (state.available) return '有新版本 ' + (state.latestVersion || state.latestTag) + '（当前 ' + RUNNING_VERSION + '），点「更新」'
  if (state.upstreamAvailable) {
    return '上游已发 ' + (state.upstreamVersion || state.upstreamTag) + '，还没移植到本插件（等维护者同步）'
  }
  if (state.error && !state.latestVersion) {
    // 查不到不打扰用户：只有手动点「检测更新」才显示原因
    return ''
  }
  return ''
}

/**
 * 执行更新：git pull + 重跑 install.sh。
 *
 * 为什么不是「自动下载覆盖」：补丁表是照具体引擎源码写的，换版本要人看一眼 probe 结果。
 * 所以这里只做「拉代码 + 装插件」，补丁层交给用户决定要不要重打
 * （install.sh 默认会 probe，版本不在适配表就跳过补丁）。
 *
 * @returns {Promise<{ok:boolean, steps:Array<{step:string,ok:boolean,out:string}>, error?:string}>}
 */
export function runUpdate(home, opts = {}) {
  const root = pluginRoot()
  const steps = []

  const run = (cmd, args, cwd) =>
    new Promise((resolve) => {
      execFile(cmd, args, { cwd, timeout: 180_000, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
        resolve({
          ok: !error,
          out: (String(stdout || '') + String(stderr || '')).slice(-2000),
          error: error ? String(error.message || error) : '',
        })
      })
    })

  return (async () => {
    // 1) git pull（只在 git 安装时；npm 安装没有 .git）
    if (fs.existsSync(path.join(root, '.git'))) {
      const pull = await run('git', ['pull', '--ff-only'], root)
      steps.push({ step: 'git pull', ok: pull.ok, out: pull.out })
      if (!pull.ok) return { ok: false, steps, error: 'git pull 失败（本地有改动？先 git stash）' }
    } else {
      steps.push({ step: 'git pull', ok: true, out: '不是 git 安装，跳过' })
    }

    // 2) install.sh（重装插件 + 按适配表打补丁）
    const sh = path.join(root, 'install.sh')
    if (!fs.existsSync(sh)) {
      steps.push({ step: 'install.sh', ok: false, out: '找不到 install.sh' })
      return { ok: false, steps, error: '找不到 install.sh' }
    }
    const inst = await run('sh', [sh], root)
    steps.push({ step: 'install.sh', ok: inst.ok, out: inst.out })
    if (!inst.ok) return { ok: false, steps, error: 'install.sh 失败，看输出' }

    // 3) 清掉更新缓存，让面板重新查
    writeUpdateState(home, { checkedAt: '', currentVersion: RUNNING_VERSION, available: false })
    steps.push({ step: 'clear-cache', ok: true, out: '' })
    return { ok: true, steps, needRestart: true }
  })()
}

/** 给工具/面板用的一句话摘要。 */
export function updateSummary(home) {
  const s = readUpdateState(home)
  if (!s) {
    // 从没查过：current 也要填，否则面板显示 "undefined"
    return {
      checked: false, at: '', current: RUNNING_VERSION,
      latest: '', available: false, line: '', error: '', htmlUrl: '', cached: false,
      upstreamLatest: '', upstreamAvailable: false, upstreamUrl: '', upstreamError: '',
    }
  }
  return {
    checked: Boolean(s.checkedAt),
    at: s.checkedAt,
    current: s.currentVersion || RUNNING_VERSION,
    latest: s.latestVersion || '',
    available: Boolean(s.available),
    line: updateLine(s),
    error: s.error || '',
    htmlUrl: s.htmlUrl || '',
    cached: isFresh(s),
    upstreamLatest: s.upstreamVersion || '',
    upstreamAvailable: Boolean(s.upstreamAvailable),
    upstreamUrl: s.upstreamHtmlUrl || '',
    upstreamError: s.upstreamError || '',
  }
}
