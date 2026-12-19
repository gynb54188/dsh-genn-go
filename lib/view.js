/**
 * view.js — 原生面板的视图构造（dsh-go 桥接的声明式 JSON DSL）。
 *
 * 真实 API 形态（从 dsh-purge-go 的 dshgo.js 学来的，那是唯一能跑通的参考）：
 *
 *   go.panel(id, {
 *     view: () => ({ v: 1, type: 'stack', title: '...', children: [...] }),
 *     data: (scope, emit) => { ...; return cleanup },     // 推送数据
 *     actions: { 按钮id: () => ({ toast } | { pending, result }) },
 *   })
 *   go.strip(id, (scope, emit) => { ... })                 // 状态条
 *   go.refresh(panelId)                                    // 请求重绘
 *
 * 三个坑（都是我踩过的）：
 *   1. `view` 是**必填**，且必须是函数。传 `{ title, blocks }` 会报
 *      `dshGo.panel: { view } is required (an object or a function)`。
 *   2. 视图是**声明式 JSON**，不是 React：节点类型只有 callout / text / metric /
 *      actions / stack / tabs / divider / kv 这些，用 `{ $: 'data.xxx' }` 绑数据。
 *   3. 按钮上限 4 个/块，多出来的被 App 丢掉；deferred 有硬上限
 *      （label ≤16 字、timeoutMs ≤60s、并发 ≤2）。
 */
import { readState, writeState } from './state.js'
import { resolveInject, effectiveStrategy, strategyList } from './prompt.js'
import { strategyById, STRATEGIES, normalizeStrategy, normalizeScope } from './strategy.js'
import { summaryLines } from './telemetry.js'
import { updateSummary, checkUpdate, runUpdate, selfRepo, upstreamRepo } from './update.js'
import { detectRoot, engineVersion, engineSupported, loadPatches, probe, packageRoot, listBackups, backupRoot, apply, restore } from '../patches/lib/core.mjs'
import { RUNNING_VERSION, diskVersion, versionMismatch } from './version.js'
import { dshHome, isFile, injectPath } from './home.js'
import { createHash } from 'node:crypto'
import { join } from 'node:path'

/** 补丁探测缓存：面板 data() 每次重绘都会调，全表扫一遍几十毫秒。 */
let probeCache = { at: 0, root: '', data: null }
export function invalidatePatches() {
  probeCache = { at: 0, root: '', data: null }
}
function probeOf(root) {
  if (!root) return { rows: [], applicable: { done: 0, total: 0 } }
  const now = Date.now()
  if (probeCache.root === root && now - probeCache.at < 5000 && probeCache.data) return probeCache.data
  try {
    const patches = loadPatches(join(packageRoot(), 'patches.json'))
    const data = probe(patches, root)
    probeCache = { at: now, root, data }
    return data
  } catch {
    return { rows: [], applicable: { done: 0, total: 0 } }
  }
}

function engineOf() {
  try {
    const root = detectRoot()
    const version = engineVersion(root)
    return { root, version, supported: engineSupported(version) }
  } catch (error) {
    return { root: '', version: '', supported: false, error: String((error && error.message) || error) }
  }
}

/** 一句话状态 + tone。 */
function statusLine(home) {
  const state = readState(home)
  const engine = engineOf()
  const ap = probeOf(engine.root).applicable
  const up = updateSummary(home)

  if (versionMismatch()) {
    return { tone: 'warn', text: '插件已更新，重启引擎后生效（当前跑的是 ' + RUNNING_VERSION + '）' }
  }
  if (engine.root && engine.version && !engine.supported) {
    return { tone: 'warn', text: '引擎 ' + engine.version + ' 不在适配表：注入层照常，补丁层别硬打' }
  }
  if (!state.enabled) return { tone: 'warn', text: '注入层已关闭（破甲不生效），点下面的「开关注入」' }
  if (state.lastPatchAt && ap.total && ap.done === 0) {
    return { tone: 'bad', text: '补丁被冲掉了（0/' + ap.total + '），点「一键开启」重打' }
  }
  if (up.available) return { tone: 'warn', text: '有新版本 ' + up.latest + '（当前 ' + RUNNING_VERSION + '），点「更新」' }
  if (up.upstreamAvailable) return { tone: 'warn', text: '上游已发 ' + up.upstreamLatest + '，还没移植到本插件' }
  const s = strategyById(effectiveStrategy(state))
  return { tone: 'good', text: '破甲正常工作 · ' + (s ? s.short : '?') + '档 · 补丁 ' + ap.done + '/' + ap.total }
}

