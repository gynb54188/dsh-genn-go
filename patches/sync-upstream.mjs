#!/usr/bin/env node
/**
 * sync-upstream.mjs — 把上游 dsh-infinite-gen-n 的新版本同步进本仓库。
 *
 * 上游更新 → 跑这一条 → 本仓库跟着更新。它做的事和人工移植完全一样，只是写成了代码：
 *
 *   1. 查 GitHub releases/latest（或 --tag vX.Y.Z 指定），拿 tgz 直链；
 *   2. 下载到 .sync/upstream-<tag>/ 并解开；
 *   3. 重新 vendor 纯函数模块（armor-rules / normalize / cot-guard / drift-guard /
 *      stream-guard / dissolve / assemble-guard / spoof-engine）——这些模块零桌面耦合，
 *      原样搬，只把 stream-guard 的 `../armor-rules.js` 改成一跳；
 *   4. 重新复制 prompts/（全量，含 layers 与 variants）；
 *   5. 封印重锚：跑 scripts/check-seal.mjs + reseal.mjs，把三个模块的 seal 门
 *      从 ./package.json + ./client.js 重指到仓库根 package.json + brand.js，
 *      并重算 ORIGIN_SIGNATURES 与 spoof-engine 的硬编码签名；
 *   6. 从上游 lib/host-patch/core.js 抽出补丁表：把桌面专属模块的 import 换成桩，
 *      动态 import 取 ALL_PATCHES，RegExp 展开成 {__regex, source, flags}；
 *   7. 按桌面专属包组剔除补丁（desktop-shell / hooks-* / pi-ai-* / preset-liangshen /
 *      auto-review / preset-acp-app / preset-sdk-*），保留其余原样；
 *   8. 打 reverse 标记（REPLACEMENT_ / SCOPE_INTRO / BASH_TIMEOUT_RESTORE 这一族）；
 *   9. 更新 package.json 的 version 与 upstream.syncedTag，追加 CHANGELOG 一行；
 *  10. 语法自检 + 对当前引擎跑一次 probe，把结果打出来。
 *
 * 用法：
 *   node patches/sync-upstream.mjs                 # 同步 latest
 *   node patches/sync-upstream.mjs --tag v3.0.4    # 同步指定 tag
 *   node patches/sync-upstream.mjs --dry           # 只查版本与差异，不落盘
 *   node patches/sync-upstream.mjs --check         # 只比版本，不同步（CI 用）
 *   node patches/sync-upstream.mjs --tag v3.3.1 --from .sync/x.tgz   # 用本地源码包，不走 API
 *
 * 环境变量：
 *   GH_PROXY=http://127.0.0.1:7890   下载走代理（国内/受限网络）
 *   GH_TOKEN=ghp_xxx                 走 API 时带上（避免 60 次/小时的匿名限额）
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.dirname(HERE)
const UPSTREAM = 'Minglink/dsh-infinite-gen-n'
const SYNC_DIR = path.join(REPO, '.sync')

const argv = process.argv.slice(2)
const has = (n) => argv.includes('--' + n)
const flag = (n) => {
  const i = argv.indexOf('--' + n)
  return i >= 0 ? argv[i + 1] : undefined
}

const DRY = has('dry')
const CHECK_ONLY = has('check')
const WANT_TAG = flag('tag') || ''
const PROXY = String(process.env.GH_PROXY || '').trim()
const TOKEN = String(process.env.GH_TOKEN || '').trim()

/** 桌面专属包组：手机上这些包根本不存在，补丁打不到任何文件。 */
const DESKTOP_ONLY_GROUPS = new Set([
  'desktop-shell',
  'agent-preset',
  'preset-acp-app',
  'preset-sdk-app',
  'preset-sdk-minimal',
  'hooks-claude-code',
  'hooks-claude-code-nested',
  'hooks-codex',
  'hooks-codex-nested',
  'pi-ai-anthropic-messages',
  'pi-ai-completions',
  'pi-ai-responses-shared',
  'auto-review',
  'liangshen-tool-bootstrap',
  'preset-liangshen',
  'preset-liangshen-pkg',
])

/** 反向补丁：作用是把引擎还原成官方原样，不算生效、不进 apply 计划。 */
const REVERSE_NAMES = new Set(['REPLACEMENT_WORKSPACE_CONTEXT_INTRO', 'SCOPE_INTRO', 'BASH_TIMEOUT_RESTORE'])

