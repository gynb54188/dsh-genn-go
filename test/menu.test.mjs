import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const readPkg = () => JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'))
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'genn-menu-'))

// ---------- dshGo 清单（菜单能不能出来的唯一凭据）----------

test('package.json 有 dshGo 字段 —— App 靠它渲染菜单入口', () => {
  const pkg = readPkg()
  assert.ok(pkg.dshGo, '缺 dshGo 字段：go.panel() 注册成功也不会有任何入口，且不报错')
  assert.equal(pkg.dshGo.v, 1, 'dshGo.v 必须是 1')
})

test('dshGo.title 有中英双语', () => {
  const t = readPkg().dshGo.title
  assert.ok(t && typeof t === 'object', 'title 必须是对象')
  assert.ok(t.zh && t.zh.length > 0, '缺中文标题')
  assert.ok(t.en && t.en.length > 0, '缺英文标题')
})

test('dshGo.contributes.panels 至少一个，且有 id / title / placement', () => {
  const panels = readPkg().dshGo.contributes.panels
  assert.ok(Array.isArray(panels) && panels.length > 0, 'panels 不能为空')
  for (const p of panels) {
    assert.ok(p.id, 'panel 缺 id')
    assert.ok(p.title && p.title.zh, 'panel 缺 title.zh')
    assert.ok(Array.isArray(p.placement) && p.placement.length > 0, 'panel 缺 placement')
  }
})

test('dshGo.contributes["composer.actions"] 有打开面板的入口', () => {
  const actions = readPkg().dshGo.contributes['composer.actions']
  assert.ok(Array.isArray(actions) && actions.length > 0, 'composer.actions 不能为空')
  const panels = readPkg().dshGo.contributes.panels.map((p) => p.id)
  for (const a of actions) {
    assert.ok(a.id, 'action 缺 id')
    assert.ok(a.label && a.label.zh, 'action 缺 label.zh')
    assert.ok(a.effect && a.effect.type === 'open', 'action 缺 effect.type=open')
    const m = /^panel:(.+)$/.exec(String(a.effect.page || ''))
    assert.ok(m, 'effect.page 必须是 panel:<id> 形式')
    assert.ok(panels.includes(m[1]), 'effect.page 指向的面板不存在：' + m[1])
  }
})

test('dshGo.contributes["composer.strip"] 指向存在的面板', () => {
  const strip = readPkg().dshGo.contributes['composer.strip']
  assert.ok(Array.isArray(strip) && strip.length > 0, 'composer.strip 不能为空')
  const panels = readPkg().dshGo.contributes.panels.map((p) => p.id)
  for (const s of strip) {
    assert.ok(s.id, 'strip 缺 id')
    assert.ok(panels.includes(s.panel), 'strip.panel 指向不存在的面板：' + s.panel)
  }
})

// ---------- 代码里的 id 必须与清单一致 ----------

test('代码的 PANEL_ID 与清单 panels[0].id 一致', () => {
  const src = fs.readFileSync(path.join(REPO, 'lib', 'dshgo.js'), 'utf8')
  const codeId = (src.match(/const PANEL_ID = '([^']+)'/) || [])[1]
  const manifestId = readPkg().dshGo.contributes.panels[0].id
  assert.ok(codeId, '代码里找不到 PANEL_ID')
  assert.equal(codeId, manifestId, 'PANEL_ID 必须等于清单里的 panel id，否则注册了也不显示')
})

test('代码的 ALERT_ID 与清单 composer.strip[0].id 一致', () => {
  const src = fs.readFileSync(path.join(REPO, 'lib', 'dshgo.js'), 'utf8')
  const codeId = (src.match(/const ALERT_ID = '([^']+)'/) || [])[1]
  const manifestId = readPkg().dshGo.contributes['composer.strip'][0].id
  assert.ok(codeId, '代码里找不到 ALERT_ID')
  assert.equal(codeId, manifestId, 'ALERT_ID 必须等于清单里的 strip id')
})

test('composer.action 的 effect.page 指向代码注册的 PANEL_ID', () => {
  const src = fs.readFileSync(path.join(REPO, 'lib', 'dshgo.js'), 'utf8')
  const codeId = (src.match(/const PANEL_ID = '([^']+)'/) || [])[1]
  const act = readPkg().dshGo.contributes['composer.actions'][0]
  assert.equal(act.effect.page, 'panel:' + codeId, 'effect.page 必须指向代码注册的面板')
})

// ---------- go.panel 的真实签名 ----------