/**
 * data() 里预先算好的值，view 用 `{ $: 'data.xxx' }` 绑。
 * 这样重绘不重复算，且 view 里不出现任何逻辑。
 */
function collect(home) {
  const state = readState(home)
  const engine = engineOf()
  const ap = probeOf(engine.root).applicable
  const resolved = resolveInject(home, { state, maxBytes: state.maxPromptBytes })
  const strat = effectiveStrategy(state)
  const s = strategyById(strat)
  const tele = summaryLines()
  const up = updateSummary(home)
  const st = statusLine(home)
  const promptHash = createHash('sha256').update(resolved.text).digest('hex').slice(0, 10)
  const self = selfRepo()
  const upstream = upstreamRepo()

  return {
    tone: st.tone,
    summary: st.text,
    patchText: ap.done + '/' + ap.total,
    patchTone: ap.total && ap.done === ap.total ? 'good' : ap.done === 0 ? 'bad' : 'warn',
    engineText: (engine.version || '?') + (engine.supported ? '' : '（未适配）'),
    strategyName: (s ? s.name : strat) + (s && s.default ? '（默认）' : ''),
    scopeText: state.scope === 'global' ? '所有聊天（全局）' : '仅破甲模式',
    lowText: state.lowDefault ? '默认 low' : '跟随界面',
    promptText: resolved.bytes + ' B · ' + resolved.source,
    promptHash: promptHash + '…',
    buildId: 'genn-go-' + String(RUNNING_VERSION).replace(/\./g, '') + '-' + promptHash.slice(0, 4),
    version: RUNNING_VERSION + (versionMismatch() ? '（磁盘 ' + diskVersion() + '）' : ''),
    selfRepo: self ? self.owner + '/' + self.name : '',
    upstreamRepo: upstream ? upstream.owner + '/' + upstream.name : '',
    dissolveText: tele.dissolve,
    streamText: tele.stream,
    turnText: tele.turn,
    latestText: up.latest || '未查',
    upstreamText: up.upstreamLatest || '未查',
    updateChecked: up.at || '从未',
    scrubText: state.scrubHistory ? '开' : '关',
    recoverText: (state.recoverRefusal ? '开' : '关') + ' ×' + state.recoverMax,
    salvageText: state.salvageReply ? '开' : '关',
    lastPatchText: state.lastPatchAt || '从未',
    // 按钮：上限 4 个/块
    mainButtons: [
      { id: 'oneClick', label: '一键开启', tone: 'primary' },
      up.available ? { id: 'doUpdate', label: '更新' } : { id: 'restorePatches', label: '还原补丁' },
      { id: 'toggle', label: state.enabled ? '开关注入' : '开注入' },
      { id: 'refresh', label: '重读' },
    ],
    strategyButtons: STRATEGIES.map((x) => ({
      id: 'strategy:' + x.id,
      label: (x.id === strat ? '● ' : '') + x.short,
      tone: x.id === strat ? 'primary' : undefined,
    })),
    scopeButtons: [
      { id: 'scope:local', label: state.scope === 'global' ? '仅破甲模式' : '● 仅破甲模式', tone: state.scope === 'global' ? undefined : 'primary' },
      { id: 'scope:global', label: state.scope === 'global' ? '● 所有聊天' : '所有聊天', tone: state.scope === 'global' ? 'primary' : undefined },
    ],
    lowButtons: [
      { id: 'low:on', label: state.lowDefault ? '● 首轮 low' : '首轮 low', tone: state.lowDefault ? 'primary' : undefined },
      { id: 'low:off', label: state.lowDefault ? '跟随界面' : '● 跟随界面', tone: state.lowDefault ? undefined : 'primary' },
    ],
    updateButtons: [
      { id: 'checkUpdate', label: '检测更新' },
      ...(up.available ? [{ id: 'doUpdate', label: '更新到 ' + up.latest, tone: 'primary' }] : []),
    ],
  }
}

/**
 * 视图。三个页签：状态 / 策略 / 关于。
 *
 * 为什么分页：状态页是用户最常看的（一眼看出破甲在不在工作）；
 * 策略与关于是低频的，塞一页会把状态挤下去。
 */