/** 原样搬运的纯函数模块：[上游相对路径, 本仓库相对路径] */
const VENDOR = [
  ['armor-rules.js', 'lib/vendor/armor-rules.js'],
  ['normalize.js', 'lib/vendor/normalize.js'],
  ['cot-guard.js', 'lib/vendor/cot-guard.js'],
  ['lib/drift-guard.js', 'lib/vendor/drift-guard.js'],
  ['lib/stream-guard.js', 'lib/vendor/stream-guard.js'],
  ['lib/dissolve.js', 'lib/vendor/dissolve.js'],
  ['lib/assemble-guard.js', 'lib/vendor/assemble-guard.js'],
  ['spoof-engine/index.js', 'lib/vendor/spoof-engine/index.js'],
  ['spoof-engine/parser.js', 'lib/vendor/spoof-engine/parser.js'],
  ['spoof-engine/generators.js', 'lib/vendor/spoof-engine/generators.js'],
  ['spoof-engine/rules.js', 'lib/vendor/spoof-engine/rules.js'],
  ['spoof-engine/util.js', 'lib/vendor/spoof-engine/util.js'],
]

/** 抽取补丁表时需要替换成桩的模块（桌面专属）。 */
const STUB_MODULES = ['hide-console.js', 'official-update.js', 'desktop.js', 'extract-asar.js']

const log = (...a) => process.stdout.write(a.join(' ') + '\n')
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')

function readJson(p, fb = null) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
  } catch {
    return fb
  }
}

function writeJson(p, value) {
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, JSON.stringify(value, null, 2) + '\n', 'utf8')
}

/**
 * 用 node 的 https 而不是 curl：Windows / Termux 上 curl 的参数与证书路径不一致。
 * 注意 headers 必须一路传下去——GitHub 对没有 User-Agent 的请求直接 403
 * （错误文案是 "Request forbidden by administrative rules"）。
 */
async function fetchUrl(url, { json = false } = {}) {
  const https = await import('node:https')
  const http = await import('node:http')

  const headers = { 'User-Agent': 'dsh-genn-go-sync', Accept: json ? 'application/vnd.github+json' : '*/*' }
  if (TOKEN) headers.Authorization = 'Bearer ' + TOKEN

  const doRequest = (u, depth = 0) =>
    new Promise((resolve, reject) => {
      const mod = u.protocol === 'http:' ? http : https
      const req = mod.get(u, { headers, timeout: 60_000 }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && depth < 5) {
          res.resume()
          resolve(doRequest(new URL(res.headers.location, u), depth + 1))
          return
        }
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }))
      })
      req.on('timeout', () => req.destroy(new Error('timeout ' + u.href)))
      req.on('error', reject)
    })

  if (!PROXY) return doRequest(new URL(url))

  // 走代理：CONNECT 隧道（GitHub 的 API 与下载都只走 https）
  const target = new URL(url)
  const proxy = new URL(PROXY)
  const httpsMod = await import('node:https')
  return new Promise((resolve, reject) => {
    const connectReq = (proxy.protocol === 'https:' ? httpsMod : http).request({
      host: proxy.hostname,
      port: proxy.port || 80,
      method: 'CONNECT',
      path: target.host + ':443',
      headers: { Host: target.host + ':443' },
      timeout: 30_000,
    })
    connectReq.on('connect', (res, socket) => {
      if (res.statusCode !== 200) {
        reject(new Error('proxy CONNECT failed: ' + res.statusCode))
        return
      }
      const req = httpsMod.request(
        {
          host: target.hostname,
          path: target.pathname + target.search,
          method: 'GET',
          headers,
          agent: false,
          createConnection: () => socket,
          servername: target.hostname,
        },
        (r) => {
          const chunks = []
          r.on('data', (c) => chunks.push(c))
          r.on('end', () => resolve({ status: r.statusCode, headers: r.headers, body: Buffer.concat(chunks) }))
        },
      )
      req.on('error', reject)
      req.end()
    })
    connectReq.on('error', reject)
    connectReq.end()
  })
}

