/**
 * view.js — 原生面板视图 + 按钮动作。
 *
 * 节点类型只有这 8 种（从 dsh-purge-go 的 dshgo.js 统计出来的，不是猜的）：
 *   text / actions / callout / stack / collapsible / divider / metric / tabs
 *
 * 四条硬约束，全踩过：
 *
 *   1. **没有 kv 节点**。键值对要用 text 拼。我一开始写了 kv，App 报「插件界面有误」，
 *      诊断页显示 `/runtime/status 出错太多已停用`。
 *
 *   2. **text 必须是字符串**。`{ $: 'data.xxx' }` 只用于单个标量（callout.text、
 *      metric.value）；把它指向对象会渲染成 `[object Object]`——截图里那一片就是。
 *      动态内容要在生成 view 时就拼好，不能靠绑定。
 *
 *   3. **整块 view 组件数上限 120**。参考实现每 15 行拼一个 text 节点（行之间用 \n 连），
 *      83 行铺成 83 个节点会被截断。这里同样按 15 行一组。
 *
 *   4. `tabs` 要 `v: 2`，`items` 用 `label` / `children`（没有 id）；根节点不写 `title`
 *      （App 外层已有一行标题）。
 */
import fs from 'node:fs'
import { readState, writeState } from './state.js'
import { resolveInject, effectiveStrategy } from './prompt.js'
import { strategyById, STRATEGIES, normalizeStrategy, normalizeScope, strategyPatch } from './strategy.js'
import { summaryLines } from './telemetry.js'
import { updateSummary, checkUpdate, runUpdate } from './update.js'
import { verdict } from './hot.js'
import { detectRoot, engineVersion, engineSupported, loadPatches, probe, packageRoot, listBackups, backupRoot, apply, restore } from '../patches/lib/core.mjs'
import { RUNNING_VERSION, diskVersion, versionMismatch } from './version.js'
import { dshHome } from './home.js'
import { skillList } from './skills.js'
import { createHash } from 'node:crypto'
import { join } from 'node:path'

/** 补丁探测缓存：面板每次重绘都会调，全表扫一遍几十毫秒。 */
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

/** 一句话状态 + tone（good / warn / bad）。 */
function statusLine(home) {
  const state = readState(home)
  const engine = engineOf()
  const ap = probeOf(engine.root).applicable
  const up = updateSummary(home)

  // 只有代码层/补丁层才需要重启；内容层更新完就已经在用了，不该在这里吓人
  if (versionMismatch()) return { tone: 'warn', text: '代码层已更新，重启引擎后全生效（当前跑 ' + RUNNING_VERSION + '，磁盘 ' + diskVersion() + '）' }
  if (engine.root && engine.version && !engine.supported) {
    return { tone: 'warn', text: '引擎 ' + engine.version + ' 不在适配表：注入层照常，补丁层别硬打' }
  }
  if (!state.enabled) {
    // 默认状态就是这句：装上插件但没点过「一键开启」。
    // 不能说「正常工作」——那会让人以为已经生效（截图里就是这个误导）。
    return { tone: 'warn', text: '还没开启：点下面的「一键开启」注入提示词并打补丁' }
  }
  if (state.lastPatchAt && ap.total && ap.done === 0) {
    return { tone: 'bad', text: '补丁被冲掉了（0/' + ap.total + '），点「一键开启」重打' }
  }
  if (up.available) return { tone: 'warn', text: '有新版本 ' + up.latest + '（当前 ' + RUNNING_VERSION + '）' }
  if (up.upstreamAvailable) return { tone: 'warn', text: '上游已发 ' + up.upstreamLatest + '，还没移植到本插件' }
  const s = strategyById(effectiveStrategy(state))
  return { tone: 'good', text: '破甲正常工作 · ' + (s ? s.short : '?') + '档 · 补丁 ' + ap.done + '/' + ap.total }
}

/**
 * 把若干行拼成 text 节点，每 15 行一个节点。
 *
 * 为什么分组：整块 view 的组件数上限 120，一行一个节点会在明细多时被截断
 * （参考实现注释里写的实测结论）。行之间用 \n 连，渲染出来仍是一行一条。
 */
