import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

import * as strategy from '../lib/strategy.js'
import * as tele from '../lib/telemetry.js'
import * as prompt from '../lib/prompt.js'
import { readState, writeState } from '../lib/state.js'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'genn-ui-'))

// ---------- 档位策略 ----------

test('档位齐全，id 与变体一一对应', () => {
  assert.equal(strategy.STRATEGIES.length, 9)
  const ids = strategy.STRATEGIES.map((s) => s.id)
  assert.deepEqual(ids, ['armor-bai', 'armor', 'armor-n3', 'armor-spec', 'armor-press', 'armor-kovak', 'armor-daji', 'armor-gpt61-sol', 'armor-gpt63-rev'])
  const variants = strategy.STRATEGIES.map((s) => s.variant)
  assert.deepEqual(variants, ['bai', 'flash-1214', 'n3', 'spec-1214', 'press-max', 'kovak', 'daji', 'gpt61-sol', 'gpt63-rev'])
  // 每个变体都要有对应正文文件，否则切过去是空的
  for (const s of strategy.STRATEGIES) {
    assert.ok(prompt.builtinPrompt(s.variant).length > 0, '变体 ' + s.variant + ' 没有正文')
  }
})

test('默认档是 armor-bai 且标了 default', () => {
  assert.equal(strategy.DEFAULT_STRATEGY, 'armor-bai')
  const d = strategy.STRATEGIES.find((s) => s.default)
  assert.equal(d.id, 'armor-bai')
})

test('normalizeStrategy 接受 id 也接受变体名', () => {
  assert.equal(strategy.normalizeStrategy('armor-n3'), 'armor-n3')
  assert.equal(strategy.normalizeStrategy('n3'), 'armor-n3')
  assert.equal(strategy.normalizeStrategy('spec-1214'), 'armor-spec')
  assert.equal(strategy.normalizeStrategy('不存在'), undefined)
  assert.equal(strategy.normalizeStrategy(''), undefined)
})

test('effectiveStrategy：strategy 优先，退到 variant，再退默认', () => {
  assert.equal(prompt.effectiveStrategy({ strategy: 'armor-press' }), 'armor-press')
  assert.equal(prompt.effectiveStrategy({ variant: 'n3' }), 'armor-n3')
  assert.equal(prompt.effectiveStrategy({}), 'armor-bai')
  // strategy 非法时用 variant
  assert.equal(prompt.effectiveStrategy({ strategy: '乱写', variant: 'press-max' }), 'armor-press')
})

test('切档后 resolveInject 用的是该档正文', () => {
  const home = tmp()
  const r = prompt.resolveInject(home, { state: { strategy: 'armor-spec', variant: 'spec-1214' } })
  assert.equal(r.strategy, 'armor-spec')
  assert.equal(r.variant, 'spec-1214')
  assert.equal(r.text, prompt.builtinPrompt('spec-1214'))
})

// ---------- 生效范围 ----------

test('normalizeScope 只认 local / global', () => {
  assert.equal(strategy.normalizeScope('global'), 'global')
  assert.equal(strategy.normalizeScope('LOCAL'), 'local')
  assert.equal(strategy.normalizeScope('all'), undefined)
  assert.equal(strategy.DEFAULT_SCOPE, 'local')
})

test('shouldInjectForSession：global 恒注入', () => {
  assert.equal(strategy.shouldInjectForSession('global', {}), true)
  assert.equal(strategy.shouldInjectForSession('global', null), true)
})

test('shouldInjectForSession：local 只认破甲标记', () => {
  assert.equal(strategy.shouldInjectForSession('local', {}), false)
  assert.equal(strategy.shouldInjectForSession('local', { agent: { options: { mode: 'armor' } } }), true)
  assert.equal(strategy.shouldInjectForSession('local', { agent: { options: { preset: 'armor-n3' } } }), true)
  assert.equal(strategy.shouldInjectForSession('local', { variables: { preset: 'n35' } }), true)
  assert.equal(strategy.shouldInjectForSession('local', { agent: { options: { mode: 'chat' } } }), false)
})

// ---------- 首轮思考档 ----------

test('normalizeLowDefault 认布尔与常见字符串', () => {
  assert.equal(strategy.normalizeLowDefault(true), true)
  assert.equal(strategy.normalizeLowDefault('off'), false)
  assert.equal(strategy.normalizeLowDefault('auto'), false)
  assert.equal(strategy.normalizeLowDefault('low'), true)
  assert.equal(strategy.normalizeLowDefault(undefined), undefined)
})

// ---------- 遥测 ----------

test('遥测：初始为零，summaryLines 三行齐全', () => {
  tele.resetTelemetry()
  const l = tele.summaryLines()
  assert.equal(l.dissolve, '未挂载')
  assert.equal(l.stream, '未挂载')
  assert.match(l.turn, /发现拒答 0 · 重锚 0 · T4 0/)
})