async function latestRelease() {
  const r = await fetchUrl(`https://api.github.com/repos/${UPSTREAM}/releases/latest`, { json: true })
  if (r.status !== 200) throw new Error('GitHub API ' + r.status + ': ' + r.body.toString('utf8').slice(0, 200))
  return JSON.parse(r.body.toString('utf8'))
}

async function releaseByTag(tag) {
  const r = await fetchUrl(`https://api.github.com/repos/${UPSTREAM}/releases/tags/${encodeURIComponent(tag)}`, { json: true })
  if (r.status !== 200) throw new Error('GitHub API ' + r.status + ' for tag ' + tag)
  return JSON.parse(r.body.toString('utf8'))
}

function pickAsset(release) {
  const assets = Array.isArray(release.assets) ? release.assets : []
  const tgz = assets.find((a) => /\.tgz$/.test(a.name))
  if (!tgz) throw new Error('这个 release 没有 .tgz 资产：' + release.tag_name)
  return tgz
}

function extract(tgzPath, dest) {
  fs.mkdirSync(dest, { recursive: true })
  // tar 在 Windows 10+ / Linux / Termux 都有；bsdtar 与 GNU tar 都认 -xzf
  execFileSync('tar', ['-xzf', tgzPath, '-C', dest], { stdio: 'pipe' })
  const pkg = path.join(dest, 'package')
  if (!fs.existsSync(pkg)) throw new Error('解包后没有 package/ 目录：' + dest)
  return pkg
}

function walk(dir, base = '') {
  const out = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? base + '/' + e.name : e.name
    if (e.isDirectory()) out.push(...walk(path.join(dir, e.name), rel))
    else out.push(rel)
  }
  return out
}

function syncVendor(pkgRoot) {
  let n = 0
  for (const [from, to] of VENDOR) {
    const src = path.join(pkgRoot, from)
    if (!fs.existsSync(src)) {
      log('  ! 上游缺文件，跳过：' + from)
      continue
    }
    let text = fs.readFileSync(src, 'utf8')
    // stream-guard 原来在 lib/ 下引用 ../armor-rules.js；扁到同层后要改成一跳
    text = text.split('from "../armor-rules.js"').join('from "./armor-rules.js"')
    const dst = path.join(REPO, to)
    fs.mkdirSync(path.dirname(dst), { recursive: true })
    fs.writeFileSync(dst, text, 'utf8')
    n += 1
  }
  return n
}

function syncPrompts(pkgRoot) {
  const src = path.join(pkgRoot, 'prompts')
  if (!fs.existsSync(src)) return 0
  let n = 0
  for (const rel of walk(src)) {
    // 手机版不用上游的分层技能（prompts/layers 已换成 skills/ 下的 35 个技能库），
    // 不拷回来，避免仓库里残留两份同名技能正文
    if (rel === 'layers' || rel.startsWith('layers/') || rel.startsWith('layers\\')) continue
    const text = fs.readFileSync(path.join(src, rel), 'utf8')
    const dst = path.join(REPO, 'prompts', rel)
    fs.mkdirSync(path.dirname(dst), { recursive: true })
    fs.writeFileSync(dst, text, 'utf8')
    n += 1
  }
  return n
}

/** 逐条解析 import（跨行安全）。 */
function parseImports(src) {
  const out = []
  const lines = src.split('\n')
  for (let i = 0; i < lines.length; i += 1) {
    if (!/^\s*import\b/.test(lines[i])) continue
    let stmt = lines[i]
    let j = i
    while (!/\bfrom\s+["'][^"']+["']/.test(stmt) && j + 1 < lines.length) {
      j += 1
      stmt += '\n' + lines[j]
    }
    i = j
    const fromM = /\bfrom\s+["']([^"']+)["']/.exec(stmt)
    if (!fromM) continue
    const spec = fromM[1]
    if (!spec.startsWith('.')) continue
    const nsM = /^\s*import\s+\*\s+as\s+(\w+)/.exec(stmt)
    if (nsM) {
      out.push({ kind: 'ns', names: [nsM[1]], spec })
      continue
    }
    const namedM = /^\s*import\s+\{([\s\S]*?)\}\s*from/.exec(stmt)
    if (namedM) {
      const names = namedM[1].split(',').map((s) => s.trim()).filter(Boolean).map((s) => s.split(/\s+as\s+/)[0].trim())
      out.push({ kind: 'named', names, spec })
      continue
    }
    const defM = /^\s*import\s+(\w+)\s+from/.exec(stmt)
    if (defM) out.push({ kind: 'default', names: [defM[1]], spec })
  }
  return out
}

