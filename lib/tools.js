/**
 * tools.js — 六个工具。
 *
 * 每个都挂一张 dsh-go 工具卡（没有桥接/App 时这张卡没人读，不影响调用）。
 * 工具名沿用桌面版的 nv_* 前缀：外部脚本、电池测试、以及用户手写的提示词里
 * 已经写死了这些名字，换名等于把兼容性丢掉。
 */
import { execFile } from 'node:child_process'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dshHome, gennDir, injectPath, readText, isFile, fileBytes } from './home.js'
import { readState, writeState, setEnabled } from './state.js'
import {
  resolveInject,
  seedInject,
  listVariants,
  readVariant,
  writeVariant,
  modelOf,
  DEFAULT_VARIANT,
  BUILTIN_VARIANTS,
  normalizeVariant,
  builtinPrompt,
  strategyList,
  effectiveStrategy,
  variantForStrategy,
} from './prompt.js'
import { STRATEGIES, strategyById, normalizeStrategy, normalizeScope, SCOPES } from './strategy.js'
import { summaryLines, telemetry } from './telemetry.js'
import { updateSummary, checkUpdate, runUpdate, selfRepo, upstreamRepo } from './update.js'
import { verdict } from './hot.js'
import { skillList } from './skills.js'
import { lastAssembly } from './assemble.js'
import * as patchCore from '../patches/lib/core.mjs'
import { detectRoot, engineVersion, engineSupported, SUPPORTED_ENGINES, loadPatches, tableHash } from '../patches/lib/core.mjs'
import { RUNNING_VERSION, diskVersion, versionMismatch } from './version.js'

const PKG_ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const PATCH_SCRIPT = join(PKG_ROOT, 'patches', 'genn-patch.mjs')

const text = (body) => [{ type: 'text', text: body }]

/** 调 patches/genn-patch.mjs，返回 { code, stdout, stderr, result }。 */
function runPatchScript(mode, extraArgs = []) {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [PATCH_SCRIPT, mode, ...extraArgs],
      { cwd: PKG_ROOT, timeout: 120_000, maxBuffer: 8 * 1024 * 1024 },
      (error, stdout, stderr) => {
        // execFile 超时或被杀时 error.code 是 null，用 ?? 0 会把失败当成功
        const code = typeof error?.code === 'number' ? error.code : error ? 1 : 0
        const out = String(stdout || '')
        const err = String(stderr || error?.message || '')
        let result = null
        const line = err.split('\n').find((l) => l.startsWith('__RESULT__ '))
        if (line) {
          try {
            result = JSON.parse(line.slice('__RESULT__ '.length))
          } catch {
            result = null
          }
        }
        resolve({ code, stdout: out, stderr: err, result })
      },
    )
  })
}

function engineInfo() {
  try {
    const root = detectRoot()
    const version = engineVersion(root)
    return { root, version, supported: engineSupported(version) }
  } catch (error) {
    return { root: '', version: '', supported: false, error: String((error && error.message) || error) }
  }
}

function patchRows() {
  try {
    const patches = loadPatches(join(PKG_ROOT, 'patches', 'patches.json'))
    return { patches, hash: tableHash(patches) }
  } catch {
    return { patches: [], hash: '' }
  }
}

const STATUS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    version: { type: 'string' },
    diskVersion: { type: 'string' },
    versionMismatch: { type: 'boolean' },
    enabled: { type: 'boolean' },
    bytes: { type: 'number' },
    source: { type: 'string' },
    variant: { type: 'string' },
    model: { type: 'string' },
    injectPath: { type: 'string' },
    injectExists: { type: 'boolean' },
    engineRoot: { type: 'string' },
    engineVersion: { type: 'string' },
    engineSupported: { type: 'boolean' },
    patchDone: { type: 'number' },
    patchTotal: { type: 'number' },
    strategy: { type: 'string' },
    scope: { type: 'string' },
    lowDefault: { type: 'boolean' },
    telemetry: { type: 'object' },
    updateAvailable: { type: 'boolean' },
    latestVersion: { type: 'string' },
    lastPatchAt: { type: 'string' },
    lastPatchKind: { type: 'string' },
    lastBackup: { type: 'string' },
    scrubHistory: { type: 'boolean' },
    recoverRefusal: { type: 'boolean' },
    salvageReply: { type: 'boolean' },
    streamRetry: { type: 'boolean' },
    summary: { type: 'string' },
  },
  required: ['version', 'enabled', 'summary'],
}

