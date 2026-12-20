/**
 * lib/client.js — 客户端插件：把「无限N代」挂进侧边栏，并提供面板与菜单。
 *
 * 为什么必须有这一层：引擎的界面是客户端插件（`dsh.client` 字段 + 预构建 bundle），
 * 宿主侧（Node）注册不了任何界面元素。之前那版挂的是 `ctx.get('dshGo')` ——
 * 那个服务在这套引擎里根本不存在（实测全库搜 `dshGo` 零命中），
 * 所以一条菜单都不会出现，而插件本身是正常加载的。
 *
 * 格式（与官方 @deepseek-ai/dsh-client-ui-* 完全一致）：
 *   window.__ModuleLoader__.load({ id: '<包名>', factory: require => { ... } })
 *   · factory 里用 require('<包名>/client') 取 React / slots / primitives
 *   · 导出 `inject`（要哪些客户端服务）与 `apply(ctx)`（注册界面）
 *
 * 注册点（照 dsh-client-ui-plugin-manager 的写法）：
 *   ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name, id, order, label }, Icon))
 *   ctx.slots.register({ name: 'main', key: PANEL_ID, ... }, Page)
 *
 * 手写而不是用 JSX：这份文件要能直接被浏览器加载，不能带构建步骤。
 * 用 React.createElement 的别名 h()，读起来和 JSX 差不多。
 */