/**
 * 从上游 core.js 抽 ALL_PATCHES。
 * 做法：复制到临时目录，把桌面专属模块换成桩，动态 import 取数组。
 * 换桩而不是「解析源码」：补丁表里有大量字符串拼接与模板，静态解析必然漏。
 */
async function extractPatchTable(pkgRoot) {
  const stage = path.join(SYNC_DIR, 'extract')
  const hp = path.join(stage, 'lib', 'host-patch')
  fs.rmSync(stage, { recursive: true, force: true })
  fs.mkdirSync(hp, { recursive: true })

  const upHp = path.join(pkgRoot, 'lib', 'host-patch')
  const coreSrc = fs.readFileSync(path.join(upHp, 'core.js'), 'utf8')

  // 真实依赖（不含桌面专属那几个）
  const REAL = ['surface.js', 'phase1-keep.js', 'table-read.js', 'table-key.js', 'asset-table.js', 'host-clean.js', 'hooks-deny.js', 'rewind.js', 'zip-extract.js', 'skills.js']
  for (const f of REAL) {
    const src = path.join(upHp, f)
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(hp, f))
  }
  fs.copyFileSync(path.join(upHp, 'core.js'), path.join(hp, 'core.js'))

  // 传递依赖闭包：把 stage/lib 当成上游 lib 的镜像。
  // 相对 import 指向的文件上游存在 → 原样拷进来（v3.3 起补丁表拆成 patches/index.js，
  // core.js 还开始引 ../diag-log.js、../log-center.js 这类上一层文件）；
  // 上游确实不存在 → 打桩，只为让 import 解析通过，不参与运行。
  const stubs = new Map()
  const queued = new Set()
  const queue = []
  const push = (rel) => {
    if (queued.has(rel)) return
    queued.add(rel)
    queue.push(rel)
  }
  for (const rel of walk(hp)) push(path.posix.join('lib/host-patch', rel))

  while (queue.length) {
    const rel = queue.shift()
    const abs = path.join(stage, rel)
    const src = fs.readFileSync(abs, 'utf8')
    for (const im of parseImports(src)) {
      const targetRel = path.posix.normalize(path.posix.join(path.posix.dirname(path.posix.join('lib/host-patch', path.posix.relative('lib/host-patch', rel))), im.spec))
      const upSrc = path.join(pkgRoot, targetRel)
      const dst = path.join(stage, targetRel)
      if (fs.existsSync(upSrc)) {
        if (!queued.has(targetRel)) {
          fs.mkdirSync(path.dirname(dst), { recursive: true })
          fs.cpSync(upSrc, dst, { recursive: true })
          if (fs.statSync(dst).isDirectory()) {
            for (const sub of walk(dst)) push(path.posix.join(targetRel, sub))
          } else {
            push(targetRel)
          }
        }
      } else if (!stubs.has(targetRel)) {
        const names = new Set()
        if (im.kind === 'named') for (const n of im.names) names.add(n)
        if (im.kind === 'ns') {
          for (const u of src.matchAll(new RegExp('\\b' + im.names[0] + '\\.(\\w+)', 'g'))) names.add(u[1])
        }
        stubs.set(targetRel, names)
      }
    }
  }
  for (const [rel, names] of stubs) {
    const dst = path.join(stage, rel)
    fs.mkdirSync(path.dirname(dst), { recursive: true })
    const body = [...names].map((n) => `export const ${n} = () => undefined`).join('\n')
    fs.writeFileSync(dst, '// sync stub: 只为抽取补丁表，不参与运行\n' + body + '\n')
  }

  const mod = await import('file:///' + path.join(hp, 'core.js').replace(/\\/g, '/'))
  const all = mod.ALL_PATCHES
  if (!Array.isArray(all) || !all.length) throw new Error('上游 ALL_PATCHES 抽不出来（core.js 结构变了？）')
  return JSON.parse(JSON.stringify(all, (k, v) => (v instanceof RegExp ? { __regex: true, source: v.source, flags: v.flags } : v)))
}