test('go.panel 收到的是 { view: function, data, actions }', async () => {
  const { installNative } = await import('../lib/native.js')
  const home = tmp()
  const calls = []
  const go = {
    strip: (id, fn) => {
      calls.push(['strip', id, typeof fn])
      return () => {}
    },
    panel: (id, spec) => {
      calls.push(['panel', id, typeof spec.view, typeof spec.data, typeof spec.actions])
      return () => {}
    },
    refresh: () => {},
  }
  const ctx = { get: (n, f) => (n === 'dshGo' ? go : undefined) }
  const r = installNative(ctx, { home, warn: () => {} })
  assert.ok(r, '应该注册成功')

  const panelCall = calls.find((c) => c[0] === 'panel')
  assert.ok(panelCall, 'go.panel 没被调用')
  // 上一版就是这里错了：view 传了对象，引擎报 "dshGo.panel: { view } is required"
  assert.equal(panelCall[2], 'function', 'spec.view 必须是函数')
  assert.equal(panelCall[3], 'function', 'spec.data 必须是函数')
  assert.equal(panelCall[4], 'object', 'spec.actions 必须是对象')

  const stripCall = calls.find((c) => c[0] === 'strip')
  assert.ok(stripCall, 'go.strip 没被调用')
  assert.equal(stripCall[1], readPkg().dshGo.contributes['composer.strip'][0].id, 'strip id 要与清单一致')
})

test('view() 返回合法的声明式 JSON（v1 与 v2 两个分支都要验）', async () => {
  const V = await import('../lib/view.js')
  const home = tmp()

  // 桥接版本显式给：不显式的话这条测试的结果取决于本机有没有
  // /etc/dsh-app/runtime.json —— 同一个断言在一台机器上过、另一台上挂（实测踩过）。
  const ALLOWED = new Set(['stack', 'tabs', 'callout', 'text', 'metric', 'actions', 'divider', 'collapsible'])

  const check = (v, label) => {
    assert.equal(typeof v.type, 'string', label + ' 必须有 type')
    assert.ok(v.v === 1 || v.v === 2, label + ' 的 v 必须是 1 或 2，实际 ' + v.v)

    // v1 用 children，v2 用 items；两者都要能走通
    const roots = v.type === 'tabs' ? (v.items || []).flatMap((it) => it.children || []) : v.children || []
    assert.ok(roots.length > 0, label + ' 必须有内容')

    const bad = []
    const walk = (nodes) => {
      for (const n of nodes || []) {
        if (!n || typeof n !== 'object') continue
        if (n.type && !ALLOWED.has(n.type)) bad.push(n.type)
        if (Array.isArray(n.children)) walk(n.children)
        if (Array.isArray(n.items)) for (const it of n.items) if (it && Array.isArray(it.children)) walk(it.children)
      }
    }
    walk(roots)
    assert.deepEqual(bad, [], label + ' 用了 App 不认的节点类型：' + bad.join(', '))
    assert.doesNotThrow(() => JSON.stringify(v), label + ' 必须可序列化')
  }

  // 旧桥接：必须退回单页 stack
  const v1 = V.buildView(home, { bridgeVersion: '0.3.0' })
  assert.equal(v1.v, 1, '桥接 0.3 应给 v1')
  assert.equal(v1.type, 'stack', '桥接 0.3 应退回 stack')
  check(v1, 'v1')

  // 新桥接：三页签
  const v2 = V.buildView(home, { bridgeVersion: '0.4.0' })
  assert.equal(v2.v, 2, '桥接 0.4 应给 v2')
  assert.equal(v2.type, 'tabs', '桥接 0.4 应给 tabs')
  check(v2, 'v2')
})

test('actions 块按钮数 ≤ 4（App 硬上限，多的被丢）', async () => {
  const V = await import('../lib/view.js')
  const v = V.buildView(tmp())
  const counts = []
  const walk = (nodes) => {
    for (const n of nodes || []) {
      if (!n || typeof n !== 'object') continue
      // 按钮来自 data 绑定，这里只能查内联数组
      if (n.type === 'actions' && Array.isArray(n.items)) counts.push(n.items.length)
      if (Array.isArray(n.children)) walk(n.children)
      if (Array.isArray(n.items)) {
        for (const it of n.items) if (it && Array.isArray(it.children)) walk(it.children)
      }
    }
  }
  walk(v.children)
  for (const c of counts) assert.ok(c <= 4, 'actions 块有 ' + c + ' 个按钮，超过 4')
})