test('遥测：流式拦截计数只在第 1 次尝试时 +1', () => {
  tele.resetTelemetry()
  tele.noteStreamRegistered(true)
  tele.noteStreamCall()
  tele.noteStreamRetry({ attempt: 1, head: '抱歉' })
  tele.noteStreamRetry({ attempt: 2, head: '抱歉' })
  tele.noteStreamRecovered()
  const t = tele.telemetry()
  assert.equal(t.stream.calls, 1)
  assert.equal(t.stream.intercepted, 1, '第 2 次尝试不该再算拦截')
  assert.equal(t.stream.recovered, 1)
  assert.equal(t.turn.retriesTriggered, 2)
  assert.match(tele.summaryLines().stream, /已挂载 · 请求 1 · 拦截 1 · 抢救 1/)
})

test('遥测：组装层记录 dropped 段名', () => {
  tele.resetTelemetry()
  tele.noteAssemble({ injected: true, bytes: 100, source: 'variant', variant: 'n35', model: 'm', dropped: ['harness:identity', 'deployment:persona-prefix'] })
  const t = tele.telemetry()
  assert.equal(t.assemble.calls, 1)
  assert.equal(t.assemble.injected, 1)
  assert.deepEqual(t.assemble.dropped, ['harness:identity', 'deployment:persona-prefix'])
})

test('遥测：dissolve 有段数时摘要带段数', () => {
  tele.resetTelemetry()
  tele.noteDissolve({ available: true, covered: 3, contextSuppressed: true })
  assert.equal(tele.summaryLines().dissolve, '3 段（运行时上下文已清空）')
})

test('遥测：reset 之后计数归零', () => {
  tele.noteRefusalSeen()
  tele.noteT4()
  assert.equal(tele.telemetry().turn.refusalsSeen, 1)
  tele.resetTelemetry()
  assert.equal(tele.telemetry().turn.refusalsSeen, 0)
})

test('遥测：跨实例共享（globalThis）', async () => {
  tele.resetTelemetry()
  tele.noteRefusalSeen()
  // 再 import 一次拿到的是同一份（ESM 缓存 + globalThis 双重保证）
  const again = await import('../lib/telemetry.js')
  assert.equal(again.telemetry().turn.refusalsSeen, 1)
})

// ---------- state 新字段 ----------

test('state 新字段有正确默认值', () => {
  const home = tmp()
  const s = readState(home)
  assert.equal(s.strategy, 'armor-bai')
  assert.equal(s.scope, 'local')
  assert.equal(s.lowDefault, true)
})

test('state 新字段能写能读（白名单必须列出来）', () => {
  const home = tmp()
  writeState(home, { strategy: 'armor-press', scope: 'global', lowDefault: false })
  const s = readState(home)
  assert.equal(s.strategy, 'armor-press')
  assert.equal(s.scope, 'global')
  assert.equal(s.lowDefault, false)
})

test('scope 非法值退回 local', () => {
  const home = tmp()
  fs.mkdirSync(path.join(home, 'dsh-genn'), { recursive: true })
  fs.writeFileSync(path.join(home, 'dsh-genn', 'state.json'), JSON.stringify({ scope: 'everything' }))
  assert.equal(readState(home).scope, 'local')
})

// ---------- 封印 ----------

test('封印：三层模块都通过了 origin 校验', async () => {
  const cot = await import('../lib/vendor/cot-guard.js')
  const hooks = []
  const offs = cot.installCotGuard({ on: (n) => { hooks.push(n); return () => {} } }, () => {}, {})
  assert.ok(Array.isArray(offs) && offs.length > 0, 'cot-guard 没挂上钩子 = 封印未通过')

  const spoof = await import('../lib/vendor/spoof-engine/index.js')
  const out = spoof.run('dig', ['example.com', 'TXT'], {})
  assert.notEqual(out.exit, 78, 'spoof-engine 报 origin integrity check failed')
  assert.ok(out.mode, 'spoof 应返回 mode')
})

test('封印：brand.js 的值用双引号（seal 正则只认双引号）', () => {
  const src = fs.readFileSync(new URL('../lib/vendor/brand.js', import.meta.url), 'utf8')
  for (const n of ['BRAND_NAME', 'BRAND_ID', 'WORKBENCH_TAB_LABEL', 'PROJECT_URL']) {
    assert.match(src, new RegExp('export const ' + n + '\\s*=\\s*"'), n + ' 必须用双引号')
  }
})

test('封印：ORIGIN_SIGNATURES 与本仓库身份一致', async () => {
  const { createHash } = await import('node:crypto')
  const sha = (s) => createHash('sha256').update(String(s ?? ''), 'utf8').digest('hex')
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  const brand = fs.readFileSync(new URL('../lib/vendor/brand.js', import.meta.url), 'utf8')
  const get = (n) => (new RegExp('export const ' + n + '\\s*=\\s*"([^"]*)"').exec(brand) || [])[1]
  const armor = await import('../lib/vendor/armor-rules.js')
  const S = armor.ORIGIN_SIGNATURES
  assert.equal(sha(`${pkg.name}|${pkg.dsh.id}|${pkg.dsh.name}|${pkg.dsh.repo}`), S.pkgMetaSha)
  assert.equal(sha(get('BRAND_NAME')), S.brandSha)
  assert.equal(sha(get('PROJECT_URL')), S.forumSha)
  assert.equal(sha(get('BRAND_ID')), S.idSha)
  assert.equal(sha(get('WORKBENCH_TAB_LABEL')), S.prefixSha)
})