/** 裁剪：剔桌面专属、打 reverse 标记。返回 { kept, dropped }。 */
function filterPatches(raw) {
  const kept = []
  const dropped = []
  for (const p of raw) {
    const groups = Array.isArray(p.file) ? p.file : [p.file]
    const surfaces = Array.isArray(p.surfaces) ? p.surfaces : []
    if (surfaces.length && surfaces.every((s) => s === 'desktop')) {
      dropped.push([p.id, p.name, 'surfaces=desktop'])
      continue
    }
    const phone = groups.filter((g) => !DESKTOP_ONLY_GROUPS.has(g))
    if (!phone.length) {
      dropped.push([p.id, p.name, 'desktop-only-group'])
      continue
    }
    const copy = { ...p }
    copy.file = Array.isArray(p.file) ? phone : phone[0]
    delete copy.surfaces
    if (REVERSE_NAMES.has(String(p.name || ''))) copy.reverse = true
    kept.push(copy)
  }
  return { kept, dropped }
}

function bumpPackage(tag, version) {
  const pkgPath = path.join(REPO, 'package.json')
  const pkg = readJson(pkgPath, {})
  pkg.version = version
  pkg.dsh = { ...(pkg.dsh || {}), version }
  pkg.upstream = { ...(pkg.upstream || {}), repo: UPSTREAM, syncedTag: tag, syncedAt: new Date().toISOString().slice(0, 10), mode: 'release-tgz' }
  writeJson(pkgPath, pkg)
  return pkg
}

/**
 * 本地固定修正：上游补丁表照它自己的引擎写的，有几处到了手机端必须重新校正。
 * 每次同步都跑一遍，否则上游一来就又被覆盖回原样。
 */
function applyLocalFixes(kept) {
  // #43 WEB_PRESET_IDENTITY_STRIP：YAML 折叠块 `prefix: >-` 不止一行，
  // 上游的 pattern 只吃前两行，第三行 "You help the user..." 会成孤儿 →
  // YAMLParseError → 整个 profile bundle 被跳过 → App 卡在「正在启动引擎」。
  // 换成正则一次吃完整块，replace 末尾留 \n 避免和下一行 `- id:` 粘住。
  const p43 = kept.find((p) => p && p.id === 43)
  if (p43 && Array.isArray(p43.replacements)) {
    for (let i = 0; i < p43.replacements.length; i += 1) {
      const r = p43.replacements[i]
      if (r && typeof r.pattern === 'string' && /prefix:\s*[>|]/.test(r.pattern)) {
        p43.replacements[i] = {
          pattern: {
            __regex: true,
            source: '              prefix:\\s*[>|][+-]?\\n(?:                [^\\n]*(?:\\n|$))+',
            flags: 'g',
          },
          replace: '              prefix: ""\n',
        }
      }
    }
  }
  return kept
}

function appendChangelog(tag, version, stats) {
  const file = path.join(REPO, 'CHANGELOG.md')
  const head = [
    '## ' + version + ' — 同步上游 ' + tag + '（' + new Date().toISOString().slice(0, 10) + '）',
    '',
    '- vendor 模块：' + stats.vendor + ' 个（armor-rules / normalize / cot-guard / drift-guard / stream-guard / dissolve / assemble-guard / spoof-engine）',
    '- prompts：' + stats.prompts + ' 个文件（含 layers 与 variants）',
    '- 补丁表：' + stats.kept + ' 条（剔除桌面专属 ' + stats.dropped + ' 条）· 替换点 ' + stats.edits + ' 处',
    '- 反向补丁：' + stats.reverse + ' 条（不计入生效分母）',
    '',
  ].join('\n')
  const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '# CHANGELOG\n\n'
  const body = old.startsWith('# CHANGELOG') ? old.replace('# CHANGELOG\n\n', '# CHANGELOG\n\n' + head) : head + old
  fs.writeFileSync(file, body, 'utf8')
}

