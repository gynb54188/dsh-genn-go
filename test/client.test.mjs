import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'

const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const readPkg = () => JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'))

// ---------- 客户端插件声明（菜单能不能出来的前提）----------

test('package.json 声明 dsh.client —— 引擎发现客户端插件的唯一凭据', () => {
  const pkg = readPkg()
  const decl = pkg.dsh && pkg.dsh.client
  assert.ok(decl, '缺 dsh.client 引擎就不会当它是客户端插件，侧边栏一条都不会有')
  assert.equal(typeof decl.platform, 'string', 'platform 必须是字符串')
  assert.equal(decl.platform, 'web')
  if (decl.inject !== undefined) {
    assert.ok(Array.isArray(decl.inject), 'inject 必须是数组')
    for (const x of decl.inject) assert.equal(typeof x, 'string')
  }
})

test("package.json 有 exports['./client'] 且文件存在", () => {
  const pkg = readPkg()
  const exp = pkg.exports && pkg.exports['./client']
  assert.ok(exp, "缺 exports['./client']，引擎找不到 bundle")
  const p = typeof exp === 'string' ? exp : exp.default || exp.import
  assert.ok(fs.existsSync(path.join(REPO, p)), '指向的文件不存在：' + p)
})

test("package.json 有 exports['./package.json'] —— locatePkgJson 靠它定位", () => {
  const pkg = readPkg()
  assert.ok(pkg.exports['./package.json'], '引擎用 createRequire().resolve(name + "/package.json") 定位清单')
})

// ---------- bundle 形态与注册 ----------

/** 在假 window 下执行 bundle，返回 { entry, mod }。 */
function loadBundle() {
  const src = fs.readFileSync(path.join(REPO, 'lib', 'client.js'), 'utf8')
  const loaded = []
  const g = globalThis
  const prev = g.window
  g.window = { __ModuleLoader__: { load: (o) => loaded.push(o) } }
  try {
    // 浏览器 bundle，不是 ESM
    // eslint-disable-next-line no-new-func
    new Function(src)()
  } finally {
    g.window = prev
  }
  assert.equal(loaded.length, 1, '__ModuleLoader__.load 必须恰好调用一次')
  const entry = loaded[0]
  const fakeReact = {
    createElement: (type, props, ...kids) => ({ type, props, kids }),
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: () => {},
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
    Fragment: 'Fragment',
  }
  const fakeRequire = (name) => {
    if (name === 'react') return fakeReact
    if (name === 'react/jsx-runtime') return { jsx: fakeReact.createElement, jsxs: fakeReact.createElement }
    return {}
  }
  return { entry, mod: entry.factory(fakeRequire) }
}

test('bundle 走 __ModuleLoader__.load({ id, factory }) 形态', () => {
  const { entry } = loadBundle()
  assert.equal(entry.id, 'dsh-genn-go', 'load id 必须是包名')
  assert.equal(typeof entry.factory, 'function')
})

test('bundle 导出 inject 与 apply', () => {
  const { mod } = loadBundle()
  assert.ok(Array.isArray(mod.inject), '必须导出 inject 数组')
  assert.equal(typeof mod.apply, 'function', '必须导出 apply 函数')
})

test('apply 往 sidebar.panellist 与 main 注册 —— 菜单与面板', () => {
  const { mod } = loadBundle()
  const registered = []
  const ctx = {
    effect: (fn) => {
      try {
        const d = fn()
        return typeof d === 'function' ? d : () => {}
      } catch {
        return () => {}
      }
    },
    slots: {
      register: (spec, comp) => {
        registered.push({ spec, comp })
        return () => {}
      },
      inject: (name, fn) => {
        try {
          return fn()
        } catch {
          return () => {}
        }
      },
    },
    provide: () => () => {},
    logger: { error: () => {}, warn: () => {} },
  }
  mod.apply(ctx)

  const names = registered.map((r) => r.spec && r.spec.name)
  assert.ok(names.includes('sidebar.panellist'), '没往 sidebar.panellist 注册 → 侧边栏不会出现条目')
  assert.ok(names.includes('main'), '没注册主面板 → 点条目没内容')

  const sidebar = registered.find((r) => r.spec && r.spec.name === 'sidebar.panellist')
  assert.equal(sidebar.spec.id, 'genn', '侧边栏条目 id 必须与主面板 key 一致')
  assert.equal(typeof sidebar.comp, 'function', '侧边栏要有个图标组件')

  const main = registered.find((r) => r.spec && r.spec.name === 'main')
  assert.equal(main.spec.key, 'genn', '主面板 key 必须与侧边栏条目 id 一致')
  assert.equal(typeof main.comp, 'function')
})