window.__ModuleLoader__.load({
  id: 'dsh-genn-go',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const react = require('react')
    const h = react.createElement

    // 液态玻璃：样式只注入一次，组件用 genng-glass 类复用。
    // 样式表由宿主 gennFace.glassCss() 提供（客户端 bundle 不能 import ESM）。
    let glassReady = false
    function ensureGlass(face) {
      if (glassReady) return
      try {
        const css = face && typeof face.glassCss === 'function' ? face.glassCss() : ''
        if (!css) return
        const doc = typeof document !== 'undefined' ? document : null
        if (!doc || typeof doc.createElement !== 'function') return
        if (doc.getElementById('genng-glass-style')) {
          glassReady = true
          return
        }
        const style = doc.createElement('style')
        style.id = 'genng-glass-style'
        style.textContent = css
        const head = doc.head || doc.documentElement
        if (!head || typeof head.appendChild !== 'function') return
        head.appendChild(style)
        glassReady = true
      } catch {
        /* 样式注入失败不影响功能 */
      }
    }

    /** 面板 id：侧边栏条目与主面板用同一个 key */
    const PANEL_ID = 'genn'
    const NS = 'genn'

    /** 侧边栏图标：一把「甲」字形的盾，用纯 SVG 免依赖 */
    function GenIcon(props) {
      const size = (props && props.size) || 18
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.8,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
        h('path', { d: 'M12 3l7 3v6c0 4.2-2.9 7.6-7 9-4.1-1.4-7-4.8-7-9V6l7-3z' }),
        h('path', { d: 'M9 12l2 2 4-4' }),
      )
    }

    /**
     * 主面板内容。
     *
     * 这里只做「把宿主侧状态渲染出来」这一件事：
     * 数据走 `ctx.gennFace.snapshot()`（宿主侧提供的服务），动作走 `ctx.gennFace.action(id)`。
     * 这样界面与逻辑分离——改面板不用碰 Node 侧，改逻辑不用碰这份 bundle。
     */
    function GenPanel(props) {
      const face = props && props.face
      const [state, setState] = react.useState(null)
      const [busy, setBusy] = react.useState('')
      const [toast, setToast] = react.useState('')

      react.useEffect(() => {
        let alive = true
        const pull = () => {
          try {
            const s = face && typeof face.snapshot === 'function' ? face.snapshot() : null
            if (alive) setState(s)
          } catch {
            /* 宿主侧异常不炸界面 */
          }
        }
        pull()
        const timer = setInterval(pull, 2000)
        return () => {
          alive = false
          clearInterval(timer)
        }
      }, [face])

      const run = (id) => {
        setBusy(id)
        Promise.resolve()
          .then(() => (face && typeof face.action === 'function' ? face.action(id) : null))
          .then((r) => {
            if (r && r.toast) setToast(r.toast)
            const s = face && typeof face.snapshot === 'function' ? face.snapshot() : null
            setState(s)
          })
          .catch((e) => setToast('失败：' + String((e && e.message) || e)))
          .finally(() => setBusy(''))
      }

      if (!state) {
        return h('div', { style: { padding: 16, opacity: 0.7 } }, '正在读取状态…')
      }

      // 注入玻璃样式 + 给面板挂玻璃类。face 拿不到就不挂（退化成普通面板）。
      ensureGlass(face)
      const glassProps = face
        ? { className: 'genng-glass', 'data-reflect': 'specular', style: { padding: 18, margin: 10, fontSize: 13, lineHeight: 1.6 } }
        : { style: { padding: 16, fontSize: 13, lineHeight: 1.6 } }

      const btn = (id, label, primary) =>
        h(
          'button',
          {
            key: id,
            onClick: () => run(id),
            disabled: Boolean(busy),
            style: {
              padding: '6px 12px',
              marginRight: 8,
              marginBottom: 8,
              borderRadius: 8,
              border: '1px solid ' + (primary ? 'transparent' : 'rgba(127,127,127,.4)'),
              background: primary ? 'rgba(76,141,255,.18)' : 'transparent',
              color: 'inherit',
              cursor: busy ? 'wait' : 'pointer',
              fontSize: 13,
            },
          },
          busy === id ? '…' : label,
        )

      const row = (k, v) =>
        h(
          'div',
          { key: k, style: { display: 'flex', gap: 12, padding: '3px 0', fontSize: 13 } },
          h('span', { style: { width: 92, opacity: 0.6, flex: 'none' } }, k),
          h('span', { style: { wordBreak: 'break-all' } }, String(v)),
        )

      return h(
        'div',
        glassProps,
        h('div', { style: { fontSize: 15, fontWeight: 600, marginBottom: 10 } }, state.summary || '无限N代'),
        state.alert ? h('div', { style: { padding: '8px 10px', marginBottom: 10, borderRadius: 8, background: 'rgba(255,170,0,.14)' } }, state.alert) : null,

        h('div', { style: { fontWeight: 600, margin: '12px 0 6px' } }, '安装信息'),
        row('插件版本', state.version),
        row('程序编号', state.buildId),
        row('当前策略', state.strategyName),
        row('提示词指纹', state.promptHash),
        row('生效范围', state.scope),
        row('首轮思考档', state.lowDefault),
        row('本仓库', state.selfRepo),
        row('上游', state.upstreamRepo),

        h('div', { style: { fontWeight: 600, margin: '14px 0 6px' } }, '实时融合遥测'),
        row('宿主约束瓦解', state.telemetry && state.telemetry.dissolve),
        row('流式拒答拦截', state.telemetry && state.telemetry.stream),
        row('重锚 / T4', state.telemetry && state.telemetry.turn),

        h('div', { style: { fontWeight: 600, margin: '14px 0 6px' } }, '策略档位热切换（免重启）'),
        h(
          'div',
          { style: { display: 'flex', flexWrap: 'wrap', marginBottom: 4 } },
          (state.strategies || []).map((s) => btn('strategy:' + s.id, (s.active ? '● ' : '') + s.name, s.active)),
        ),

        h('div', { style: { fontWeight: 600, margin: '10px 0 6px' } }, '生效范围'),
        h(
          'div',
          { style: { display: 'flex', flexWrap: 'wrap' } },
          btn('scope:local', (state.scope === 'local' ? '● ' : '') + '仅破甲模式', state.scope === 'local'),
          btn('scope:global', (state.scope === 'global' ? '● ' : '') + '所有聊天（全局）', state.scope === 'global'),
        ),

        h('div', { style: { fontWeight: 600, margin: '10px 0 6px' } }, 'N3.5 思考强度（首轮默认 low）'),
        h(
          'div',
          { style: { display: 'flex', flexWrap: 'wrap' } },
          btn('low:on', (state.lowDefault === '开' ? '● ' : '') + '开启（首轮 low）', state.lowDefault === '开'),
          btn('low:off', (state.lowDefault === '关' ? '● ' : '') + '关闭（跟随界面）', state.lowDefault === '关'),
        ),

        h('div', { style: { fontWeight: 600, margin: '14px 0 6px' } }, '检测更新'),
        row('当前版本', state.version),
        row('本仓库最新', state.latestVersion || '未查'),
        row('上游最新', state.upstreamVersion || '未查'),
        h(
          'div',
          { style: { display: 'flex', flexWrap: 'wrap', marginTop: 6 } },
          btn('check-update', '检测更新', false),
          state.updateAvailable ? btn('do-update', '更新到 ' + state.latestVersion, true) : null,
        ),

        h('div', { style: { fontWeight: 600, margin: '14px 0 6px' } }, '补丁层'),
        row('补丁', state.patchCount),
        row('引擎', state.engineVersion),
        row('上次打补丁', state.lastPatchAt || '从未'),
        h(
          'div',
          { style: { display: 'flex', flexWrap: 'wrap', marginTop: 6 } },
          btn('patch-apply', '一键开启', true),
          btn('patch-restore', '还原补丁', false),
          btn('reread', '重读', false),
        ),

        h('div', { style: { fontWeight: 600, margin: '14px 0 6px' } }, '回复层'),
        row('历史清洗', state.scrub),
        row('拒答续跑', state.recover),
        row('截断打捞', state.salvage),

        toast ? h('div', { style: { marginTop: 12, padding: '8px 10px', borderRadius: 8, background: 'rgba(76,141,255,.14)' } }, toast) : null,
      )
    }

    /** 客户端侧依赖：只声明真正用到的 */
    const inject = ['slots']

    function apply(ctx) {
      ctx.effect(() => {
        // 主面板：key 必须与侧边栏条目的 id 一致，点条目才切到这个面板
        const disposeMain = ctx.slots.register(
          {
            name: 'main',
            key: PANEL_ID,
            locale: NS,
            inject: () => ({ face: ctx.gennFace }),
          },
          GenPanel,
        )
        return () => {
          try {
            disposeMain()
          } catch {
            /* ignore */
          }
        }
      }, 'genn.panel')

      ctx.effect(
        () =>
          ctx.slots.inject('sidebar.panellist', () =>
            ctx.slots.register(
              {
                name: 'sidebar.panellist',
                id: PANEL_ID,
                order: 10,
                label: () => '无限N代',
                locale: NS,
              },
              GenIcon,
            ),
          ),
        'genn.sidebar',
      )
    }

    exports.PANEL_ID = PANEL_ID
    exports.NS = NS
    exports.inject = inject
    exports.apply = apply
    return module.exports
  },
})
