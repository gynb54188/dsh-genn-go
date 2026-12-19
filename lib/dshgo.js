/**
 * dshgo.js — 与 dsh-go App 的桥接层：胶囊、状态条、面板骨架、按钮落位。
 *
 * 桌面版这一段在 dshgo.js 里塞了八百多行（asar 解包、Electron 重启、注册表探测）。
 * 手机上那些都没有落点，这里只留「把界面挂上去 + 收按钮回调」。
 *
 * 关键约束（实测踩过）：
 *   · 不能直接写 ctx.dshGo —— cordis 会抛 cannot get property "dshGo" without inject；
 *     必须 ctx.get('dshGo', false)。
 *   · bridge 的 on(id, fn) 是「订阅型」的，同一个 id 只能有一个订阅者；
 *     重复注册要先把旧的摘掉，否则第二个面板永远打不开。
 *   · 面板刷新有两条通道：bridge.refresh() 只刷状态条，面板重绘走 action 返回值里的
 *     { refresh: true }。只做一条会出现「状态变了但面板还是旧数字」。
 */
import { appendDiag } from './home.js'
import { isEmbeddedRuntimeHint } from './runtime.js'
import { STRATEGIES } from './strategy.js'

const T = (locale, zh, en) => (locale === 'en' ? en : zh)

const CAPSULE_ID = 'genn-capsule'
const ALERT_ID = 'genn-alert'

/**
 * 判断当前是不是 dsh-go 的嵌入式运行时（Android proot / App 私有目录）。
 * 只用于诊断与「要不要藏内置胶囊」的决策，不作为功能开关。
 */
export function isEmbeddedRuntime() {
  return isEmbeddedRuntimeHint()
}

/**
 * 藏掉 App 自带的「插件」胶囊。
 *
 * 只在嵌入式运行时做一次，做完记在 state.capsuleHandled —— 用户手动删掉
 * pluginCapsule 想恢复入口时，不能每次加载又给藏回去。
 */
export function hideBuiltinCapsule(home, bridge) {
  if (!bridge || typeof bridge !== 'object') return false
  try {
    if (typeof bridge.strip !== 'function') return false
    // 协议里 strip(id, text) 传空串就是隐藏；传 null 是移除订阅
    bridge.strip('pluginCapsule', '')
    appendDiag(home, { stage: 'capsule-hidden' })
    return true
  } catch (error) {
    appendDiag(home, { stage: 'capsule-hide-err', why: String((error && error.message) || error) })
    return false
  }
}

/**
 * 挂原生界面。
 * @param {any} ctx 已 inject(['dshGo']) 的 ctx
 * @param {{ bridge:any, home:string, config:any, warn:(m:string)=>void, snapshot:()=>any, bump:()=>void, subscribe:(fn:()=>void)=>()=>void }} deps
 */