function textNodes(lines, perNode = 15) {
  const clean = lines.map((x) => String(x ?? '')).filter((x) => x.length > 0)
  const out = []
  for (let i = 0; i < clean.length; i += perNode) {
    out.push({ type: 'text', text: clean.slice(i, i + perNode).join('\n') })
  }
  return out
}

/**
 * 生成三个页签的节点。全部在调用时算好并拼成字符串——
 * 不用 `{ $: 'data.xxx' }` 绑动态文本（绑对象会渲染成 [object Object]）。
 */
export function buildView(home, opts = {}) {
  const state = readState(home)
  const engine = engineOf()
  const ap = probeOf(engine.root).applicable
  const resolved = resolveInject(home, { state, maxBytes: state.maxPromptBytes })
  const strat = effectiveStrategy(state)
  const s = strategyById(strat)
  const tele = summaryLines()
  const up = updateSummary(home)
  const st = statusLine(home)
  const skillTotal = (() => {
    try {
      return skillList().length
    } catch {
      return 0
    }
  })()
  const promptHash = createHash('sha256').update(resolved.text).digest('hex').slice(0, 10)
  const buildId = 'genn-go-' + String(RUNNING_VERSION).replace(/\./g, '') + '-' + promptHash.slice(0, 4)

  // ---- 状态页 ----
  const statusPage = [
    { type: 'callout', tone: st.tone, text: st.text },
    {
      type: 'metric',
      label: '补丁',
      value: ap.done + '/' + ap.total,
      tone: ap.total && ap.done === ap.total ? 'good' : ap.done === 0 ? 'bad' : 'warn',
    },
    ...textNodes([
      '插件版本　' + RUNNING_VERSION + (versionMismatch() ? '（磁盘 ' + diskVersion() + '）' : ''),
      '程序编号　' + buildId,
      '当前策略　' + (s ? s.name : strat) + (s && s.default ? '（默认）' : ''),
      '提示词指纹　' + promptHash + '…',
      '生效范围　' + (state.scope === 'global' ? '所有聊天（全局）' : '仅破甲模式'),
      '首轮思考档　' + (state.lowDefault ? '默认 low' : '跟随界面'),
      '引擎　' + (engine.version || '?') + (engine.supported ? '' : '（未适配）'),
      '上次打补丁　' + (state.lastPatchAt || '从未'),
    ]),
    // 按钮字段照参考实现：{ label, action, icon, style }。
    // 之前写成 { id, label, tone } —— App 认不出 action，整块按钮区报「按钮无法显示」。
    {
      type: 'actions',
      items: [
        { label: '重读', action: 'refresh', icon: 'refresh', style: 'primary' },
        { label: '一键开启', action: 'oneClick', icon: 'bolt' },
        { label: '开关注入', action: 'toggle', icon: 'power' },
        up.available
          ? { label: '更新', action: 'update', icon: 'download' }
          : { label: '还原补丁', action: 'patchRevert', icon: 'retry' },
      ],
    },
  ]

  // ---- 策略页 ----
  // 档位按钮必须拆组：App 每个 actions 块上限 4 个，多的被直接丢掉。
  // 全挤一块的话最后一档永远点不到，而且不报错。
  const strategyButtons = STRATEGIES.map((x) => ({
    label: (x.id === strat ? '● ' : '') + x.short,
    action: 'strategy:' + x.id,
    icon: 'shield',
    style: x.id === strat ? 'primary' : 'plain',
  }))
  const chunk = (arr, n) => {
    const out = []
    for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n))
    return out
  }
  const strategyPage = [
    { type: 'text', text: '策略档位（热切换，不用重启）' },
    ...chunk(strategyButtons, 4).map((items) => ({ type: 'actions', items })),
    { type: 'text', text: '生效范围' },
    {
      type: 'actions',
      items: [
        { label: '仅破甲模式', action: 'scope:local', icon: 'shield', style: state.scope === 'global' ? 'plain' : 'primary' },
        { label: '所有聊天', action: 'scope:global', icon: 'globe', style: state.scope === 'global' ? 'primary' : 'plain' },
      ],
    },
    { type: 'text', text: '首轮思考强度（默认 low）' },
    {
      type: 'actions',
      items: [
        { label: '首轮 low', action: 'low:on', icon: 'bolt', style: state.lowDefault ? 'primary' : 'plain' },
        { label: '跟随界面', action: 'low:off', icon: 'power', style: state.lowDefault ? 'plain' : 'primary' },
      ],
    },
    { type: 'divider' },
    { type: 'text', text: '实时融合遥测' },
    ...textNodes(['宿主约束瓦解　' + tele.dissolve, '流式拒答拦截　' + tele.stream, '重锚 / T4　' + tele.turn]),
    { type: 'divider' },
    { type: 'text', text: '内置技能：' + (state.skillsEnabled !== false ? '开' : '关') + '（共 ' + skillTotal + ' 个）' },
    {
      type: 'actions',
      items: [
        { label: '开技能', action: 'skills:on', icon: 'bolt', style: state.skillsEnabled !== false ? 'primary' : 'plain' },
        { label: '关技能', action: 'skills:off', icon: 'power', style: state.skillsEnabled !== false ? 'plain' : 'primary' },
      ],
    },
  ]

  // ---- 关于页 ----
  const aboutPage = [
    ...textNodes([
      '本仓库　' + (up.selfRepo || '—'),
      '上游　' + (up.upstreamRepo || '—'),
      '当前版本　' + RUNNING_VERSION,
      '本仓库最新　' + (up.latest || '未查'),
      '上游最新　' + (up.upstreamLatest || '未查'),
      '上次检查　' + (up.at || '从未'),
    ]),
    {
      type: 'actions',
      items: [
        { label: '检测更新', action: 'checkUpdate', icon: 'refresh' },
        ...(up.available
          ? [{ label: '更新到 ' + up.latest, action: 'update', icon: 'download', style: 'primary' }]
          : []),
      ],
    },
    { type: 'divider' },
    ...textNodes([
      '正文　' + resolved.bytes + ' B · ' + resolved.source,
      '内置技能　' + (state.skillsEnabled !== false ? '开（' + skillTotal + ' 个）' : '关'),
      '历史清洗　' + (state.scrubHistory ? '开' : '关'),
      '拒答续跑　' + (state.recoverRefusal ? '开' : '关') + ' ×' + state.recoverMax,
      '截断打捞　' + (state.salvageReply ? '开' : '关'),
    ]),
  ]

  if (!bridgeSupportsV2(home, opts.bridgeVersion)) {
    return {
      v: 1,
      type: 'stack',
      title: '无限N代',
      children: [...statusPage, { type: 'divider' }, ...strategyPage],
    }
  }

  return {
    v: 2,
    type: 'tabs',
    // 不写 title / accent：App 外层已有标题，accent 会改掉按钮与 callout 的配色
    items: [
      { label: '状态', children: statusPage },
      { label: '策略', children: strategyPage },
      { label: '关于', children: aboutPage },
    ],
  }
}

