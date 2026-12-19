/**
 * dshgo.js — 与 dsh-go 原生界面的桥接（面板 / 状态条 / 按钮）。
 *
 * 真实 API（从 dsh-purge-go 的 dshgo.js 学来的唯一可跑参考）：
 *
 *   const go = ctx.get('dshGo', false)          // 必须走 get(name, false)，直接 ctx.dshGo 会抛
 *   go.panel(id, {
 *     view: () => ({ v: 1, type: 'stack', ... }),   // 必填，函数
 *     data: (scope, emit) => { ...; return cleanup },
 *     actions: { 按钮id: () => ({ toast }) | ({ pending, result }) },
 *   })
 *   go.strip(id, (scope, emit) => { ... })
 *   go.refresh(panelId)
 *
 * 三个实测踩过的坑：
 *   1. `view` 是必填且必须是函数。传对象会报
 *      `dshGo.panel: { view } is required (an object or a function)` —— 上一版就是这么错的。
 *   2. 视图是声明式 JSON，不是 React。节点类型只有 callout / text / metric / kv /
 *      actions / stack / tabs / divider；数据用 `{ $: 'data.xxx' }` 绑。
 *   3. 同步回调超时 3 秒；打补丁十几秒起步，必须用 deferred
 *      （`{ pending: { label, timeoutMs }, result: async (signal) => ... }`）。
 *      deferred 硬上限：label ≤16 字、timeoutMs ≤60s、并发 ≤2。
 */
import { appendDiag } from './home.js'
import { buildView, buildStrip, buildActions, buildDynamicActions, invalidatePatches } from './view.js'

/**
 * 这两个 id 必须与 package.json 的 `dshGo.contributes` 完全一致：
 *   · PANEL_ID  = dshGo.contributes.panels[].id          → App 用它把面板挂进 session.tab / chat.panel / features
 *   · ALERT_ID  = dshGo.contributes['composer.strip'][].id → App 用它把状态条挂进输入区
 *
 * 不一致的后果：go.panel() 注册成功、不报错，但界面上一个入口都没有——
 * App 是按清单渲染入口的，注册只是给入口提供数据。上一版就是漏了整个 dshGo 字段，
 * 所以面板代码跑得好好的、菜单却没有。
 */
const PANEL_ID = 'status'
const ALERT_ID = 'genn-alert'

/** 面板数据推送间隔。原生界面自己也会重绘，这个只用来推「变了的数字」。 */
const REFRESH_MS = 4000

export function installDshGo(ctx, deps) {
  const { home, warn } = deps

  // 不能写 ctx.dshGo：cordis 会抛 cannot get property "dshGo" without inject。
  // ctx.get(name, false) 是唯一不声明 inject 也能拿服务的口子。
  let go = null
  try {
    go = typeof ctx?.get === 'function' ? ctx.get('dshGo', false) : null
  } catch {
    go = null
  }

  appendDiag(home, {
    stage: 'dshgo-enter',
    hasGo: Boolean(go),
    goType: typeof go,
    keys: go && typeof go === 'object' ? Object.keys(go) : [],
    strip: go ? typeof go.strip : 'n/a',
    panel: go ? typeof go.panel : 'n/a',
    refresh: go ? typeof go.refresh : 'n/a',
  })

  if (!go || typeof go !== 'object') {
    appendDiag(home, { stage: 'dshgo-abort', reason: 'bridge 不存在' })
    return { ok: false, reason: 'no-bridge' }
  }

  const cleanups = []
  const timers = new Set()
  const emitters = new Set()

  /** 请求原生界面重绘：先推数据，再让 bridge 刷新。 */
  const push = (hard = false) => {
    for (const emit of [...emitters]) {
      try {
        emit()
      } catch {
        /* 单个订阅坏了不影响其余 */
      }
    }
    if (hard || typeof go.refresh === 'function') {
      try {
        go.refresh(PANEL_ID)
      } catch {
        /* 老桥接没有 refresh */
      }
    }
  }

  // ---- 状态条：只在异常时出字 ----
  if (typeof go.strip === 'function') {
    try {
      const off = go.strip(ALERT_ID, (scope, emit) => {
        emitters.add(emit)
        const first = setTimeout(() => {
          try {
            emit(buildStrip(home))
          } catch {
            /* ignore */
          }
        }, 0)
        if (typeof first.unref === 'function') first.unref()
        timers.add(first)

        const timer = setInterval(() => {
          try {
            emit(buildStrip(home))
          } catch {
            /* ignore */
          }
        }, REFRESH_MS)
        if (typeof timer.unref === 'function') timer.unref()
        timers.add(timer)

        return () => {
          clearInterval(timer)
          timers.delete(timer)
          timers.delete(first)
          emitters.delete(emit)
        }
      })
      if (typeof off === 'function') cleanups.push(off)
      appendDiag(home, { stage: 'dshgo-strip', ok: true })
    } catch (error) {
      warn('状态条注册失败：' + String((error && error.message) || error))
      appendDiag(home, { stage: 'dshgo-strip-err', why: String((error && error.message) || error) })
    }
  }

  // ---- 面板 ----
  if (typeof go.panel === 'function') {
    try {
      const actions = { ...buildActions(home, push), ...buildDynamicActions(home, push) }
      const off = go.panel(PANEL_ID, {
        // 必填，且必须是函数
        view: () => buildView(home),
        // 数据推送：返回 cleanup
        data: (scope, emit) => {
          emitters.add(emit)
          const first = setTimeout(() => {
            try {
              emit()
            } catch {
              /* ignore */
            }
          }, 0)
          if (typeof first.unref === 'function') first.unref()
          timers.add(first)

          const timer = setInterval(() => {
            try {
              emit()
            } catch {
              /* ignore */
            }
          }, REFRESH_MS)
          if (typeof timer.unref === 'function') timer.unref()
          timers.add(timer)

          return () => {
            clearInterval(timer)
            timers.delete(timer)
            timers.delete(first)
            emitters.delete(emit)
          }
        },
        actions,
      })
      if (typeof off === 'function') cleanups.push(off)
      appendDiag(home, { stage: 'dshgo-panel', ok: true, actions: Object.keys(actions).length })
    } catch (error) {
      warn('面板注册失败：' + String((error && error.message) || error))
      appendDiag(home, { stage: 'dshgo-panel-err', why: String((error && error.message) || error) })
    }
  }

  return {
    ok: true,
    ids: { panel: PANEL_ID, alert: ALERT_ID },
    push,
    dispose() {
      for (const t of timers) {
        try {
          clearInterval(t)
        } catch {
          /* ignore */
        }
      }
      timers.clear()
      emitters.clear()
      for (const c of cleanups) {
        try {
          if (typeof c === 'function') c()
        } catch {
          /* ignore */
        }
      }
      cleanups.length = 0
      appendDiag(home, { stage: 'dshgo-dispose' })
    },
  }
}

/** 探测桥接有没有、支持哪些方法（诊断用，不改状态）。 */
export function probeBridge(ctx) {
  let go = null
  try {
    go = typeof ctx?.get === 'function' ? ctx.get('dshGo', false) : null
  } catch {
    go = null
  }
  return {
    has: Boolean(go),
    keys: go && typeof go === 'object' ? Object.keys(go) : [],
    strip: go ? typeof go.strip : 'n/a',
    panel: go ? typeof go.panel : 'n/a',
    refresh: go ? typeof go.refresh : 'n/a',
  }
}