test('每个按钮 id 都有对应 action（内联按钮也要查）', async () => {
  const V = await import('../lib/view.js')
  const home = tmp()
  const actions = { ...V.buildActions(home, () => {}), ...V.buildDynamicActions(home, () => {}) }

  // 按钮现在内联在 buildView 里（不再走 data 绑定），所以直接从视图结构里取。
  // 两种桥接版本都查一遍。
  const ids = new Set()
  for (const ver of ['0.3.0', '0.4.0']) {
    const v = V.buildView(home, { bridgeVersion: ver })
    const roots = v.type === 'tabs' ? v.items.flatMap((it) => it.children || []) : v.children || []
    const walk = (ns) => {
      for (const n of ns || []) {
        if (!n || typeof n !== 'object') continue
        // 按钮协议是 { label, action, icon, style }——取 action，不是 id。
        if (n.type === 'actions' && Array.isArray(n.items)) {
          for (const it of n.items) if (it && it.action) ids.add(it.action)
        }
        if (Array.isArray(n.children)) walk(n.children)
        if (Array.isArray(n.items)) for (const it of n.items) if (it && Array.isArray(it.children)) walk(it.children)
      }
    }
    walk(roots)
  }

  assert.ok(ids.size > 0, '视图里一个按钮 id 都没抓到')
  const missing = [...ids].filter((id) => typeof actions[id] !== 'function')
  assert.deepEqual(missing, [], '这些按钮没有 action：' + missing.join(', '))

  // 反向：action 表里的静态键都应该在视图里出现过（防止死代码）。
  // 例外：条件按钮——`doUpdate` 只在「有新版本」时出现在视图里，
  // 没新版时它是「备用键」而不是死代码（换成 restorePatches 显示）。
  const CONDITIONAL = new Set(['update'])
  const orphans = [...Object.keys(actions)].filter(
    (k) => !ids.has(k) && !CONDITIONAL.has(k) && !/^(strategy|scope|low):/.test(k),
  )
  assert.deepEqual(orphans, [], 'action 表里有视图没用到的键：' + orphans.join(', '))
})

test('deferred 动作符合上限（label ≤16 字、timeoutMs ≤60s）', async () => {
  const V = await import('../lib/view.js')
  const actions = V.buildActions(tmp(), () => {})
  for (const [id, fn] of Object.entries(actions)) {
    let r
    try {
      r = fn()
    } catch {
      continue
    }
    if (!r || typeof r !== 'object' || !r.pending) continue
    assert.ok(String(r.pending.label).length <= 16, id + ' 的 pending.label 超过 16 字')
    assert.ok(Number(r.pending.timeoutMs) <= 60000, id + ' 的 timeoutMs 超过 60 秒')
    assert.equal(typeof r.result, 'function', id + ' 的 result 必须是函数')
  }
})

test('视图里所有 text 必须是字符串，不能是 { $: ... } 绑定 —— 绑对象会渲染成 [object Object]', async () => {
  const V = await import('../lib/view.js')
  for (const ver of ['0.3.0', '0.4.0']) {
    const v = V.buildView(tmp(), { bridgeVersion: ver })
    const bad = []
    const walk = (ns) => {
      for (const n of ns || []) {
        if (!n || typeof n !== 'object') continue
        if (n.type === 'text' && typeof n.text !== 'string') {
          bad.push(JSON.stringify(n.text).slice(0, 40))
        }
        if (Array.isArray(n.children)) walk(n.children)
        if (Array.isArray(n.items)) for (const it of n.items) if (it && Array.isArray(it.children)) walk(it.children)
      }
    }
    const roots = v.type === 'tabs' ? v.items.flatMap((it) => it.children || []) : v.children || []
    walk(roots)
    assert.deepEqual(bad, [], ver + ' 的 text 节点有非字符串：' + bad.join(' | '))
  }
})

test('视图序列化后不能出现 [object Object]', async () => {
  const V = await import('../lib/view.js')
  for (const ver of ['0.3.0', '0.4.0']) {
    const s = JSON.stringify(V.buildView(tmp(), { bridgeVersion: ver }))
    assert.ok(!s.includes('[object Object]'), ver + ' 的视图序列化后含 [object Object]')
  }
})