// ---- 桥接版本探测 ----
let v2Cache = null

/**
 * @param {string} homeArg DSH_HOME
 * @param {string} [override] 显式指定桥接版本（测试用）。给了就不读盘。
 */
export function bridgeSupportsV2(homeArg, override) {
  // 显式版本优先：测试必须能控制这个分支，否则「本机有没有 /etc/dsh-app/runtime.json」
  // 会决定断言结果——同一条测试在不同机器上一个过一个挂（实测踩过）。
  if (typeof override === 'string' && override.trim()) {
    const m = override.trim().match(/^(\d+)\.(\d+)/)
    if (!m) return false
    return Number(m[1]) > 0 || Number(m[2]) >= 4
  }

  const home = String(homeArg || process.env.DSH_HOME || '').trim() || dshHome()
  if (v2Cache && v2Cache.home === home) return v2Cache.value
  const candidates = ['/etc/dsh-app/runtime.json', join(home, 'dsh-app', 'runtime.json'), join(home, 'runtime.json')]
  for (const p of candidates) {
    try {
      const j = JSON.parse(fs.readFileSync(p, 'utf8'))
      const m = String(j.dshGoBridge || '').match(/^(\d+)\.(\d+)/)
      if (!m) continue
      v2Cache = { home, value: Number(m[1]) > 0 || Number(m[2]) >= 4 }
      return v2Cache.value
    } catch {
      /* 这个位置没有，试下一个 */
    }
  }
  return false
}