export function installDshGo(ctx, deps) {
  const { bridge, home, config, warn, snapshot, bump, subscribe } = deps
  const registered = { ids: [], offs: [] }

  const call = (fn, fallback) => {
    try {
      return fn()
    } catch (error) {
      warn(String((error && error.message) || error))
      return fallback
    }
  }

  // ---- 胶囊：点一下开状态面板 ----
  call(() => {
    if (typeof bridge.action !== 'function') return null
    bridge.action(CAPSULE_ID, (args) => ({ open: 'genn-status' }))
    registered.ids.push(CAPSULE_ID)
    return null
  }, null)

  // ---- 状态条：订阅 strip，异常时才出字 ----
  call(() => {
    if (typeof bridge.on !== 'function') return null
    const off = bridge.on('strip', (args) => {
      const s = snapshot()
      return s.alert || ''
    })
    if (typeof off === 'function') registered.offs.push(off)
    registered.ids.push('strip')
    return null
  }, null)

  // ---- 面板数据源：bridge.panel(id, fn) ----
  call(() => {
    if (typeof bridge.panel !== 'function') return null
    for (const [id, fn] of [
      ['genn-status', (args) => ({ title: T(args?.locale, '破甲状态', 'Armor status'), blocks: snapshot().statusBlocks(args?.locale), refresh: true })],
      ['genn-patches', (args) => ({ title: T(args?.locale, '补丁明细', 'Patches'), blocks: snapshot().patchBlocks(args?.locale), refresh: true })],
    ]) {
      bridge.panel(id, fn)
      registered.ids.push(id)
    }
    return null
  }, null)

  // ---- 输入区按钮 ----
  call(() => {
    if (typeof bridge.action !== 'function') return null
    const actions = {
      'genn-toggle': () => {
        const r = snapshot().toggle()
        bump()
        return { toast: r.toast, refresh: true }
      },
      'genn-patch-apply': () => {
        const r = snapshot().patchApply()
        bump()
        return { toast: r.toast, refresh: true }
      },
      'genn-patch-restore': () => {
        const r = snapshot().patchRestore()
        bump()
        return { toast: r.toast, refresh: true }
      },
      'genn-reread': () => {
        snapshot().reread()
        bump()
        return { toast: '已重读', refresh: true }
      },
      'genn-open-status': () => ({ open: 'genn-status' }),
      'genn-open-patches': () => ({ open: 'genn-patches' }),
      // 检测更新：异步，桥接回调支持 Promise 返回
      'genn-check-update': () => {
        const p = snapshot().checkUpdateNow()
        bump()
        return p.then((r) => ({ toast: r.toast, refresh: true }))
      },
      'genn-do-update': () => {
        const p = snapshot().doUpdate()
        bump()
        return p.then((r) => ({ toast: r.toast, refresh: true }))
      },
    }

    // 动态 id：策略档 / 生效范围 / 首轮 low。
    // 面板上的按钮 id 是 `genn-strategy:<档id>` 这种带参数形式，不能逐个写死——
    // 加一档就得改这里。统一按前缀分发。
    const dispatch = (id, args) => {
      if (actions[id]) return actions[id](args)
      if (id.startsWith('genn-strategy:')) {
        const r = snapshot().setStrategy(id.slice('genn-strategy:'.length))
        bump()
        return { toast: r.toast, refresh: true }
      }
      if (id.startsWith('genn-scope:')) {
        const r = snapshot().setScope(id.slice('genn-scope:'.length))
        bump()
        return { toast: r.toast, refresh: true }
      }
      if (id.startsWith('genn-low:')) {
        const on = id.slice('genn-low:'.length) === 'on'
        const r = snapshot().setLowDefault(on)
        bump()
        return { toast: r.toast, refresh: true }
      }
      return null
    }

    // 静态 id 先注册（桥接要求按 id 注册）
    for (const [id, fn] of Object.entries(actions)) {
      bridge.action(id, fn)
      registered.ids.push(id)
    }

    // 动态 id：把每一档 / 每个范围 / 两个思考档都注册一遍。
    // 桥接是「按 id 注册回调」，不是「一个通配回调」——不预注册的话
    // 面板上那些按钮点下去没有任何反应，而且不报错（实测）。
    const dynamic = [
      ...STRATEGIES.map((s) => 'genn-strategy:' + s.id),
      'genn-scope:local',
      'genn-scope:global',
      'genn-low:on',
      'genn-low:off',
    ]
    for (const id of dynamic) {
      bridge.action(id, (args) => dispatch(id, args) || { toast: '', refresh: false })
      registered.ids.push(id)
    }
    return null
  }, null)

  // ---- 藏内置胶囊（只做一次） ----
  const embedded = isEmbeddedRuntime()
  if (embedded) {
    call(() => {
      hideBuiltinCapsule(home, bridge)
      return null
    }, null)
  }

  appendDiag(home, { stage: 'dshgo-installed', ids: registered.ids, embedded })

  return {
    ids: registered.ids,
    offs: registered.offs,
    unsubscribe: subscribe,
  }
}

export function uninstallDshGo(registered) {
  if (!registered) return false
  for (const off of registered.offs || []) {
    try {
      if (typeof off === 'function') off()
    } catch {
      /* ignore */
    }
  }
  registered.offs = []
  registered.ids = []
  return true
}

/** 原生界面副本（install.sh 复制过去的那一份）在手机上的位置。 */
export function profileLink(home) {
  return home ? `${home}/dsh-go/plugins/dsh-genn-go` : ''
}

/** 装完之后的提示文案（install.sh 与面板共用）。 */
export function reinstallDone(home, rootOverride) {
  const dir = rootOverride || profileLink(home)
  return [
    'dsh-genn-go 已就位：' + dir,
    '下一步：重启引擎（App 里退出再进），然后看 /genn status。',
  ].join('\n')
}

/** 面板/工具共用的视图构造（保留这个出口，外部脚本靠它取数）。 */
export function buildView(home, rootOverride) {
  return snapshotView(home)
}

function snapshotView(home) {
  // 延迟 import：view.js 反过来不依赖 dshgo.js，避免循环
  return import('./view.js').then((m) => m.snapshot(home))
}