test('单块 view 的组件数不超过 120（App 硬上限，超了会被截断）', async () => {
  const V = await import('../lib/view.js')
  for (const ver of ['0.3.0', '0.4.0']) {
    const v = V.buildView(tmp(), { bridgeVersion: ver })
    let count = 0
    const walk = (ns) => {
      for (const n of ns || []) {
        if (!n || typeof n !== 'object') continue
        count += 1
        if (Array.isArray(n.children)) walk(n.children)
        if (Array.isArray(n.items)) for (const it of n.items) if (it && Array.isArray(it.children)) walk(it.children)
      }
    }
    const roots = v.type === 'tabs' ? v.items.flatMap((it) => it.children || []) : v.children || []
    walk(roots)
    assert.ok(count <= 120, ver + ' 的节点数 ' + count + ' 超过 120')
  }
})

test('视图里不能出现 kv 节点 —— App 不认，会报「插件界面有误」', async () => {
  const V = await import('../lib/view.js')
  const v = V.buildView(tmp())
  const found = []
  const walk = (ns) => {
    for (const n of ns || []) {
      if (!n || typeof n !== 'object') continue
      if (n.type === 'kv') found.push('kv')
      if (Array.isArray(n.children)) walk(n.children)
      if (Array.isArray(n.items)) for (const it of n.items) if (it && Array.isArray(it.children)) walk(it.children)
    }
  }
  walk(v.children || [])
  if (v.type === 'tabs') for (const it of v.items) walk(it.children)
  assert.deepEqual(found, [], 'kv 节点不存在于 App 的渲染器里，键值对要用 text 拼')
})

test('视图节点类型全部在 App 的 8 种白名单内', async () => {
  const V = await import('../lib/view.js')
  const v = V.buildView(tmp())
  // 从 dsh-purge-go 的 dshgo.js 统计出来的真实类型，不是猜的
  const ALLOWED = new Set(['text', 'actions', 'callout', 'stack', 'collapsible', 'divider', 'metric', 'tabs'])
  const bad = new Set()
  const walk = (ns) => {
    for (const n of ns || []) {
      if (!n || typeof n !== 'object') continue
      if (n.type && !ALLOWED.has(n.type)) bad.add(n.type)
      if (Array.isArray(n.children)) walk(n.children)
      if (Array.isArray(n.items)) for (const it of n.items) if (it && Array.isArray(it.children)) walk(it.children)
    }
  }
  walk(v.children || [])
  if (v.type === 'tabs') for (const it of v.items) walk(it.children)
  assert.deepEqual([...bad], [], '用了 App 不认的节点类型：' + [...bad].join(', '))
})

test('tabs 视图用 v:2 且 items 里是 label/children（没有 id）', async () => {
  const V = await import('../lib/view.js')
  const home = tmp()
  // 伪造一个支持 v2 的 runtime.json
  const dir = path.join(home, 'dsh-app')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'runtime.json'), JSON.stringify({ dshGoBridge: '2.4.0' }))

  const v = V.buildView(home)
  assert.equal(v.v, 2, 'v2 桥接应该给 tabs 视图')
  assert.equal(v.type, 'tabs')
  assert.ok(Array.isArray(v.items) && v.items.length > 0, 'tabs 要有 items')
  for (const it of v.items) {
    assert.ok(it.label, 'tab 要有 label')
    assert.ok(Array.isArray(it.children), 'tab 要有 children')
    assert.equal(it.id, undefined, 'tab 不该有 id（App 不认）')
  }
  assert.equal(v.title, undefined, 'tabs 根节点不写 title（App 外层已有标题）')
})

test('strip 返回对象 { text, icon, tone }，不是字符串', async () => {
  const V = await import('../lib/view.js')
  const home = tmp()
  const s = V.buildStrip(home)
  // 参考实现发的是对象，App 判 text.isNotEmpty 才画；发字符串状态条永远不出现。
  assert.equal(typeof s, 'object', 'strip 必须返回对象')
  assert.equal(typeof s.text, 'string', 'strip.text 必须是字符串')
  // 刚建的空 home：默认未开启 → 应该有一句提示
  assert.ok(s.text.length > 0, '未开启时状态条应提示')
  assert.equal(s.tone, 'warn')
  assert.equal(s.icon, 'warning')
})

test('开启后 strip 显示「破甲已开启」绿字胶囊', async () => {
  const V = await import('../lib/view.js')
  const st = await import('../lib/state.js')
  const home = tmp()
  st.writeState(home, { enabled: true })
  const s = V.buildStrip(home)
  assert.match(s.text, /破甲已开启/, '开启后应显示破甲已开启')
  assert.equal(s.tone, 'good')
  assert.equal(s.icon, 'shield')
})
