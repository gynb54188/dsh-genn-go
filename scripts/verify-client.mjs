/**
 * verify-client.mjs — 模拟引擎的客户端插件发现与加载，验证菜单能出来。
 *
 * 引擎（dsh-client-modules）的判定链：
 *   1. 宿主 Loader 的 entries 里有这个包（profile 的 cordis.patch.yml 写了 insert）
 *   2. 该包的 package.json 有 `dsh.client` 字段（platform 必须是字符串）
 *   3. exports['./client'] 指向预构建 bundle
 *   4. bundle 里调 window.__ModuleLoader__.load({ id, factory })
 *   5. factory 返回的模块导出 inject / apply，apply 里往 slots 注册
 *
 * 这个脚本逐条验，缺哪条直接说。
 *
 * 用法：
 *   node scripts/verify-client.mjs [插件目录]
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = process.argv[2] || path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const out = []
const ok = (m) => out.push('  ✅ ' + m)
const bad = (m) => out.push('  ❌ ' + m)
let failed = 0
const fail = (m) => {
  bad(m)
  failed += 1
}

out.push('插件目录：' + REPO)

// 1) package.json 有 dsh.client
const pkgPath = path.join(REPO, 'package.json')
let pkg = null
try {
  pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
  ok('package.json 可解析')
} catch (e) {
  fail('package.json 读不了：' + e.message)
}

if (pkg) {
  const decl = pkg.dsh && pkg.dsh.client
  if (!decl) fail('缺 dsh.client —— 引擎不会把它当客户端插件（菜单不会出现）')
  else {
    if (typeof decl.platform !== 'string') fail('dsh.client.platform 必须是字符串')
    else ok('dsh.client.platform = ' + decl.platform)
    if (decl.inject !== undefined) {
      if (!Array.isArray(decl.inject) || decl.inject.some((x) => typeof x !== 'string')) fail('dsh.client.inject 必须是字符串数组')
      else ok('dsh.client.inject = ' + decl.inject.length + ' 项')
    }
  }

  // 2) exports['./client']
  const exp = pkg.exports && pkg.exports['./client']
  const expPath = typeof exp === 'string' ? exp : exp && (exp.default || exp.import)
  if (!expPath) fail("缺 exports['./client'] —— 引擎找不到 bundle")
  else {
    const full = path.join(REPO, expPath)
    if (!fs.existsSync(full)) fail("exports['./client'] 指向的文件不存在：" + expPath)
    else ok("exports['./client'] → " + expPath + '（' + fs.statSync(full).size + ' 字节）')
  }
}

// 3) bundle 形态：window.__ModuleLoader__.load({ id, factory })
const bundlePath = path.join(REPO, 'lib', 'client.js')
if (!fs.existsSync(bundlePath)) {
  fail('lib/client.js 不存在')
} else {
  const src = fs.readFileSync(bundlePath, 'utf8')
  if (!/__ModuleLoader__\s*\.\s*load\s*\(/.test(src)) fail('bundle 里没有 window.__ModuleLoader__.load(...) 调用')
  else ok('bundle 走 __ModuleLoader__.load 形态')

  // 4) 真跑一遍：给假 window + 假 require，看导出
  const loaded = []
  const g = globalThis
  const prevWindow = g.window
  g.window = { __ModuleLoader__: { load: (o) => loaded.push(o) } }
  try {
    // 用 new Function 而不是 import：这是浏览器 bundle，不是 ESM
    // eslint-disable-next-line no-new-func
    new Function(src)()
  } catch (e) {
    fail('bundle 执行报错：' + String(e.message).slice(0, 120))
  } finally {
    g.window = prevWindow
  }

  if (loaded.length !== 1) fail('__ModuleLoader__.load 调用 ' + loaded.length + ' 次（应为 1）')
  else {
    const entry = loaded[0]
    if (!entry.id) fail('load 缺 id')
    else ok('load id = ' + entry.id)
    if (typeof entry.factory !== 'function') fail('load 缺 factory 函数')
    else {
      // 假 require：React 用最小桩，其余返回空对象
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
      let mod = null
      try {
        mod = entry.factory(fakeRequire)
      } catch (e) {
        fail('factory 执行报错：' + String(e.message).slice(0, 160))
      }
      if (mod) {
        if (!Array.isArray(mod.inject)) fail('导出缺 inject 数组')
        else ok('导出 inject = ' + JSON.stringify(mod.inject))
        if (typeof mod.apply !== 'function') fail('导出缺 apply 函数')
        else ok('导出 apply = function')

        // 5) apply 里真的往 slots 注册了吗
        if (typeof mod.apply === 'function') {
          const registered = []
          const fakeCtx = {
            effect: (fn) => {
              try {
                const d = fn()
                return typeof d === 'function' ? d : () => {}
              } catch {
                return () => {}
              }
            },
            slots: {
              register: (a, b) => {
                registered.push({ spec: a, comp: b })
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
          try {
            mod.apply(fakeCtx)
          } catch (e) {
            fail('apply 执行报错：' + String(e.message).slice(0, 160))
          }
          const names = registered.map((r) => (r.spec && (r.spec.name || r.spec.key)) || '?')
          if (!registered.length) fail('apply 里没有调用 ctx.slots.register —— 界面上不会有任何东西')
          else ok('slots.register 调用 ' + registered.length + ' 次：' + names.join(', '))

          const hasSidebar = registered.some((r) => r.spec && r.spec.name === 'sidebar.panellist')
          if (!hasSidebar) fail('没往 sidebar.panellist 注册 —— 侧边栏不会出现条目')
          else ok('侧边栏条目已注册（sidebar.panellist）')

          const hasMain = registered.some((r) => r.spec && r.spec.name === 'main')
          if (!hasMain) fail('没注册主面板（name: main）—— 点条目会没有内容')
          else ok('主面板已注册（name: main）')
        }
      }
    }
  }
}

// 6) 宿主侧 face 服务：客户端靠 ctx.gennFace 取数
const facePath = path.join(REPO, 'lib', 'face.js')
if (!fs.existsSync(facePath)) fail('lib/face.js 不存在（客户端面板没数据源）')
else {
  try {
    const m = await import('file:///' + facePath.replace(/\\/g, '/'))
    const s = m.snapshot(process.env.DSH_HOME || '')
    JSON.stringify(s)
    ok('gennFace.snapshot() 返回可序列化对象（' + JSON.stringify(s).length + ' 字节）')
    if (typeof m.action !== 'function') fail('gennFace.action 不是函数')
    else ok('gennFace.action 可用')
  } catch (e) {
    fail('face.js 加载/调用失败：' + String(e.message).slice(0, 160))
  }
}

process.stdout.write(out.join('\n') + '\n')
process.stdout.write(failed ? '\n❌ ' + failed + ' 项不通过\n' : '\n✅ 全部通过：菜单应该能出来\n')
process.exitCode = failed ? 1 : 0