export function buildView(home) {
  const statusPage = [
    { type: 'callout', tone: { $: 'data.tone' }, text: { $: 'data.summary' } },
    {
      type: 'metric',
      label: '补丁',
      value: { $: 'data.patchText' },
      tone: { $: 'data.patchTone' },
    },
    {
      type: 'kv',
      rows: [
        ['插件版本', { $: 'data.version' }],
        ['程序编号', { $: 'data.buildId' }],
        ['当前策略', { $: 'data.strategyName' }],
        ['提示词指纹', { $: 'data.promptHash' }],
        ['生效范围', { $: 'data.scopeText' }],
        ['首轮思考档', { $: 'data.lowText' }],
        ['引擎', { $: 'data.engineText' }],
        ['上次打补丁', { $: 'data.lastPatchText' }],
      ],
    },
    { type: 'actions', items: { $: 'data.mainButtons' } },
  ]

  const strategyPage = [
    { type: 'text', text: '策略档位（热切换，不用重启）' },
    { type: 'actions', items: { $: 'data.strategyButtons' } },
    { type: 'text', text: '生效范围' },
    { type: 'actions', items: { $: 'data.scopeButtons' } },
    { type: 'text', text: 'N3.5 思考强度（首轮默认 low）' },
    { type: 'actions', items: { $: 'data.lowButtons' } },
    { type: 'divider' },
    { type: 'text', text: '实时融合遥测' },
    {
      type: 'kv',
      rows: [
        ['宿主约束瓦解', { $: 'data.dissolveText' }],
        ['流式拒答拦截', { $: 'data.streamText' }],
        ['重锚 / T4', { $: 'data.turnText' }],
      ],
    },
  ]

  const aboutPage = [
    {
      type: 'kv',
      rows: [
        ['本仓库', { $: 'data.selfRepo' }],
        ['上游', { $: 'data.upstreamRepo' }],
        ['当前版本', { $: 'data.version' }],
        ['本仓库最新', { $: 'data.latestText' }],
        ['上游最新', { $: 'data.upstreamText' }],
        ['上次检查', { $: 'data.updateChecked' }],
      ],
    },
    { type: 'actions', items: { $: 'data.updateButtons' } },
    { type: 'divider' },
    {
      type: 'kv',
      rows: [
        ['正文', { $: 'data.promptText' }],
        ['历史清洗', { $: 'data.scrubText' }],
        ['拒答续跑', { $: 'data.recoverText' }],
        ['截断打捞', { $: 'data.salvageText' }],
      ],
    },
  ]

  return {
    v: 1,
    type: 'stack',
    title: '无限N代',
    children: [
      {
        type: 'tabs',
        items: [
          { id: 'status', label: '状态', children: statusPage },
          { id: 'strategy', label: '策略', children: strategyPage },
          { id: 'about', label: '关于', children: aboutPage },
        ],
      },
    ],
  }
}

/** 状态条：只在异常时出字，正常时发空串自己隐藏。 */
export function buildStrip(home) {
  const st = statusLine(home)
  return st.tone === 'good' ? '' : st.text
}

/**
 * 面板按钮回调。id 与 collect 里的 `id` 一一对应。
 *
 * 硬约束：同步回调超时 3 秒。打补丁要扫全引擎、改几十个文件、每个过 node --check，
 * 手机上十几秒起步——必须走 deferred（`{ pending, result }`）。
 */
