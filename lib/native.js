/**
 * native.js — dsh-go 原生界面的薄封装。
 *
 * 真正的注册逻辑全在 dshgo.js：胶囊 / 状态条 / 两个面板 / 输入区按钮。
 * 这里只负责「拿到桥接没有」这一层判断与诊断落盘——分开的原因很实际：
 * dshgo.js 里全是桥接协议细节，出问题时想先确认「到底有没有拿到 bridge」，
 * 而不是翻两百行注册代码。
 *
 * 不能写 ctx.dshGo：cordis 会抛 cannot get property "dshGo" without inject。
 * ctx.get(name, false) 是唯一不声明 inject 也能拿服务的口子。
 */
import { snapshot } from './view.js'
import { installDshGo, uninstallDshGo, isEmbeddedRuntime } from './dshgo.js'
import { appendDiag } from './home.js'

export function installNative(ctx, deps) {
  const { home, config, warn } = deps
  let bridge = null
  try {
    bridge = typeof ctx?.get === 'function' ? ctx.get('dshGo', false) : null
  } catch {
    bridge = null
  }
  // 先把「拿到什么」记下来，再去判断——出问题时这行是唯一的线索
  appendDiag(home, {
    stage: 'native-enter',
    hasCtx: Boolean(ctx),
    hasBridge: Boolean(bridge),
    bridgeType: typeof bridge,
    bridgeKeys: bridge && typeof bridge === 'object' ? Object.keys(bridge) : [],
    strip: bridge ? typeof bridge.strip : 'n/a',
    panel: bridge ? typeof bridge.panel : 'n/a',
    action: bridge ? typeof bridge.action : 'n/a',
    on: bridge ? typeof bridge.on : 'n/a',
    refresh: bridge ? typeof bridge.refresh : 'n/a',
    embedded: isEmbeddedRuntime(),
  })
  if (!bridge || typeof bridge !== 'object') {
    appendDiag(home, { stage: 'native-abort', reason: 'bridge 不存在或不是对象' })
    return false
  }

  const pushes = new Set()
  const bump = () => {
    try {
      bridge.refresh?.()
    } catch {
      /* 旧桥接没有 refresh，忽略 */
    }
    for (const push of [...pushes]) {
      try {
        push()
      } catch {
        /* 单个订阅坏了不影响其余 */
      }
    }
  }

  const registered = installDshGo(ctx, {
    bridge,
    home,
    config,
    warn: (message) => {
      try {
        warn(message)
      } catch {
        /* ignore */
      }
      appendDiag(home, { stage: 'native-warn', why: String(message) })
    },
    snapshot: () => snapshot(home, config),
    bump,
    subscribe(push) {
      pushes.add(push)
      return () => pushes.delete(push)
    },
  })

  return {
    dispose() {
      try {
        uninstallDshGo(registered)
      } catch {
        /* ignore */
      }
      pushes.clear()
      appendDiag(home, { stage: 'native-dispose' })
    },
  }
}