/**
 * 状态条（输入区上方的胶囊）。
 *
 * 返回**对象** `{ text, icon, tone }`，不是字符串——参考实现就是发对象，
 * App 侧判 `text.isNotEmpty` 才画。之前直接发字符串，状态条永远不出现。
 *
 * 正常态不再发空串：按用户要求常驻显示「破甲已开启 · N3.6档」绿字胶囊
 * （参考实现是异常才现身；这里改成和它截图里一样的常驻形态）。
 */
export function buildStrip(home) {
  const st = statusLine(home)
  if (st.tone === 'good') {
    const state = readState(home)
    const s = strategyById(effectiveStrategy(state))
    return { text: '破甲已开启 · ' + (s ? s.short : '?') + '档', icon: 'shield', tone: 'good' }
  }
  return { text: st.text, icon: 'warning', tone: st.tone === 'bad' ? 'bad' : 'warn' }
}

/**
 * 面板按钮回调。id 与 buildView 里的 `id` 一一对应。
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
        if (!r.ok) return { toast: '失败：' + r.kind + (r.errors.length ? ' — ' + String(r.errors[0].why).slice(0, 30) : '') }
        if (signal && signal.aborted) return { toast: '补丁已打上，界面没等到回话，重开面板看状态' }
        return { toast: '打了 ' + r.applied.length + ' 条（跳过 ' + r.skipped.length + '）' + healed }
      },
    }),

    // 键名与视图里的 `action` 一一对应；用参考实现的命名（patchRevert / update），
    // 不自己发明 restorePatches / doUpdate。
    patchRevert: () => ({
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
        if (r.available) return { toast: '有新版本 ' + r.latestVersion }
        if (r.upstreamAvailable) return { toast: '上游已发 ' + r.upstreamVersion + '，未移植' }
        if (r.error && !r.latestVersion) return { toast: '查不到：' + String(r.error).slice(0, 24) }
        return { toast: '已是最新 ' + (r.latestVersion || r.currentVersion) }
      },
    }),

    update: () => ({
      pending: { label: '正在更新…', timeoutMs: 60000 },
      result: async () => {
        const r = await runUpdate(home)
        push()
        // 面板只放一行：内容层热生效就直说已生效，代码/补丁层改了才提重启
        const line = r.ok ? (r.needRestart ? '更新完成，重启引擎后全生效' : '更新完成，已生效（免重启）') : '更新失败：' + String(r.error || '看日志').slice(0, 24)
        return { toast: line }
      },
    }),
  }
}

/** 策略 / 范围 / 思考档这类同步动作（id 形如 `strategy:armor-n3`）。 */
export function buildDynamicActions(home, push) {
  const make = (id) => () => {
    const [head, ...rest] = id.split(':')
    const arg = rest.join(':')
    if (head === 'strategy') {
      const norm = normalizeStrategy(arg)
      if (!norm) return { toast: '没有这一档' }
      const s = strategyById(norm)
      writeState(home, strategyPatch(s))
      push()
      return { toast: '已切到「' + s.name + '」' + (s.skillPack ? '，已自动开启技能包 ' + s.skillPack : '') }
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
    if (head === 'skills') {
      const on = arg !== 'off'
      writeState(home, { skillsEnabled: on })
      push()
      return { toast: on ? '内置技能已开启（10 秒内生效）' : '内置技能已关闭' }
    }
    return { toast: '未知动作' }
  }

  const out = {}
  for (const s of STRATEGIES) out['strategy:' + s.id] = make('strategy:' + s.id)
  out['scope:local'] = make('scope:local')
  out['scope:global'] = make('scope:global')
  out['low:on'] = make('low:on')
  out['low:off'] = make('low:off')
  out['skills:on'] = make('skills:on')
  out['skills:off'] = make('skills:off')
  return out
}
