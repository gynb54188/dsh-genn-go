import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

import { snapshot, diffMap, classify, brief, verdict, hotReload, HOT_DIRS, COLD_DIRS } from '../lib/hot.js'

const tmpRoot = () => fs.mkdtempSync(path.join(os.tmpdir(), 'genn-hot-'))

/** 造一个假插件目录：hot/cold 各放一份文件。 */
function makeRoot(content = 'A', code = 'X') {
  const root = tmpRoot()
  fs.mkdirSync(path.join(root, 'prompts'), { recursive: true })
  fs.mkdirSync(path.join(root, 'lib'), { recursive: true })
  fs.writeFileSync(path.join(root, 'prompts', 'bai.md'), content)
  fs.writeFileSync(path.join(root, 'lib', 'index.js'), code)
  return root
}

// ---------- 分层定义 ----------

test('内容层与代码层目录不重叠（分错层就会误判「免重启」）', () => {
  for (const d of HOT_DIRS) assert.ok(!COLD_DIRS.includes(d), d + ' 同时出现在两层')
  assert.ok(HOT_DIRS.includes('prompts'))
  assert.ok(COLD_DIRS.includes('lib'))
  assert.ok(COLD_DIRS.includes('patches'))
})

// ---------- 指纹与差异 ----------

test('snapshot 只收两层目录，仓库根本身不进表', () => {
  const root = makeRoot()
  const s = snapshot(root)
  assert.ok(s.hot.has('prompts/bai.md'))
  assert.ok(s.cold.has('lib/index.js'))
  assert.equal(s.hot.has('lib/index.js'), false)
  assert.equal(s.cold.has('prompts/bai.md'), false)
})

test('diffMap：改 / 增 / 删 都算变动', () => {
  const a = new Map([['x', '1'], ['y', '2']])
  const b = new Map([['x', '1'], ['y', '9'], ['z', '3']])
  const d = diffMap(a, b)
  assert.deepEqual(d.changed, ['y'])
  assert.deepEqual(d.added, ['z'])
  assert.deepEqual(d.removed, [])
  assert.equal(d.total, 2)
})

// ---------- 核心判定：改哪层决定要不要重启 ----------

test('只改 prompts：免重启（内容层现读现生效）', () => {
  const root = makeRoot('旧正文', 'X')
  const before = snapshot(root)
  fs.writeFileSync(path.join(root, 'prompts', 'bai.md'), '新正文')
  const cmp = classify(before, snapshot(root))
  assert.equal(cmp.needRestart, false)
  assert.equal(cmp.hotOnly, true)
  assert.deepEqual(cmp.hot.changed, ['prompts/bai.md'])
  assert.equal(cmp.cold.total, 0)
})

test('改了 lib：必须重启（ESM 模块换不掉已注册的钩子）', () => {
  const root = makeRoot('A', 'X')
  const before = snapshot(root)
  fs.writeFileSync(path.join(root, 'lib', 'index.js'), 'Y')
  const cmp = classify(before, snapshot(root))
  assert.equal(cmp.needRestart, true)
  assert.equal(cmp.hotOnly, false)
  assert.deepEqual(cmp.cold.changed, ['lib/index.js'])
})

test('改了 patches：必须重启（补丁改的是引擎源码文件）', () => {
  const root = makeRoot()
  fs.mkdirSync(path.join(root, 'patches'), { recursive: true })
  fs.writeFileSync(path.join(root, 'patches', 'genn-patch.mjs'), 'a')
  const before = snapshot(root)
  fs.writeFileSync(path.join(root, 'patches', 'genn-patch.mjs'), 'b')
  const cmp = classify(before, snapshot(root))
  assert.equal(cmp.needRestart, true)
})

test('两层都改：needRestart=true，但内容层仍算已热生效', () => {
  const root = makeRoot('A', 'X')
  const before = snapshot(root)
  fs.writeFileSync(path.join(root, 'prompts', 'bai.md'), 'B')
  fs.writeFileSync(path.join(root, 'lib', 'index.js'), 'Y')
  const cmp = classify(before, snapshot(root))
  assert.equal(cmp.needRestart, true)
  assert.equal(cmp.hot.total, 1)
  assert.equal(cmp.cold.total, 1)
})

test('什么都没改：既不重启也不算热生效', () => {
  const root = makeRoot()
  const cmp = classify(snapshot(root), snapshot(root))
  assert.equal(cmp.needRestart, false)
  assert.equal(cmp.hotOnly, false)
})

test('拍不到指纹时保守要求重启，不谎称热生效', () => {
  const empty = { hot: new Map(), cold: new Map() }
  const root = makeRoot()
  const cmp = classify(empty, snapshot(root))
  assert.equal(cmp.needRestart, true)
})

// ---------- 文案 ----------

test('brief：超过 3 个压成「前 3 个 等 N 个」', () => {
  const one = brief({ changed: ['a'], added: [], removed: [] })
  assert.equal(one, 'a')
  const many = brief({ changed: ['a', 'b', 'c', 'd'], added: [], removed: [] })
  assert.equal(many, 'a、b、c 等 4 个')
  assert.equal(brief({ changed: [], added: [], removed: [] }), '')
})

test('verdict：三种结果各说各的话，不混', () => {
  const hotOnly = verdict({ ok: true, needRestart: false, hot: { changed: ['prompts/bai.md'], added: [], removed: [] } })
  assert.match(hotOnly, /已生效/)
  assert.match(hotOnly, /不用重启/)

  const cold = verdict({
    ok: true,
    needRestart: true,
    cold: { changed: ['lib/update.js'], added: [], removed: [] },
    hot: { changed: ['prompts/bai.md'], added: [], removed: [] },
  })
  assert.match(cold, /需重启引擎/)
  assert.match(cold, /lib\/update\.js/)
  assert.match(cold, /已经热生效/)

  const none = verdict({ ok: true, needRestart: false, hot: { changed: [], added: [], removed: [] } })
  assert.match(none, /无变化/)

  const fail = verdict({ ok: false, error: 'git pull 失败' })
  assert.match(fail, /更新失败/)
  assert.match(fail, /git pull 失败/)
})

// ---------- 热重读 ----------

test('hotReload：正文本已存在时不动用户文件，且报出当前变体', () => {
  const home = tmpRoot()
  const first = hotReload(home)
  assert.ok(first.variant)
  const inject = path.join(home, 'dsh-genn', 'inject.md')
  assert.ok(fs.existsSync(inject), '首次应落盘 inject.md')

  const userText = '我自己改过的正文\n'
  fs.writeFileSync(inject, userText)
  const second = hotReload(home)
  assert.equal(second.seed.seeded, false)
  assert.equal(fs.readFileSync(inject, 'utf8'), userText, '热重读不能覆盖用户正文')
})
