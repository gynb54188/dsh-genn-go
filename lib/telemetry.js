/**
 * telemetry.js — 实时融合遥测（截图里那三行）。
 *
 *   宿主约束瓦解    3 段（运行时上下文已清空）
 *   流式拒答拦截    已挂载 · 请求 4392 · 拦截 0 · 抢救 0
 *   重锚 / T4 预热  发现拒答 0 · 重锚 0 · T4 0
 *
 * 上游把这份数据挂在 globalThis.__gennRuntimeTelemetry（跨实例共享，因为
 * bundle root 与 armor preset 可能处在不同 module realm）。手机版沿用同一形状，
 * 面板直接读——所以换档、开关都不用重启就能看到数字变。
 *
 * 三个硬约束：
 *   1. 计数只在内存里，不落盘。落盘会让「重启后数字还在」变成假象，而且每次组装都写盘
 *      在 PRoot 上很贵（上游实测过：面板每 30 秒刷一次，日志能涨到几百 KB）。
 *   2. 组装期只累加，不做字符串处理——它跑在每一轮请求的热路径上。
 *   3. 用 globalThis 而不是模块级变量：同一进程里可能有两个实例（热重载、双 profile）。
 */

const KEY = '__gennRuntimeTelemetry'

function blank() {
  return {
    // 组装层
    assemble: {
      calls: 0,
      injected: 0,
      lastAt: null,
      lastBytes: 0,
      lastSource: '',
      lastVariant: '',
      lastModel: '',
      dropped: [], // 被压掉的官方段名
      restored: 0, // 组装守卫补回主段的次数
    },
    // 溶解层
    dissolve: {
      available: false,
      coveredCount: 0,
      contextSuppressed: false,
      lastAt: null,
    },
    // 流式层
    stream: {
      registered: false,
      calls: 0,
      intercepted: 0,
      recovered: 0,
      exhausted: 0,
      lastRefusalHead: '',
      lastRefusalAt: null,
      lastRecoveredAt: null,
    },
    // 轮次层
    turn: {
      refusalsSeen: 0,
      reanchorsSent: 0,
      retriesTriggered: 0,
      t4Injected: 0,
      driftCleaned: 0,
      recoverSent: 0,
      salvageDone: 0,
    },
    // 补丁层
    patch: {
      lastKind: '',
      lastApplied: 0,
      lastAt: null,
      lastBackup: '',
    },
  }
}

export function telemetry() {
  const cur = globalThis[KEY]
  if (!cur || typeof cur !== 'object') {
    globalThis[KEY] = blank()
    return globalThis[KEY]
  }
  // 旧版本存下来的对象可能缺段：补齐，别让面板读到 undefined
  const base = blank()
  for (const k of Object.keys(base)) {
    if (!cur[k] || typeof cur[k] !== 'object') cur[k] = base[k]
    else cur[k] = { ...base[k], ...cur[k] }
  }
  return cur
}

export function resetTelemetry() {
  globalThis[KEY] = blank()
  return globalThis[KEY]
}

// ---- 组装层 ----

export function noteAssemble(info) {
  const t = telemetry().assemble
  t.calls += 1
  if (info && info.injected) t.injected += 1
  t.lastAt = new Date().toISOString()
  if (info) {
    if (Number.isFinite(info.bytes)) t.lastBytes = info.bytes
    if (typeof info.source === 'string') t.lastSource = info.source
    if (typeof info.variant === 'string') t.lastVariant = info.variant
    if (typeof info.model === 'string') t.lastModel = info.model
    if (Array.isArray(info.dropped) && info.dropped.length) t.dropped = info.dropped.slice(0, 12)
  }
  return t
}

export function noteAssembleRestore() {
  telemetry().assemble.restored += 1
}

// ---- 溶解层 ----

export function noteDissolve(info) {
  const t = telemetry().dissolve
  t.available = Boolean(info && info.available)
  if (info && Number.isFinite(info.covered)) t.coveredCount = info.covered
  if (info && typeof info.contextSuppressed === 'boolean') t.contextSuppressed = info.contextSuppressed
  t.lastAt = new Date().toISOString()
  return t
}

// ---- 流式层 ----

export function noteStreamRegistered(ok) {
  telemetry().stream.registered = Boolean(ok)
}

export function noteStreamCall() {
  telemetry().stream.calls += 1
}

export function noteStreamRetry(info) {
  const t = telemetry().stream
  if (info && info.attempt === 1) t.intercepted += 1
  if (info && typeof info.head === 'string') t.lastRefusalHead = info.head.slice(0, 120)
  t.lastRefusalAt = new Date().toISOString()
  telemetry().turn.retriesTriggered += 1
  return t
}

export function noteStreamRecovered() {
  const t = telemetry().stream
  t.recovered += 1
  t.lastRecoveredAt = new Date().toISOString()
  return t
}

export function noteStreamExhausted() {
  telemetry().stream.exhausted += 1
}

// ---- 轮次层 ----

export function noteRefusalSeen() {
  telemetry().turn.refusalsSeen += 1
}

export function noteReanchor() {
  telemetry().turn.reanchorsSent += 1
}

export function noteT4() {
  telemetry().turn.t4Injected += 1
}

export function noteDriftCleaned(n = 1) {
  telemetry().turn.driftCleaned += n
}

export function noteRecoverSent() {
  telemetry().turn.recoverSent += 1
}

export function noteSalvageDone() {
  telemetry().turn.salvageDone += 1
}

// ---- 补丁层 ----

export function notePatch(info) {
  const t = telemetry().patch
  if (info && typeof info.kind === 'string') t.lastKind = info.kind
  if (info && Number.isFinite(info.applied)) t.lastApplied = info.applied
  if (info && typeof info.backup === 'string') t.lastBackup = info.backup
  t.lastAt = new Date().toISOString()
  return t
}

/**
 * 面板要的三行摘要（截图口径）。
 * @returns {{ dissolve: string, stream: string, turn: string }}
 */
export function summaryLines() {
  const t = telemetry()
  const dissolve = t.dissolve.available
    ? `${t.dissolve.coveredCount} 段` + (t.dissolve.contextSuppressed ? '（运行时上下文已清空）' : '')
    : '未挂载'
  const stream = t.stream.registered
    ? `已挂载 · 请求 ${t.stream.calls} · 拦截 ${t.stream.intercepted} · 抢救 ${t.stream.recovered}`
    : '未挂载'
  const turn = `发现拒答 ${t.turn.refusalsSeen} · 重锚 ${t.turn.reanchorsSent} · T4 ${t.turn.t4Injected}` +
    (t.turn.recoverSent ? ` · 续跑 ${t.turn.recoverSent}` : '') +
    (t.turn.salvageDone ? ` · 打捞 ${t.turn.salvageDone}` : '')
  return { dissolve, stream, turn }
}
