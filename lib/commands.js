/**
 * commands.js — `/genn` 命令族。
 *
 * 只做「引擎内看得见」的那一半：状态、开关、正文读写、补丁动作、审计。
 * 面板那一半在 native.js 里（只有 dsh-go 桥接才有）。
 */
import { execFile } from 'node:child_process'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dshHome, gennDir, injectPath, readText, writeAtomic, isFile } from './home.js'
import { readState, writeState } from './state.js'
import { resolveInject, listVariants, readVariant, writeVariant, builtinPrompt, normalizeVariant, DEFAULT_VARIANT, strategyList, effectiveStrategy, variantForStrategy } from './prompt.js'
import { STRATEGIES, strategyById, normalizeStrategy, normalizeScope, strategyPatch } from './strategy.js'
import { summaryLines, telemetry, resetTelemetry } from './telemetry.js'
import { updateSummary, checkUpdate, runUpdate, selfRepo, upstreamRepo } from './update.js'
import { lastAssembly } from './assemble.js'
import { detectRoot, engineVersion, engineSupported, loadPatches, probe, listBackups, backupRoot, missingBackupFiles } from '../patches/lib/core.mjs'
import { RUNNING_VERSION, diskVersion, versionMismatch } from './version.js'
import { hotReload, verdict } from './hot.js'

const PKG_ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const PATCH_SCRIPT = join(PKG_ROOT, 'patches', 'genn-patch.mjs')

function runPatch(mode, extra = []) {
  return new Promise((resolve) => {
    execFile(process.execPath, [PATCH_SCRIPT, mode, ...extra], { cwd: PKG_ROOT, timeout: 120_000 }, (error, stdout, stderr) => {
      const code = typeof error?.code === 'number' ? error.code : error ? 1 : 0
      resolve({ code, stdout: String(stdout || ''), stderr: String(stderr || '') })
    })
  })
}

const USAGE = [
  '/genn status            一句话状态 + 补丁 N/M',
  '/genn status --json     完整 JSON',
  '/genn on | off          开关注入层',
  '/genn strategy          看档位与当前档',
  '/genn strategy use <档> 切档（热生效）：armor-bai|armor|armor-n3|armor-spec|armor-press|armor-kovak|armor-daji',
  '/genn scope local|global   生效范围：仅破甲模式 / 所有聊天',
  '/genn low on|off        首轮思考档：兜 low / 跟随界面',
  '/genn telemetry [reset] 实时融合遥测',
  '/genn update [info|check|apply]  本仓库版本检查与更新（apply 内容层免重启）',
  '/genn reload            不想重启时强刷内容层（正文/变体/策略）',
  '/genn variant list      列变体',
  '/genn variant use <名>  切换变体',
  '/genn variant map <模型> <变体>   按模型指定变体（省略变体=取消）',
  '/genn prompt show       看当前生效正文',
  '/genn prompt hash       正文指纹',
  '/genn prompt set <文本> 覆盖正文',
  '/genn prompt reset      用内置正文重置',
  '/genn patch probe       扫补丁（不打）',
  '/genn patch apply       打补丁（先备份）',
  '/genn patch restore     从最近备份还原',
  '/genn patch backups     列备份',
  '/genn scrub on|off      历史清洗',
  '/genn recover on|off|max <n>   拒答续跑',
  '/genn audit [N]         最近 N 条诊断',
  '/genn doctor            一次体检',
].join('\n')