export function buildActions(home, push) {
  return {
    refresh: () => {
      invalidatePatches()
      checkUpdate(home).then(() => push()).catch(() => {})
      push()
      return { toast: '已重读' }
    },

    toggle: () => {
      const next = !readState(home).enabled
      writeState(home, { enabled: next })
      push()
      return { toast: next ? '注入层已开启' : '注入层已关闭' }
    },

    // 一键开启：开注入 + 打补丁。慢，用 deferred。
    oneClick: () => ({
      pending: { label: '正在注入…', timeoutMs: 60000 },
      result: async (signal) => {
        if (signal && signal.aborted) return { toast: '已取消，什么都没做' }
        let wasEnabled = true
        try {
          wasEnabled = readState(home).enabled !== false
          if (!wasEnabled) writeState(home, { enabled: true })
        } catch (error) {
          return { toast: '开注入失败：' + String((error && error.message) || error).slice(0, 20) }
        }
        if (signal && signal.aborted) {
          if (!wasEnabled) {
            try {
              writeState(home, { enabled: false })
            } catch {
              /* 还原不了也要给话 */
            }
          }
          return { toast: '已取消，什么都没做' }
        }
        const engine = engineOf()
        if (!engine.root) return { toast: '找不到引擎根，补丁层用不了' }
        const patches = loadPatches(join(packageRoot(), 'patches.json'))
        const r = apply(patches, engine.root, home, {})
        writeState(home, {
          lastPatchAt: new Date().toISOString(),
          lastPatchCount: r.applied.length,
          lastPatchKind: r.kind,
          lastBackup: r.backup || '',
          lastEngineVersion: r.engineVersion || '',
          patchRevertByUser: false,
        })
        invalidatePatches()
        push(true)
        const healed = r.healed && r.healed.length ? '，自愈 ' + r.healed.length + ' 处 YAML' : ''
        if (!r.ok) {
          return { toast: '失败：' + r.kind + (r.errors.length ? ' — ' + r.errors[0].why.slice(0, 40) : '') }
        }
        if (signal && signal.aborted) return { toast: '补丁已打上，界面没等到回话，重开面板看状态' }
        return { toast: '打了 ' + r.applied.length + ' 条（跳过 ' + r.skipped.length + '）' + healed }
      },
    }),

    restorePatches: () => ({
      pending: { label: '正在还原…', timeoutMs: 60000 },
      result: async () => {
        const engine = engineOf()
        if (!engine.root) return { toast: '找不到引擎根' }
        const list = listBackups(home)
        if (!list.length) return { toast: '没有可用备份' }
        const r = restore(join(backupRoot(home), list[0]), engine.root)
        writeState(home, { patchRevertByUser: true, lastPatchKind: r.kind })
        invalidatePatches()
        push(true)
        return { toast: r.ok ? '还原 ' + r.restored.length + ' 个文件' : '还原失败：' + r.kind }
      },
    }),

    checkUpdate: () => ({
      pending: { label: '正在检查…', timeoutMs: 20000 },
      result: async () => {
        const r = await checkUpdate(home, { force: true })
        push()
        if (r.available) return { toast: '有新版本 ' + r.latestVersion + '，点「更新」' }
        if (r.upstreamAvailable) return { toast: '上游已发 ' + r.upstreamVersion + '，还没移植进来' }
        if (r.error && !r.latestVersion) return { toast: '查不到：' + String(r.error).slice(0, 30) }
        return { toast: '已是最新 ' + (r.latestVersion || r.currentVersion) }
      },
    }),

    doUpdate: () => ({
      pending: { label: '正在更新…', timeoutMs: 60000 },
      result: async () => {
        const r = await runUpdate(home)
        push()
        return r.ok ? { toast: '更新完成，重启引擎后生效' } : { toast: '更新失败：' + String(r.error || '看日志').slice(0, 30) }
      },
    }),
  }
}

/** 策略/范围/思考档这类同步动作（id 形如 `strategy:armor-n3`）。 */
export function buildDynamicActions(home, push) {
  const make = (id) => () => {
    const [head, ...rest] = id.split(':')
    const arg = rest.join(':')
    if (head === 'strategy') {
      const norm = normalizeStrategy(arg)
      if (!norm) return { toast: '没有这一档' }
      const s = strategyById(norm)
      writeState(home, { strategy: norm, variant: s.variant })
      push()
      return { toast: '已切到「' + s.name + '」（热生效）' }
    }
    if (head === 'scope') {
      const sc = normalizeScope(arg)
      if (!sc) return { toast: '范围只能是 local / global' }
      writeState(home, { scope: sc })
      push()
      return { toast: sc === 'global' ? '已切到「所有聊天」' : '已切到「仅破甲模式」' }
    }
    if (head === 'low') {
      const on = arg === 'on'
      writeState(home, { lowDefault: on })
      push()
      return { toast: on ? '已开启首轮 low' : '已关闭，跟随界面' }
    }
    return { toast: '未知动作' }
  }

  const out = {}
  for (const s of STRATEGIES) out['strategy:' + s.id] = make('strategy:' + s.id)
  out['scope:local'] = make('scope:local')
  out['scope:global'] = make('scope:global')
  out['low:on'] = make('low:on')
  out['low:off'] = make('low:off')
  return out
}