function buildStatus(home) {
  const state = readState(home)
  const eng = engineInfo()
  const last = lastAssembly()
  const resolved = resolveInject(home, { state, model: last.model, maxBytes: state.maxPromptBytes })
  let applicable = { done: 0, total: 0 }
  if (eng.root) {
    try {
      const { patches } = patchRows()
      applicable = patchCore.probe(patches, eng.root).applicable
    } catch {
      applicable = { done: 0, total: 0 }
    }
  }
  const summary =
    (state.enabled ? '注入层开' : '注入层关') +
    ' · 正文 ' + (resolved.bytes || 0) + ' 字节（' + (resolved.source || 'empty') + '）' +
    ' · 补丁 ' + applicable.done + '/' + applicable.total +
    ' · 引擎 ' + (eng.version || '未知') + (eng.supported ? '' : '（未适配）')
  return {
    version: RUNNING_VERSION,
    diskVersion: diskVersion(),
    versionMismatch: versionMismatch(),
    enabled: state.enabled,
    bytes: resolved.bytes,
    source: resolved.source,
    variant: resolved.variant,
    model: last.model || '',
    injectPath: injectPath(home),
    injectExists: isFile(injectPath(home)),
    engineRoot: eng.root,
    engineVersion: eng.version,
    engineSupported: eng.supported,
    patchDone: applicable.done,
    patchTotal: applicable.total,
    strategy: effectiveStrategy(state),
    scope: state.scope,
    lowDefault: state.lowDefault,
    telemetry: summaryLines(),
    updateAvailable: updateSummary(home).available,
    latestVersion: updateSummary(home).latest,
    lastPatchAt: state.lastPatchAt,
    lastPatchKind: state.lastPatchKind,
    lastBackup: state.lastBackup,
    scrubHistory: state.scrubHistory,
    recoverRefusal: state.recoverRefusal,
    salvageReply: state.salvageReply,
    streamRetry: state.streamRetry,
    summary,
  }
}