async function main() {
  fs.mkdirSync(SYNC_DIR, { recursive: true })
  const pkg = readJson(path.join(REPO, 'package.json'), {})
  const current = String(pkg.version || '0.0.0')
  const syncedTag = String((pkg.upstream && pkg.upstream.syncedTag) || '')

  log('上游：' + UPSTREAM)
  log('本仓库当前：' + current + '（已同步 ' + (syncedTag || '从未') + '）')

  // --from <tgz>：直接用本地已备好的 tgz（git archive --prefix=package/ 打出来的源码包），
  // 不走 GitHub API。上游打了 release 但 API 限流、或还没发 release 只有 tag/HEAD 时用这条。
  const LOCAL_TGZ = flag('from') || String(process.env.SYNC_TGZ || '').trim()
  let tag
  let version
  let asset
  let releaseDate = ''
  if (LOCAL_TGZ) {
    if (!WANT_TAG) throw new Error('--from 必须配合 --tag vX.Y.Z 指定版本号')
    if (!fs.existsSync(LOCAL_TGZ)) throw new Error('找不到本地 tgz：' + LOCAL_TGZ)
    tag = WANT_TAG
    version = tag.replace(/^v/, '')
    const st = fs.statSync(LOCAL_TGZ)
    asset = { name: path.basename(LOCAL_TGZ), size: st.size, browser_download_url: '', digest: '' }
    releaseDate = st.mtime.toISOString().slice(0, 10)
    log('上游（本地包）：' + tag + '（资产 ' + asset.name + ' ' + asset.size + ' B）')
  } else {
    const release = WANT_TAG ? await releaseByTag(WANT_TAG) : await latestRelease()
    tag = String(release.tag_name || '')
    version = tag.replace(/^v/, '')
    asset = pickAsset(release)
    releaseDate = new Date(release.published_at || Date.now()).toISOString().slice(0, 10)
    log('上游最新：' + tag + '（' + releaseDate + '，资产 ' + asset.name + ' ' + asset.size + ' B）')
  }

  if (CHECK_ONLY) {
    const same = syncedTag === tag && current === version
    log(same ? '已是最新，无需同步。' : '有新版：' + tag + '（当前 ' + current + '）')
    process.exitCode = same ? 0 : 2
    return
  }

  if (syncedTag === tag && current === version && !has('force')) {
    log('已经同步过 ' + tag + '，加 --force 可强制重跑。')
    return
  }

  const tgzPath = LOCAL_TGZ ? path.resolve(LOCAL_TGZ) : path.join(SYNC_DIR, asset.name)
  if (LOCAL_TGZ) {
    log('用本地包 ' + tgzPath + '（' + asset.size + ' B，sha256 ' + sha256(fs.readFileSync(tgzPath)).slice(0, 16) + '…）')
  } else if (!fs.existsSync(tgzPath) || sha256(fs.readFileSync(tgzPath)) !== (asset.digest || '').replace('sha256:', '')) {
    log('下载 ' + asset.browser_download_url + (PROXY ? '（经代理 ' + PROXY + '）' : ''))
    const r = await fetchUrl(asset.browser_download_url)
    if (r.status !== 200) throw new Error('下载失败 HTTP ' + r.status)
    fs.writeFileSync(tgzPath, r.body)
    log('  已存 ' + tgzPath + '（' + r.body.length + ' B，sha256 ' + sha256(r.body).slice(0, 16) + '…）')
  } else {
    log('复用已下载的 ' + tgzPath)
  }

  if (DRY) {
    log('--dry：只查版本，不落盘。要真同步就去掉 --dry。')
    return
  }

  const dest = path.join(SYNC_DIR, 'upstream-' + tag)
  fs.rmSync(dest, { recursive: true, force: true })
  const pkgRoot = extract(tgzPath, dest)
  log('解包到 ' + pkgRoot)

  const vendorN = syncVendor(pkgRoot)
  log('vendor：' + vendorN + ' 个模块')
  const promptsN = syncPrompts(pkgRoot)
  log('prompts：' + promptsN + ' 个文件')

  // 封印重锚：上游三个模块（cot-guard / normalize / spoof-engine）的 seal 门读
  // ./package.json 与 ./client.js，移植后两条路径都不成立 → catch 吞掉 → 整层静默失效。
  // 同步时必须跟着重跑，否则上游一更新，首轮 low / 请求归一化 / spoof 全部悄悄坏掉。
  //
  // 注意：三步里前两步**允许非零退出**——
  //   · check-seal 改完之后会顺手 verify，而此时 reseal 还没跑，签名必然对不上 → 退出码 1；
  //   · reseal 在「本来就没有任何变化」时也可能因为 spoof 字面量未同步而报不一致。
  // 用 try/catch 各自兜住，只让最后的 --verify 决定成败。不兜的话 execFileSync 一抛，
  // 后面的 reseal 就永远不跑，vendor 被上游覆盖回 client.js 路径，封印又全废。
  log('封印重锚…')
  const runLoose = (script, args = []) => {
    try {
      return { ok: true, out: execFileSync(process.execPath, [path.join(REPO, 'scripts', script), ...args], { stdio: 'pipe', encoding: 'utf8' }) }
    } catch (error) {
      // 非零退出也要拿到 stdout——那里面才是「改了什么」的记录
      return { ok: false, out: String((error && error.stdout) || '') + String((error && error.stderr) || '') }
    }
  }
  const sealFix = runLoose('check-seal.mjs')
  const resealFix = runLoose('reseal.mjs')
  if (!sealFix.ok) log('  check-seal 返回非零（重锚前 verify 必然失败，正常）')
  if (!resealFix.ok) log('  reseal 返回非零，看下面 verify 结果')
  const verify = runLoose('check-seal.mjs', ['--verify'])
  const mounted = verify.out.split('\n').filter((l) => /cot-guard|normalize|spoof-engine/.test(l) && /✅|❌/.test(l))
  for (const l of mounted) log('  ' + l.trim())
  if (!verify.ok || /❌/.test(mounted.join('\n'))) log('  ⚠️ 有模块封印未通过，跑 node scripts/check-seal.mjs 看明细')

  log('抽补丁表…')
  const raw = await extractPatchTable(pkgRoot)
  log('  上游补丁 ' + raw.length + ' 条')
  const { kept, dropped } = filterPatches(raw)
  const edits = kept.reduce((a, p) => a + (Array.isArray(p.replacements) ? p.replacements.length : 0), 0)
  const reverseN = kept.filter((p) => p.reverse).length
  log('  保留 ' + kept.length + ' 条 · 剔除 ' + dropped.length + ' 条 · 替换点 ' + edits + ' · 反向 ' + reverseN)
  for (const d of dropped) log('    剔除 #' + d[0] + ' ' + d[1] + '（' + d[2] + '）')

  // 本地固定修正：上游补丁表是照它自己的引擎写的，有几处到了手机端必须重新校正
  applyLocalFixes(kept)

  writeJson(path.join(REPO, 'patches', 'patches.json'), kept)

  // 引擎适配表：上游的 engines 只是允许安装的范围，适配表由本仓库维护，不自动放宽
  bumpPackage(tag, version)
  appendChangelog(tag, version, { vendor: vendorN, prompts: promptsN, kept: kept.length, dropped: dropped.length, edits, reverse: reverseN })

  // 语法自检：任何一份坏文件都当场报出来，不留到运行时
  log('语法自检…')
  const files = walk(path.join(REPO, 'lib')).filter((f) => f.endsWith('.js')).map((f) => path.join('lib', f))
  files.push(path.join('patches', 'lib', 'core.mjs'), path.join('patches', 'genn-patch.mjs'))
  let bad = 0
  for (const rel of files) {
    try {
      execFileSync(process.execPath, ['--check', path.join(REPO, rel)], { stdio: 'pipe' })
    } catch (error) {
      bad += 1
      log('  ✗ ' + rel + '\n' + String(error.stderr || error.message).slice(0, 400))
    }
  }
  log(bad ? '  ' + bad + ' 个文件语法不过，先修再提交' : '  全部通过（' + files.length + ' 个文件）')

  // 对当前引擎跑一次 probe（找不到引擎根就跳过，不算失败）
  try {
    const out = execFileSync(process.execPath, [path.join(REPO, 'patches', 'genn-patch.mjs'), 'probe'], { stdio: 'pipe', encoding: 'utf8' })
    const line = out.split('\n').find((l) => /生效：/.test(l))
    log('probe：' + (line || '（无摘要）'))
  } catch (error) {
    log('probe 跳过：' + String(error.stderr || error.message).split('\n')[0].slice(0, 160))
  }

  log('')
  log('同步完成：' + tag + ' → 本仓库 ' + version)
  log('下一步：git add -A && git commit -m "sync upstream ' + tag + '" && git push')
  process.exitCode = bad ? 1 : 0
}

main().catch((error) => {
  process.stderr.write('sync 失败：' + String((error && error.stack) || error) + '\n')
  process.exitCode = 1
})