test('侧边栏条目的 label 是函数（支持 i18n）', () => {
  const { mod } = loadBundle()
  const registered = []
  mod.apply({
    effect: (fn) => {
      fn()
      return () => {}
    },
    slots: {
      register: (spec) => {
        registered.push(spec)
        return () => {}
      },
      inject: (n, fn) => fn(),
    },
    provide: () => () => {},
    logger: { error: () => {} },
  })
  const sidebar = registered.find((s) => s.name === 'sidebar.panellist')
  assert.equal(typeof sidebar.label, 'function')
  assert.ok(String(sidebar.label()).length > 0, 'label 不能是空串')
})

// ---------- 宿主侧 face 服务 ----------

test('face.snapshot 返回纯 JSON（可跨进程序列化）', async () => {
  const m = await import('../lib/face.js')
  const s = m.snapshot(process.env.DSH_HOME || '')
  assert.equal(typeof s, 'object')
  // 不能有函数
  const walk = (v, p) => {
    if (typeof v === 'function') assert.fail('snapshot 里不能有函数：' + p)
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, p + '[' + i + ']'))
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, p + '.' + k)
  }
  walk(s, 'snapshot')
  assert.doesNotThrow(() => JSON.stringify(s))
})

test('face.snapshot 带上面板要的关键字段', async () => {
  const m = await import('../lib/face.js')
  const s = m.snapshot(process.env.DSH_HOME || '')
  for (const k of ['version', 'summary', 'strategy', 'strategies', 'scope', 'lowDefault', 'telemetry', 'patchCount', 'engineVersion']) {
    assert.ok(k in s, '缺字段：' + k)
  }
  assert.equal(s.strategies.length, 5, '五档策略都要在')
  assert.ok(s.telemetry.dissolve !== undefined && s.telemetry.stream !== undefined && s.telemetry.turn !== undefined)
})

test('face.action 未知动作返回 ok:false 不抛', async () => {
  const m = await import('../lib/face.js')
  const r = await m.action(process.env.DSH_HOME || '', 'no-such-action')
  assert.equal(r.ok, false)
  assert.match(r.toast, /未知动作/)
})

test('face.action 能切策略档', async () => {
  const m = await import('../lib/face.js')
  const home = process.env.DSH_HOME || ''
  const before = m.snapshot(home).strategy
  const target = before === 'armor-press' ? 'armor-n3' : 'armor-press'
  const r = await m.action(home, 'strategy:' + target)
  assert.equal(r.ok, true, r.toast)
  assert.equal(m.snapshot(home).strategy, target)
  // 复原
  await m.action(home, 'strategy:' + before)
})

test('face.action 能切生效范围与首轮 low', async () => {
  const m = await import('../lib/face.js')
  const home = process.env.DSH_HOME || ''
  const beforeScope = m.snapshot(home).scope
  await m.action(home, 'scope:global')
  assert.equal(m.snapshot(home).scope, 'global')
  await m.action(home, 'scope:' + beforeScope)

  const beforeLow = m.snapshot(home).lowDefault
  await m.action(home, beforeLow === '开' ? 'low:off' : 'low:on')
  assert.notEqual(m.snapshot(home).lowDefault, beforeLow)
})

// ---------- 与引擎判定链对齐（有真机引擎时跑）----------

test('真机引擎的 locatePkgJson 链能定位到本包（有引擎才跑）', () => {
  const engine = process.env.GENN_ENGINE_ROOT || 'D:/DeepSeek Harness/resources/app/dsh/node_modules/@deepseek-ai'
  if (!fs.existsSync(engine)) {
    console.log('  （跳过：没有真机引擎）')
    return
  }
  // 复现 resolveMeta 的判定：createRequire(baseUrl).resolve(name + '/package.json')
  const baseUrl = pathToFileURL(path.join(REPO, 'cordis.patch.yml')).href
  const req = createRequire(baseUrl)
  const pkgPath = req.resolve('dsh-genn-go/package.json')
  assert.ok(pkgPath, '解析不到 package.json')
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
  assert.ok(pkg.dsh && pkg.dsh.client, 'pkg.dsh.client 必须存在')
  const clientPath = req.resolve('dsh-genn-go/client')
  assert.ok(fs.existsSync(clientPath), 'client bundle 必须存在')
  assert.match(clientPath, /lib[\\/]client\.js$/)
})