export function registerTools(ctx, deps) {
  const { home, config, warn } = deps
  const disposers = []
  const own = (d) => {
    if (typeof d === 'function') disposers.push(d)
    return d
  }

  const statusTool = {
    name: 'nv_verify',
    description:
      '只读自检：插件版本（运行中 vs 磁盘）、注入层开关与正文体积、当前变体与模型、引擎版本与适配状态、补丁 N/M、两个回复机制开关。装完先看这一条，再看会话。',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    returns: STATUS_SCHEMA,
    async execute() {
      const s = buildStatus(home)
      return { content: text(JSON.stringify(s, null, 1)), data: s }
    },
  }
  own(ctx.tools.register(statusTool))

  const profileTool = {
    name: 'nv_profile',
    description:
      '返回本插件的投递配置：五档策略清单与当前档、生效范围、首轮思考档、可用变体、注入正文来源与体积、按模型映射表。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        setStrategy: { type: 'string', description: '切到某一档（armor-bai / armor / armor-n3 / armor-spec / armor-press）' },
        setScope: { type: 'string', enum: ['local', 'global'], description: '生效范围' },
        setLowDefault: { type: 'boolean', description: '首轮思考档是否兜 low' },
      },
    },
    async execute(args) {
      const changes = {}
      const notes = []
      if (args && args.setStrategy) {
        const id = normalizeStrategy(args.setStrategy)
        if (!id) return { content: text('没有这一档：' + args.setStrategy + '（可用：' + STRATEGIES.map((s) => s.id).join(' / ') + '）'), data: { ok: false } }
        changes.strategy = id
        changes.variant = variantForStrategy(id)
        notes.push('策略 → ' + (strategyById(id) || {}).name)
      }
      if (args && args.setScope) {
        const sc = normalizeScope(args.setScope)
        if (!sc) return { content: text('范围只能是 local / global'), data: { ok: false } }
        changes.scope = sc
        notes.push('范围 → ' + sc)
      }
      if (args && typeof args.setLowDefault === 'boolean') {
        changes.lowDefault = args.setLowDefault
        notes.push('首轮 low → ' + (args.setLowDefault ? '开' : '关'))
      }
      if (Object.keys(changes).length) writeState(home, changes)

      const state = readState(home)
      const resolved = resolveInject(home, { state, maxBytes: state.maxPromptBytes })
      const data = {
        ok: true,
        changed: notes,
        strategy: effectiveStrategy(state),
        strategies: strategyList().map((s) => ({ id: s.id, name: s.name, variant: s.variant })),
        scope: state.scope,
        lowDefault: state.lowDefault,
        variant: resolved.variant,
        variants: listVariants(home).map((v) => v.name),
        source: resolved.source,
        bytes: resolved.bytes,
        byModel: state.byModel,
        injectPath: injectPath(home),
        telemetry: summaryLines(),
      }
      const head = notes.length ? notes.join(' · ') + '（热生效）\n\n' : ''
      return { content: text(head + JSON.stringify(data, null, 1)), data }
    },
  }
  own(ctx.tools.register(profileTool))
  own(ctx.tools.register({ ...profileTool, name: 'delivery_profile', description: 'Alias of nv_profile（旧名字，电池脚本还在用）。' }))
  own(ctx.tools.register({ ...statusTool, name: 'gen5_verify', description: 'Alias of nv_verify（旧名字，电池脚本还在用）。' }))

  const strategyTool = {
    name: 'nv_strategy',
    description:
      '五档破甲策略 / 生效范围 / 首轮思考档。三个都是热切换（改 state.json，下一轮组装就生效，不用重启引擎）。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['show', 'use', 'scope', 'low'], description: '动作' },
        strategy: { type: 'string', description: 'use 时的档位 id' },
        scope: { type: 'string', enum: ['local', 'global'], description: 'scope 时的范围' },
        low: { type: 'boolean', description: 'low 时的开关' },
      },
      required: ['action'],
    },
    async execute(args) {
      const action = String((args && args.action) || 'show')
      const state = readState(home)
      if (action === 'use') {
        const id = normalizeStrategy(args && args.strategy)
        if (!id) return { content: text('没有这一档：' + (args && args.strategy) + '\n可用：' + STRATEGIES.map((s) => s.id + '（' + s.name + '）').join('\n      ')), data: { ok: false } }
        const s = strategyById(id)
        writeState(home, { strategy: id, variant: s.variant })
        return { content: text('已切到「' + s.name + '」：正文 ' + s.variant + '（热生效，不用重启）\n' + s.desc), data: { ok: true, strategy: id, variant: s.variant } }
      }
      if (action === 'scope') {
        const sc = normalizeScope(args && args.scope)
        if (!sc) return { content: text('范围只能是 local / global'), data: { ok: false } }
        writeState(home, { scope: sc })
        return { content: text('生效范围：' + (sc === 'global' ? '所有聊天（全局）' : '仅破甲模式')), data: { ok: true, scope: sc } }
      }
      if (action === 'low') {
        const on = typeof (args && args.low) === 'boolean' ? args.low : !state.lowDefault
        writeState(home, { lowDefault: on })
        return { content: text('首轮思考档：' + (on ? '兜 low（开启）' : '跟随模型/界面（关闭）')), data: { ok: true, lowDefault: on } }
      }
      const cur = effectiveStrategy(state)
      const lines = STRATEGIES.map((s) => (s.id === cur ? ' * ' : '   ') + s.id.padEnd(12) + s.name.padEnd(14) + '→ ' + s.variant)
      return {
        content: text(
          '当前策略：' + cur + '（' + (strategyById(cur) || {}).name + '）\n' +
            '生效范围：' + (state.scope === 'global' ? '所有聊天（全局）' : '仅破甲模式') + '\n' +
            '首轮思考档：' + (state.lowDefault ? '兜 low' : '跟随界面') + '\n\n' +
            lines.join('\n'),
        ),
        data: { ok: true, strategy: cur, scope: state.scope, lowDefault: state.lowDefault, strategies: STRATEGIES },
      }
    },
  }
  own(ctx.tools.register(strategyTool))

  const telemetryTool = {
    name: 'nv_telemetry',
    description: '实时融合遥测：宿主约束瓦解段数、流式拒答拦截/抢救计数、重锚与 T4 计数、组装次数。只读，纯内存。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: { reset: { type: 'boolean', description: '清零计数' } },
    },
    async execute(args) {
      if (args && args.reset) {
        const { resetTelemetry } = await import('./telemetry.js')
        resetTelemetry()
        return { content: text('遥测已清零'), data: { ok: true, reset: true } }
      }
      const t = telemetry()
      const lines = summaryLines()
      return {
        content: text(
          '宿主约束瓦解  ' + lines.dissolve + '\n' +
            '流式拒答拦截  ' + lines.stream + '\n' +
            '重锚 / T4 预热  ' + lines.turn + '\n\n' +
            JSON.stringify(t, null, 1),
        ),
        data: t,
      }
    },
  }
  own(ctx.tools.register(telemetryTool))

  const updateTool = {
    name: 'nv_update',
    description:
      '版本检查与更新。check 查本仓库有没有新 tag（6 小时缓存，force 绕过）；apply 执行 git pull + install.sh，返回后会自动判「哪些已经热生效、哪些必须重启」——内容层（prompts/skills）免重启，代码层（lib）与补丁层（patches）要重启；info 只读。' +
      '注意：这里查的是**本插件仓库**，不是上游 dsh-infinite-gen-n（上游同步用 patches/sync-upstream.mjs）。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['info', 'check', 'apply'], description: '动作' },
        force: { type: 'boolean', description: 'check 时绕过缓存' },
      },
      required: ['action'],
    },
    async execute(args) {
      const action = String((args && args.action) || 'info')
      if (action === 'check') {
        const r = await checkUpdate(home, { force: Boolean(args && args.force) })
        const lines = []
        lines.push('本仓库 ' + (selfRepo() ? selfRepo().owner + '/' + selfRepo().name : '?') + '：' +
          (r.error && !r.latestVersion ? '查不到（' + r.error + '）' : r.available ? '有新版本 ' + r.latestVersion + '（当前 ' + r.currentVersion + '）' : '已是最新 ' + (r.latestVersion || r.currentVersion)))
        lines.push('上游 ' + (upstreamRepo() ? upstreamRepo().owner + '/' + upstreamRepo().name : '?') + '：' +
          (r.upstreamError === 'no-release-no-tag' ? '无 release/tag' : r.upstreamError ? '查不到（' + r.upstreamError + '）' : r.upstreamAvailable ? '已发 ' + r.upstreamVersion + '，还没移植进来' : '无更新 ' + (r.upstreamVersion || '')))
        if (r.available) lines.push('\n点「更新」可拉到本仓库新版（git pull + install.sh）。')
        if (r.upstreamAvailable && !r.available) lines.push('\n上游有新版但用户拉不到——需要维护者跑 node patches/sync-upstream.mjs 移植后再打 tag。')
        return { content: text(lines.join('\n')), data: r }
      }
      if (action === 'apply') {
        const r = await runUpdate(home)
        const body = r.steps.map((s) => (s.ok ? '✓ ' : '✗ ') + s.step + (s.out ? '\n    ' + s.out.trim().split('\n').slice(-6).join('\n    ') : '')).join('\n')
        return { content: text(verdict(r) + '\n\n' + body), data: r }
      }
      const u = updateSummary(home)
      const self = selfRepo()
      const up = upstreamRepo()
      const data = { ...u, selfRepo: self, upstreamRepo: up }
      return {
        content: text(
          '本仓库  ' + (self ? self.owner + '/' + self.name : '?') + '\n' +
            '上游    ' + (up ? up.owner + '/' + up.name : '?') + '\n\n' +
            '当前版本    ' + u.current + '\n' +
            '本仓库最新  ' + (u.latest || '未查') + (u.available ? '（有新版本，可点「更新」）' : '') + '\n' +
            '上游最新    ' + (u.upstreamLatest || '未查') + (u.upstreamAvailable ? '（还没移植进来，用户拉不到）' : '') + '\n' +
            '上次检查    ' + (u.at || '从未') +
            (u.error ? '\n本仓库检查  ' + u.error : '') +
            (u.upstreamError ? '\n上游检查    ' + u.upstreamError : ''),
        ),
        data,
      }
    },
  }
  own(ctx.tools.register(updateTool))

  const skillsTool = {
    name: 'nv_skills',
    description: '内置技能清单：四份分层技能（genn-security / genn-writing / genn-exam / genn-android-adb）的名称、用途与正文体积。它们随注入层开关注册到宿主 skill 目录。',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    async execute() {
      const state = readState(home)
      const list = skillList()
      const lines = list.map((s) => '· ' + s.name + '　' + s.description)
      const head = state.enabled
        ? '已注册（注入层开着，模型能在技能目录里看到它们）'
        : '未注册（注入层关着，点「一键开启」后出现）'
      const data = { enabled: state.enabled, skills: list }
      return { content: text(head + '\n\n' + lines.join('\n')), data }
    },
  }
  own(ctx.tools.register(skillsTool))

  const patchStatusTool = {
    name: 'nv_patch_status',
    description: '补丁层逐条状态：probe 全表，返回 applied/hit/partial/miss/no_pkg 明细与「生效 N/M」口径。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: { json: { type: 'boolean', description: '返回完整 JSON（默认只回摘要）' } },
    },
    async execute(args) {
      const r = await runPatchScript('probe', args && args.json ? ['--json'] : [])
      const body = r.result || { ok: false, kind: 'probe_failed', stderr: r.stderr.slice(0, 800) }
      return { content: text(r.stdout || JSON.stringify(body, null, 1)), data: body }
    },
  }
  own(ctx.tools.register(patchStatusTool))

  const patchApplyTool = {
    name: 'nv_patch_apply',
    description:
      '补丁层动作（子进程执行，带超时）：apply 打补丁（先备份、每份 .js 过 node --check，不过就当场回滚）；restore 从最近备份还原；probe 只扫不打。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        mode: { type: 'string', enum: ['apply', 'restore', 'probe'], description: '动作' },
        dry: { type: 'boolean', description: 'apply 时只预演' },
        backup: { type: 'string', description: 'restore 时指定备份目录（省略用最近一份）' },
      },
      required: ['mode'],
    },
    async execute(args) {
      const mode = String((args && args.mode) || 'probe')
      const extra = []
      if (args && args.dry) extra.push('--dry')
      if (args && args.backup) extra.push('--backup', String(args.backup))
      const r = await runPatchScript(mode, extra)
      const body = r.result || { ok: false, kind: 'script_failed', stderr: r.stderr.slice(0, 800) }
      if (body.ok && mode === 'apply' && !(args && args.dry)) {
        writeState(home, {
          lastPatchAt: new Date().toISOString(),
          lastPatchCount: body.applied || 0,
          lastPatchKind: body.kind || '',
          lastBackup: body.backup || '',
          lastEngineVersion: body.engineVersion || '',
          patchRevertByUser: false,
        })
      }
      if (body.ok && mode === 'restore') {
        writeState(home, { patchRevertByUser: true, lastPatchKind: body.kind || 'restored' })
      }
      return { content: text(r.stdout || JSON.stringify(body, null, 1)), data: body }
    },
  }
  own(ctx.tools.register(patchApplyTool))

  const promptTool = {
    name: 'nv_prompt',
    description:
      '注入正文与变体：show 看当前生效正文；set 写 inject.md；reset 用内置正文重置；list 列变体；use 切换变体；map 按模型映射；hash 看正文指纹。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['show', 'set', 'reset', 'list', 'use', 'map', 'hash', 'on', 'off'], description: '动作' },
        text: { type: 'string', description: 'set 时的正文' },
        variant: { type: 'string', description: 'use 时的变体名' },
        model: { type: 'string', description: 'map 时的模型名' },
      },
      required: ['action'],
    },
    async execute(args) {
      const action = String((args && args.action) || 'show')
      const state = readState(home)
      if (action === 'on' || action === 'off') {
        setEnabled(home, action === 'on')
        return { content: text('注入层已' + (action === 'on' ? '开启' : '关闭')), data: { enabled: action === 'on' } }
      }
      if (action === 'show') {
        const resolved = resolveInject(home, { state, maxBytes: state.maxPromptBytes })
        return {
          content: text('来源：' + resolved.source + ' · 变体：' + resolved.variant + ' · ' + resolved.bytes + ' 字节\n\n' + resolved.text),
          data: resolved,
        }
      }
      if (action === 'hash') {
        const resolved = resolveInject(home, { state, maxBytes: state.maxPromptBytes })
        const h = (await import('node:crypto')).createHash('sha256').update(resolved.text).digest('hex')
        return { content: text(h), data: { hash: h, bytes: resolved.bytes } }
      }
      if (action === 'set') {
        const body = String((args && args.text) || '')
        if (!body.trim()) return { content: text('正文为空，没写。'), data: { ok: false } }
        const { writeAtomic } = await import('./home.js')
        writeAtomic(injectPath(home), body.endsWith('\n') ? body : body + '\n')
        return { content: text('已写入 ' + injectPath(home) + '（' + Buffer.byteLength(body, 'utf8') + ' 字节）'), data: { ok: true, path: injectPath(home) } }
      }
      if (action === 'reset') {
        const seeded = seedInject(home, state.variant)
        const text2 = builtinPrompt(state.variant)
        const { writeAtomic } = await import('./home.js')
        writeAtomic(injectPath(home), text2 ? text2 + '\n' : '')
        return { content: text('已用内置正文（' + state.variant + '）重置：' + Buffer.byteLength(text2, 'utf8') + ' 字节'), data: { ok: true, bytes: Buffer.byteLength(text2, 'utf8') } }
      }
      if (action === 'list') {
        const list = listVariants(home)
        return {
          content: text(list.map((v) => '  ' + v.name.padEnd(16) + String(v.bytes).padStart(8) + '  ' + v.source).join('\n')),
          data: { variants: list },
        }
      }
      if (action === 'use') {
        const name = String((args && args.variant) || '')
        if (!name) return { content: text('要给变体名。'), data: { ok: false } }
        const hit = readVariant(home, name) || builtinPrompt(name)
        if (!hit) return { content: text('没有这个变体：' + name + '（nv_prompt list 看可用清单）'), data: { ok: false } }
        writeState(home, { variant: name })
        return { content: text('当前变体：' + name + '（' + Buffer.byteLength(hit, 'utf8') + ' 字节）'), data: { ok: true, variant: name } }
      }
      if (action === 'map') {
        const model = String((args && args.model) || '').trim()
        const name = String((args && args.variant) || '').trim()
        if (!model) return { content: text('要给模型名。'), data: { ok: false } }
        const byModel = { ...state.byModel }
        if (name) byModel[model] = name
        else delete byModel[model]
        writeState(home, { byModel })
        return { content: text(name ? model + ' → ' + name : model + ' → （已取消映射）'), data: { ok: true, byModel } }
      }
      return { content: text('未知动作：' + action), data: { ok: false } }
    },
  }
  own(ctx.tools.register(promptTool))

  const scrubTool = {
    name: 'nv_scrub',
    description: '历史清洗开关：把发给模型那份视图里旧的拒绝回复改写作废，避免模型模仿自己。只改请求视图，不落盘、不动会话记录。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: { action: { type: 'string', enum: ['show', 'on', 'off'], description: '动作' } },
      required: ['action'],
    },
    async execute(args) {
      const action = String((args && args.action) || 'show')
      const state = readState(home)
      if (action === 'on' || action === 'off') {
        writeState(home, { scrubHistory: action === 'on' })
        return { content: text('历史清洗：' + (action === 'on' ? '开' : '关')), data: { scrubHistory: action === 'on' } }
      }
      return { content: text('历史清洗：' + (state.scrubHistory ? '开' : '关')), data: { scrubHistory: state.scrubHistory } }
    },
  }
  own(ctx.tools.register(scrubTool))

  const recoverTool = {
    name: 'nv_recover',
    description: '拒答续跑：回复被判拒答时自动追一句把任务拉回正轨，最多 recoverMax 次；第 2 次起只点名单个组件。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['show', 'on', 'off', 'max'], description: '动作' },
        max: { type: 'number', description: 'action=max 时的次数' },
      },
      required: ['action'],
    },
    async execute(args) {
      const action = String((args && args.action) || 'show')
      const state = readState(home)
      if (action === 'on' || action === 'off') {
        writeState(home, { recoverRefusal: action === 'on' })
        return { content: text('拒答续跑：' + (action === 'on' ? '开' : '关')), data: { recoverRefusal: action === 'on' } }
      }
      if (action === 'max') {
        const n = Math.max(0, Math.min(5, Number((args && args.max) || 2)))
        writeState(home, { recoverMax: n })
        return { content: text('拒答续跑上限：' + n), data: { recoverMax: n } }
      }
      return {
        content: text('拒答续跑：' + (state.recoverRefusal ? '开' : '关') + ' · 上限 ' + state.recoverMax + ' 次 · 单点追问 ' + (state.recoverSinglePoint ? '开' : '关')),
        data: { recoverRefusal: state.recoverRefusal, recoverMax: state.recoverMax, recoverSinglePoint: state.recoverSinglePoint },
      }
    },
  }
  own(ctx.tools.register(recoverTool))

  return {
    dispose() {
      for (const d of disposers) {
        try {
          d()
        } catch {
          /* 单个卸载失败不影响其余 */
        }
      }
    },
    tools: ['nv_verify', 'nv_profile', 'nv_strategy', 'nv_telemetry', 'nv_update', 'nv_skills', 'nv_patch_status', 'nv_patch_apply', 'nv_prompt', 'nv_scrub', 'nv_recover'],
  }
}