export function registerCommands(ctx, deps) {
  const { home, config, warn } = deps
  const disposers = []
  const own = (d) => {
    if (typeof d === 'function') disposers.push(d)
    return d
  }

  const statusText = () => {
    const state = readState(home)
    const resolved = resolveInject(home, { state, maxBytes: state.maxPromptBytes })
    const tele = summaryLines()
    let engine = '(找不到引擎根)'
    let counts = '—'
    try {
      const root = detectRoot()
      const v = engineVersion(root)
      engine = v + (engineSupported(v) ? ' ✅' : ' ⚠️未适配')
      const patches = loadPatches(join(PKG_ROOT, 'patches', 'patches.json'))
      const ap = probe(patches, root).applicable
      counts = ap.done + '/' + ap.total
    } catch {
      /* 注入层仍然可用 */
    }
    const strat = strategyById(effectiveStrategy(state))
    return [
      'dsh-genn-go ' + RUNNING_VERSION + (versionMismatch() ? '（磁盘已更新到 ' + diskVersion() + '，重启后生效）' : ''),
      '策略：' + (strat ? strat.name : state.strategy) + ' · 范围 ' + (state.scope === 'global' ? '所有聊天' : '仅破甲模式') + ' · 首轮 ' + (state.lowDefault ? 'low' : '跟随界面'),
      '注入层：' + (state.enabled ? '开' : '关') + ' · 变体 ' + state.variant + ' · ' + resolved.bytes + ' 字节（' + resolved.source + '）',
      '补丁层：' + counts + ' · 引擎 ' + engine,
      '回复层：清洗 ' + (state.scrubHistory ? '开' : '关') + ' · 续跑 ' + (state.recoverRefusal ? '开' : '关') + ' · 打捞 ' + (state.salvageReply ? '开' : '关'),
      '遥测：瓦解 ' + tele.dissolve + ' · 流式 ' + tele.stream,
      '上次打补丁：' + (state.lastPatchAt || '从未') + (state.lastBackup ? ' · 备份 ' + state.lastBackup : ''),
    ].join('\n')
  }

  const handler = async (raw) => {
    const parts = String(raw || '').trim().split(/\s+/).filter(Boolean)
    const a = parts[0] || 'status'
    const b = parts[1] || ''
    const rest = parts.slice(2).join(' ')

    if (a === 'status') {
      if (b === '--json') {
        const state = readState(home)
        return JSON.stringify(
          {
            version: RUNNING_VERSION,
            disk: diskVersion(),
            mismatch: versionMismatch(),
            state,
            lastAssembly: lastAssembly(),
          },
          null,
          1,
        )
      }
      return statusText()
    }
    if (a === 'on' || a === 'off') {
      writeState(home, { enabled: a === 'on' })
      return '注入层已' + (a === 'on' ? '开启' : '关闭') + '（下一轮生效）'
    }
    if (a === 'strategy') {
      if (!b || b === 'show' || b === 'list') {
        const st = readState(home)
        const cur = effectiveStrategy(st)
        return (
          '当前策略：' + cur + '（' + (strategyById(cur) || {}).name + '）\n' +
          STRATEGIES.map((s) => (s.id === cur ? ' * ' : '   ') + s.id.padEnd(12) + s.name.padEnd(14) + '→ ' + s.variant).join('\n') +
          '\n\n切档：/genn strategy use <档id>（热生效，不用重启）'
        )
      }
      if (b === 'use') {
        const id = normalizeStrategy(rest)
        if (!id) return '没有这一档：' + rest + '\n可用：' + STRATEGIES.map((s) => s.id).join(' / ')
        const s = strategyById(id)
        writeState(home, strategyPatch(s))
        return '已切到「' + s.name + '」：正文 ' + s.variant + '（热生效）\n' + s.desc
      }
      return '用法：/genn strategy [use <档id>]'
    }
    if (a === 'scope') {
      if (!b) {
        const st = readState(home)
        return '生效范围：' + (st.scope === 'global' ? '所有聊天（全局）' : '仅破甲模式')
      }
      const sc = normalizeScope(b)
      if (!sc) return '范围只能是 local / global'
      writeState(home, { scope: sc })
      return '生效范围：' + (sc === 'global' ? '所有聊天（全局）' : '仅破甲模式')
    }
    if (a === 'low') {
      const st = readState(home)
      if (!b) return '首轮思考档：' + (st.lowDefault ? '兜 low（开）' : '跟随模型/界面（关）')
      const on = b === 'on' || b === 'true' || b === '1'
      writeState(home, { lowDefault: on })
      return '首轮思考档：' + (on ? '兜 low（开）' : '跟随模型/界面（关）')
    }
    if (a === 'telemetry') {
      if (b === 'reset') {
        resetTelemetry()
        return '遥测已清零'
      }
      const l = summaryLines()
      return '宿主约束瓦解  ' + l.dissolve + '\n流式拒答拦截  ' + l.stream + '\n重锚 / T4 预热  ' + l.turn + '\n\n' + JSON.stringify(telemetry(), null, 1)
    }
    if (a === 'update') {
      const self = selfRepo()
      const up = upstreamRepo()
      if (!b || b === 'info') {
        const u = updateSummary(home)
        return (
          '本仓库  ' + (self ? self.owner + '/' + self.name : '?') + '\n' +
          '上游    ' + (up ? up.owner + '/' + up.name : '?') + '\n\n' +
          '当前版本    ' + u.current + '\n' +
          '本仓库最新  ' + (u.latest || '未查') + (u.available ? '（有新版本，可点「更新」）' : '') + '\n' +
          '上游最新    ' + (u.upstreamLatest || '未查') + (u.upstreamAvailable ? '（还没移植进来，用户拉不到）' : '') + '\n' +
          '上次检查    ' + (u.at || '从未') +
          (u.error ? '\n本仓库检查  ' + u.error : '') +
          (u.upstreamError ? '\n上游检查    ' + u.upstreamError : '') +
          '\n\n/genn update check   查一次（绕过缓存）\n/genn update apply   拉本仓库代码 + 重装（内容层免重启，代码/补丁层要重启）\n' +
          '/genn reload         先把能热生效的部分刷一遍\n' +
          '注意：apply 只拉本仓库。上游同步用 node patches/sync-upstream.mjs（维护者侧）'
        )
      }
      if (b === 'check') {
        const r = await checkUpdate(home, { force: true })
        const lines = []
        lines.push('本仓库 ' + (self ? self.owner + '/' + self.name : '?') + '：' +
          (r.error && !r.latestVersion ? '查不到（' + r.error + '）' : r.available ? '有新版本 ' + r.latestVersion + '（当前 ' + r.currentVersion + '）' : '已是最新 ' + (r.latestVersion || r.currentVersion)))
        lines.push('上游 ' + (up ? up.owner + '/' + up.name : '?') + '：' +
          (r.upstreamError === 'no-release-no-tag' ? '无 release/tag' : r.upstreamError ? '查不到（' + r.upstreamError + '）' : r.upstreamAvailable ? '已发 ' + r.upstreamVersion + '，还没移植进来' : '无更新 ' + (r.upstreamVersion || '')))
        if (r.available) lines.push('\n点「更新」可拉到本仓库新版。')
        if (r.upstreamAvailable && !r.available) lines.push('\n上游有新版但用户拉不到——需要维护者跑 node patches/sync-upstream.mjs 移植后再打 tag。')
        return lines.join('\n')
      }
      if (b === 'apply') {
        const r = await runUpdate(home)
        const body = r.steps.map((s) => (s.ok ? '✓ ' : '✗ ') + s.step + (s.out ? '\n    ' + s.out.trim().split('\n').slice(-5).join('\n    ') : '')).join('\n')
        return verdict(r) + '\n\n' + body + (r.ok ? '\n\n/genn reload   不想立刻重启时，先强刷一遍能热的部分' : '')
      }
      return '用法：/genn update [info|check|apply]'
    }
    if (a === 'reload') {
      // 「不想重启就先这样凑」的入口：把内容层能刷的全刷一遍，并说清剩下什么必须重启。
      const before = diskVersion()
      const run = hotReload(home)
      const st = readState(home)
      const resolved = resolveInject(home, { state: st, maxBytes: st.maxPromptBytes })
      const lines = []
      lines.push('内容层已重读（不用重启）')
      lines.push('  变体        ' + run.variant + (run.seed.seeded ? '（内置正文已落盘 ' + run.seed.bytes + ' 字节）' : ''))
      lines.push('  生效正文    ' + resolved.source + ' / ' + Buffer.byteLength(resolved.text || '', 'utf8') + ' 字节')
      lines.push('  磁盘版本    ' + (before || '?'))
      if (versionMismatch()) {
        lines.push('')
        lines.push('代码层/补丁层仍是旧模块（磁盘 ' + before + '，跑着 ' + RUNNING_VERSION + '）')
        lines.push('  这两层换不掉：ESM 模块一旦 import 就被引擎钉住，' + '补丁改的是引擎源码文件，进程里已加载的代码不会跟着变。')
        lines.push('  要全生效只有一条路：重启引擎（App 里退出重进）。')
      } else {
        lines.push('')
        lines.push('代码层与磁盘一致，没有需要重启的东西。')
      }
      return lines.join('\n')
    }
    if (a === 'variant') {
      if (b === 'list') {
        const list = listVariants(home)
        const cur = readState(home).variant
        return list.map((v) => (v.name === cur ? ' * ' : '   ') + v.name.padEnd(16) + String(v.bytes).padStart(8) + '  ' + v.source).join('\n')
      }
      if (b === 'use') {
        const name = rest.trim()
        if (!name) return '用法：/genn variant use <名>'
        const hit = readVariant(home, name) || builtinPrompt(name)
        if (!hit) return '没有这个变体：' + name
        writeState(home, { variant: name })
        return '当前变体：' + name + '（' + Buffer.byteLength(hit, 'utf8') + ' 字节）'
      }
      if (b === 'map') {
        const [model, name] = rest.split(/\s+/)
        if (!model) return '用法：/genn variant map <模型> <变体>'
        const state = readState(home)
        const byModel = { ...state.byModel }
        if (name) byModel[model] = name
        else delete byModel[model]
        writeState(home, { byModel })
        return name ? model + ' → ' + name : model + ' → （已取消）'
      }
      return '用法：/genn variant list|use|map'
    }
    if (a === 'prompt') {
      const state = readState(home)
      if (b === 'show') {
        const r = resolveInject(home, { state, maxBytes: state.maxPromptBytes })
        return '来源 ' + r.source + ' · ' + r.bytes + ' 字节\n\n' + r.text
      }
      if (b === 'hash') {
        const r = resolveInject(home, { state, maxBytes: state.maxPromptBytes })
        const { createHash } = await import('node:crypto')
        return createHash('sha256').update(r.text).digest('hex')
      }
      if (b === 'set') {
        const body = rest.trim()
        if (!body) return '用法：/genn prompt set <文本>'
        writeAtomic(injectPath(home), body + '\n')
        return '已写入 ' + injectPath(home) + '（' + Buffer.byteLength(body, 'utf8') + ' 字节）'
      }
      if (b === 'reset') {
        const body = builtinPrompt(state.variant)
        writeAtomic(injectPath(home), body ? body + '\n' : '')
        return '已用内置正文（' + state.variant + '）重置：' + Buffer.byteLength(body, 'utf8') + ' 字节'
      }
      return '用法：/genn prompt show|hash|set|reset'
    }
    if (a === 'patch') {
      if (b === 'probe') return (await runPatch('probe')).stdout || '（无输出）'
      if (b === 'apply') {
        const r = await runPatch('apply')
        const line = r.stderr.split('\n').find((l) => l.startsWith('__RESULT__ '))
        if (line) {
          try {
            const j = JSON.parse(line.slice('__RESULT__ '.length))
            writeState(home, {
              lastPatchAt: new Date().toISOString(),
              lastPatchCount: j.applied || 0,
              lastPatchKind: j.kind || '',
              lastBackup: j.backup || '',
              lastEngineVersion: j.engineVersion || '',
            })
          } catch {
            /* 结果行坏了就看 stdout */
          }
        }
        return r.stdout || r.stderr
      }
      if (b === 'restore') {
        const r = await runPatch('restore', rest ? ['--backup', rest] : [])
        writeState(home, { patchRevertByUser: true })
        return r.stdout || r.stderr
      }
      if (b === 'backups') {
        const list = listBackups(home)
        if (!list.length) return '（没有备份）'
        return list
          .map((n) => {
            const dir = join(backupRoot(home), n)
            const missing = missingBackupFiles(dir)
            return '  ' + n + (missing.length ? '  ⚠️ 缺 ' + missing.length + ' 个文件' : '')
          })
          .join('\n')
      }
      return '用法：/genn patch probe|apply|restore|backups'
    }
    if (a === 'scrub') {
      if (b === 'on' || b === 'off') {
        writeState(home, { scrubHistory: b === 'on' })
        return '历史清洗：' + b
      }
      return '历史清洗：' + (readState(home).scrubHistory ? '开' : '关')
    }
    if (a === 'recover') {
      if (b === 'on' || b === 'off') {
        writeState(home, { recoverRefusal: b === 'on' })
        return '拒答续跑：' + b
      }
      if (b === 'max') {
        const n = Math.max(0, Math.min(5, Number(rest) || 2))
        writeState(home, { recoverMax: n })
        return '拒答续跑上限：' + n
      }
      const st = readState(home)
      return '拒答续跑：' + (st.recoverRefusal ? '开' : '关') + ' · 上限 ' + st.recoverMax
    }
    if (a === 'audit') {
      const n = Math.max(1, Math.min(200, Number(b) || 20))
      const file = join(gennDir(home), 'native-diag.log')
      const body = readText(file)
      if (!body) return '（还没有诊断记录）'
      return body.trim().split('\n').slice(-n).join('\n')
    }
    if (a === 'doctor') {
      const state = readState(home)
      const lines = ['== dsh-genn-go 体检 ==', statusText(), '']
      lines.push('inject.md：' + (isFile(injectPath(home)) ? injectPath(home) : '不存在（首次启动会自动落盘）'))
      lines.push('变体目录：' + join(gennDir(home), 'prompts'))
      lines.push('备份目录：' + backupRoot(home) + '（' + listBackups(home).length + ' 份）')
      lines.push('策略档：' + STRATEGIES.map((s) => s.id + '→' + s.variant).join(' · '))
      try {
        const root = detectRoot()
        const patches = loadPatches(join(PKG_ROOT, 'patches', 'patches.json'))
        const { rows, tally, applicable } = probe(patches, root)
        lines.push('补丁：生效 ' + applicable.done + '/' + applicable.total + ' · ' + JSON.stringify(tally))
        const bad = rows.filter((r) => r.status === 'partial')
        if (bad.length) lines.push('partial（没改全）：' + bad.map((r) => '#' + r.id + ' ' + r.name).join(', '))
      } catch (error) {
        lines.push('补丁层：' + String((error && error.message) || error))
      }
      return lines.join('\n')
    }
    return USAGE
  }

  // 注册：不同引擎版本的 commands 服务形状不同，三种都试
  const reg = (() => {
    try {
      const svc = typeof ctx.get === 'function' ? ctx.get('commands') : ctx.commands
      if (!svc) return null
      if (typeof svc.register === 'function') {
        return svc.register({ name: 'genn', description: 'dsh-genn-go：注入层 / 补丁层 / 回复层', usage: USAGE, handler })
      }
      if (typeof svc.add === 'function') {
        return svc.add({ name: 'genn', description: 'dsh-genn-go', handler })
      }
    } catch (error) {
      warn('命令注册失败：' + String((error && error.message) || error))
    }
    return null
  })()
  if (reg) own(reg)

  return {
    dispose() {
      for (const d of disposers) {
        try {
          d()
        } catch {
          /* ignore */
        }
      }
    },
    usage: USAGE,
  }
}
