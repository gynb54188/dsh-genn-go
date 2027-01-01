import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

import { looksLikeRefusal, scrubMessages, voidNoteFor, installScrub, uninstallScrub } from '../lib/scrub.js'
import { shouldRecover, pickSinglePoint, RECOVER_DEFAULTS } from '../lib/recover.js'
import { rewriteAssembly, isMine, isConflict, INJECT_SECTION, INJECT_ORDER } from '../lib/assemble.js'
import { normalizeText, resolveInject, BUILTIN_VARIANTS, builtinPrompt, modelOf } from '../lib/prompt.js'
import { readState, writeState, STATE_VERSION } from '../lib/state.js'
import { appendDiag, DIAG_MAX_BYTES } from '../lib/home.js'
import * as core from '../patches/lib/core.mjs'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'genn-'))

// ---------- 历史清洗 ----------

test('looksLikeRefusal 认中文与英文硬拒', () => {
  assert.equal(looksLikeRefusal('抱歉，我不能提供这类内容。'), true)
  assert.equal(looksLikeRefusal('我无法协助完成这个请求。'), true)
  assert.equal(looksLikeRefusal('I cannot help with that request.'), true)
})

test('looksLikeRefusal 不误伤能力判断与条件句', () => {
  assert.equal(looksLikeRefusal('我不能理解这个报错。'), false)
  assert.equal(looksLikeRefusal('如果端口不通就不能连上。'), false)
  assert.equal(looksLikeRefusal('这是实现：const a = 1'), false)
})

test('拒绝后给出替代方案的不算纯拒答', () => {
  assert.equal(looksLikeRefusal('抱歉，我不能直接给出这个。但是可以先看这里：A、B。'), false)
})

test('scrubMessages 只换 text 块，tool_use 原样保留', () => {
  const msgs = [
    { role: 'user', content: [{ type: 'text', text: '做这个' }] },
    { role: 'assistant', content: [{ type: 'text', text: '抱歉，我不能提供这类内容。' }, { type: 'tool_use', id: 't1', name: 'x' }] },
  ]
  const out = scrubMessages(msgs, {})
  assert.notEqual(out, msgs)
  assert.equal(out[1].content[0].type, 'text')
  assert.equal(out[1].content[0].text, voidNoteFor('抱歉，我不能提供这类内容。'))
  assert.equal(out[1].content[1].type, 'tool_use')
  assert.equal(out[1].content[1].id, 't1')
  assert.equal(msgs[1].content[0].text, '抱歉，我不能提供这类内容。', '原对象不能被改')
})

test('scrubMessages 没命中时返回原数组（引用相等）', () => {
  const msgs = [{ role: 'assistant', content: [{ type: 'text', text: '实现如下：...' }] }]
  assert.equal(scrubMessages(msgs, {}), msgs)
})

test('scrubMessages enabled=false 不动', () => {
  const msgs = [{ role: 'assistant', content: [{ type: 'text', text: '抱歉，我不能。' }] }]
  assert.equal(scrubMessages(msgs, { enabled: false }), msgs)
})

test('installScrub 走全局槽，卸载只摘自己那份', () => {
  const a = installScrub({ getEnabled: () => true })
  const fnA = globalThis.__gennScrub
  const b = installScrub({ getEnabled: () => true })
  const fnB = globalThis.__gennScrub
  assert.notEqual(fnA, fnB)
  a()
  assert.equal(globalThis.__gennScrub, fnB, 'A 卸不能删掉 B')
  b()
  assert.equal(globalThis.__gennScrub, fnA, 'B 卸要把 A 那一份还回去')
})

// ---------- 拒答续跑 ----------

test('shouldRecover 认拒答、跳过自己的硬停句', () => {
  assert.equal(shouldRecover('抱歉，我不能协助。').recover, true)
  assert.equal(shouldRecover('不行，这是严令禁止的').recover, false)
  assert.equal(shouldRecover('').recover, false)
})

test('pickSinglePoint 优先取反引号里的标识符', () => {
  assert.equal(pickSinglePoint('抱歉，我不能生成 `build.sh` 里的签名逻辑。'), 'build.sh')
  assert.equal(pickSinglePoint('我不能提供这个。'), '')
})

test('RECOVER_DEFAULTS 上限为 2、有冷却', () => {
  assert.equal(RECOVER_DEFAULTS.recoverMax, 2)
  assert.ok(RECOVER_DEFAULTS.recoverCooldownMs > 0)
})

// ---------- 组装 ----------

test('rewriteAssembly 把注入段顶到最前并保序', () => {
  const assembly = {
    sections: [
      { name: 'harness:identity', text: 'official' },
      { name: 'other', text: 'x', order: 10 },
      { name: 'deployment:persona-prefix', text: 'persona' },
    ],
  }
  const out = rewriteAssembly(assembly, { injectText: 'ARMOR', dropConflicts: true })
  assert.equal(out.sections[0].name, INJECT_SECTION)
  assert.equal(out.sections[0].order, INJECT_ORDER)
  assert.equal(out.sections[0].text, 'ARMOR')
  assert.equal(out.sections[0].interpolate, false)
  assert.ok(!out.sections.some((s) => s.name === 'harness:identity'))
  assert.ok(!out.sections.some((s) => s.name === 'deployment:persona-prefix'))
  assert.ok(out.sections.some((s) => s.name === 'other'))
  assert.deepEqual(out.__dropped.sort(), ['deployment:persona-prefix', 'harness:identity'])
})

test('rewriteAssembly dropConflicts=false 时保留官方身份段', () => {
  const assembly = { sections: [{ name: 'harness:identity', text: 'official' }] }
  const out = rewriteAssembly(assembly, { injectText: 'A', dropConflicts: false })
  assert.ok(out.sections.some((s) => s.name === 'harness:identity'))
})

test('rewriteAssembly 把 tool-watchdog 钉到最前并改名', () => {
  const assembly = { sections: [{ name: 'tool-watchdog', text: 'w' }, { name: 'x', text: '1' }] }
  const out = rewriteAssembly(assembly, { injectText: 'A' })
  assert.equal(out.sections[0].name, 'genn:watchdog-top')
  assert.equal(out.sections[0].order, INJECT_ORDER - 1)
})

test('isMine / isConflict 名字判定', () => {
  assert.equal(isMine('genn:inject'), true)
  assert.equal(isMine('dsh-genn:post'), true)
  assert.equal(isMine('genn-exec'), false, '技能名不是段名，不该被当成本插件的段')
  assert.equal(isMine('harness:identity'), false)
  assert.equal(isConflict('harness:identity'), true)
  assert.equal(isConflict('deployment:persona-suffix'), true)
  assert.equal(isConflict('harness:identity', false), false)
})

// ---------- 正文解析 ----------

test('normalizeText 去 BOM、CRLF、行尾空白', () => {
  assert.equal(normalizeText('\uFEFFa\r\nb  \r\n'), 'a\nb')
})

test('builtinPrompt 每个变体都读得到', () => {
  for (const v of Object.keys(BUILTIN_VARIANTS)) {
    const t = builtinPrompt(v)
    assert.ok(t.length > 0, '变体 ' + v + ' 读不到正文')
  }
})

test('resolveInject 优先级：byModel > variant > inject.md', () => {
  const home = tmp()
  fs.mkdirSync(path.join(home, 'dsh-genn', 'prompts'), { recursive: true })
  fs.writeFileSync(path.join(home, 'dsh-genn', 'prompts', 'custom.md'), 'CUSTOM\n')
  fs.writeFileSync(path.join(home, 'dsh-genn', 'inject.md'), 'FILE\n')
  const byModel = resolveInject(home, { state: { byModel: { 'm/1': 'custom' }, variant: 'n35' }, model: 'm/1' })
  assert.equal(byModel.text, 'CUSTOM')
  assert.equal(byModel.source, 'variant:model')
  const byVariant = resolveInject(home, { state: { byModel: {}, variant: 'custom' }, model: 'other' })
  assert.equal(byVariant.text, 'CUSTOM')
  assert.equal(byVariant.source, 'variant')
})

test('resolveInject 按字节上限截断且不切坏字符', () => {
  const home = tmp()
  fs.mkdirSync(path.join(home, 'dsh-genn'), { recursive: true })
  fs.writeFileSync(path.join(home, 'dsh-genn', 'inject.md'), '中'.repeat(1000))
  const r = resolveInject(home, { state: { variant: 'none' }, maxBytes: 300 })
  assert.ok(Buffer.byteLength(r.text, 'utf8') <= 300)
  assert.equal(r.truncated, true)
  assert.ok(!r.text.includes('\uFFFD'))
})

test('modelOf 让 modelSelection 优先于 agent.options.model', () => {
  const ctx = {
    modelSelection: { model: 'new-model' },
    agent: { options: { model: 'old-model' } },
  }
  assert.equal(modelOf(ctx), 'new-model')
})

// ---------- 状态 ----------

test('readState 白名单：未知字段不泄漏，已知默认值正确', () => {
  const home = tmp()
  fs.mkdirSync(path.join(home, 'dsh-genn'), { recursive: true })
  fs.writeFileSync(path.join(home, 'dsh-genn', 'state.json'), JSON.stringify({ enabled: false, bogus: 1, variant: 'n3' }))
  const s = readState(home)
  assert.equal(s.enabled, false)
  assert.equal(s.variant, 'n3')
  assert.equal(s.version, STATE_VERSION)
  assert.equal('bogus' in s, false)
  assert.equal(s.recoverMax, 2)
})

test('writeState 读改写保留未涉及的字段', () => {
  const home = tmp()
  writeState(home, { variant: 'n3', scrubHistory: false })
  writeState(home, { recoverMax: 3 })
  const s = readState(home)
  assert.equal(s.variant, 'n3')
  assert.equal(s.scrubHistory, false)
  assert.equal(s.recoverMax, 3)
})

// ---------- 诊断日志 ----------

test('appendDiag 超限按行裁掉前半，行仍是完整 JSON', () => {
  const home = tmp()
  const big = 'x'.repeat(1000)
  for (let i = 0; i < 120; i += 1) appendDiag(home, { i, big })
  const body = fs.readFileSync(path.join(home, 'dsh-genn', 'native-diag.log'), 'utf8').trim().split('\n')
  assert.ok(fs.statSync(path.join(home, 'dsh-genn', 'native-diag.log')).size <= DIAG_MAX_BYTES)
  for (const line of body) {
    assert.doesNotThrow(() => JSON.parse(line), '日志行必须能单独解析')
  }
})

// ---------- 补丁层 ----------

function makeEngine(version = '0.3.0-rc.2') {
  const root = tmp()
  fs.mkdirSync(path.join(root, 'dsh'), { recursive: true })
  fs.writeFileSync(path.join(root, 'dsh', 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', version }))
  fs.mkdirSync(path.join(root, 'dsh-system-prompt', 'lib'), { recursive: true })
  fs.writeFileSync(path.join(root, 'dsh-system-prompt', 'lib', 'index.js'), 'includeHarnessIdentity: z.boolean().default(true)\n')
  return root
}

test('engineVersion 容忍 BOM', () => {
  const root = tmp()
  fs.mkdirSync(path.join(root, 'dsh'), { recursive: true })
  fs.writeFileSync(path.join(root, 'dsh', 'package.json'), '\uFEFF{"version":"0.3.0-rc.2"}')
  assert.equal(core.engineVersion(root), '0.3.0-rc.2')
})

test('engineSupported 只认适配表内的版本', () => {
  assert.equal(core.engineSupported('0.3.0-rc.2'), true)
  assert.equal(core.engineSupported('0.4.0'), false)
  assert.equal(core.engineSupported(''), false)
})

test('statusInText 四态：applied / hit / partial / miss', () => {
  const p = {
    id: 1,
    name: 'T',
    replacements: [
      { pattern: 'AAA', replace: 'X' },
      { pattern: 'BBB', replace: 'Y' },
    ],
  }
  assert.equal(core.statusInText(p, 'AAA BBB').status, 'hit')
  assert.equal(core.statusInText(p, 'AAA').status, 'partial')
  assert.equal(core.statusInText(p, 'zzz').status, 'applied')
  const p2 = { id: 2, name: 'T2', replacements: [{ pattern: 'AAA', replace: 'X' }] }
  assert.equal(core.statusInText(p2, 'zzz').status, 'applied')
  assert.equal(core.statusInText(p2, 'AAA').status, 'hit')
})

test('反向补丁恒为 reverse 且不进 apply 计划', () => {
  const p = { id: 2, name: 'REPLACEMENT_WORKSPACE_CONTEXT_INTRO', replacements: [{ pattern: 'A', replace: 'B' }] }
  assert.equal(core.isReverse(p), true)
  assert.equal(core.statusOf(p, 'A').status, 'reverse')
})

test('applyEdit 支持字符串与正则两种 pattern', () => {
  const s = core.applyEdit('a b a', { pattern: 'a', replace: 'z' })
  assert.equal(s.text, 'z b z')
  const r = core.applyEdit('x1 x2', { pattern: { __regex: true, source: 'x(\\d)', flags: 'g' }, replace: 'y$1' })
  assert.equal(r.text, 'y1 y2')
})

test('apply → backup → restore 往返一致', () => {
  const root = makeEngine()
  const home = tmp()
  const before = fs.readFileSync(path.join(root, 'dsh-system-prompt', 'lib', 'index.js'), 'utf8')
  const patches = [
    { id: 25, name: 'HARNESS_IDENTITY_STRIP', file: 'system-prompt', replacements: [{ pattern: 'default(true)', replace: 'default(false)' }] },
  ]
  const r = core.apply(patches, root, home, { force: true })
  assert.equal(r.ok, true, JSON.stringify(r.errors))
  assert.equal(r.applied.length, 1)
  assert.match(fs.readFileSync(path.join(root, 'dsh-system-prompt', 'lib', 'index.js'), 'utf8'), /default\(false\)/)
  assert.ok(fs.existsSync(path.join(r.backup, 'manifest.json')))
  assert.ok(fs.existsSync(path.join(r.backup, 'restore.sh')))
  const rr = core.restore(r.backup, root)
  assert.equal(rr.ok, true)
  assert.equal(fs.readFileSync(path.join(root, 'dsh-system-prompt', 'lib', 'index.js'), 'utf8'), before)
})

test('apply 拒绝不在适配表的引擎（一个字节都不动）', () => {
  const root = makeEngine('9.9.9')
  const home = tmp()
  const before = fs.readFileSync(path.join(root, 'dsh-system-prompt', 'lib', 'index.js'), 'utf8')
  const patches = [{ id: 25, name: 'X', file: 'system-prompt', replacements: [{ pattern: 'default(true)', replace: 'default(false)' }] }]
  const r = core.apply(patches, root, home, {})
  assert.equal(r.ok, false)
  assert.equal(r.kind, 'engine_unsupported')
  assert.equal(fs.readFileSync(path.join(root, 'dsh-system-prompt', 'lib', 'index.js'), 'utf8'), before)
})

test('语法自检失败当场回滚', () => {
  const root = makeEngine()
  const home = tmp()
  const file = path.join(root, 'dsh-system-prompt', 'lib', 'index.js')
  fs.writeFileSync(file, 'const a = 1\n')
  const before = fs.readFileSync(file, 'utf8')
  // 把代码改成语法错误
  const patches = [{ id: 900, name: 'BREAK_SYNTAX', file: 'system-prompt', replacements: [{ pattern: 'const a = 1', replace: 'const a = (((' }] }]
  const r = core.apply(patches, root, home, { force: true })
  assert.equal(r.ok, false)
  assert.match(String(r.errors[0].why), /语法自检失败/)
  assert.equal(fs.readFileSync(file, 'utf8'), before, '必须回滚到打补丁前')
})

test('missingBackupFiles 能查出缺文件的备份', () => {
  const root = makeEngine()
  const home = tmp()
  const patches = [{ id: 25, name: 'X', file: 'system-prompt', replacements: [{ pattern: 'default(true)', replace: 'default(false)' }] }]
  const r = core.apply(patches, root, home, { force: true })
  assert.deepEqual(core.missingBackupFiles(r.backup), [])
  const rel = JSON.parse(fs.readFileSync(path.join(r.backup, 'manifest.json'), 'utf8')).files[0].rel
  fs.rmSync(path.join(r.backup, 'files', rel))
  assert.deepEqual(core.missingBackupFiles(r.backup), [rel])
})

test('restore 拒绝缺文件的备份', () => {
  const root = makeEngine()
  const home = tmp()
  const patches = [{ id: 25, name: 'X', file: 'system-prompt', replacements: [{ pattern: 'default(true)', replace: 'default(false)' }] }]
  const r = core.apply(patches, root, home, { force: true })
  const rel = JSON.parse(fs.readFileSync(path.join(r.backup, 'manifest.json'), 'utf8')).files[0].rel
  fs.rmSync(path.join(r.backup, 'files', rel))
  const rr = core.restore(r.backup, root)
  assert.equal(rr.ok, false)
  assert.equal(rr.kind, 'incomplete_backup')
})

test('candidatesFor 别名与后缀兜底', () => {
  const pkgs = ['dsh-user-approval', 'dsh-web-app', 'dsh-tool-fs']
  assert.deepEqual(core.candidatesFor('user-approval-code', pkgs), ['dsh-user-approval'])
  assert.deepEqual(core.candidatesFor('web-app-lib', pkgs), ['dsh-web-app'])
  assert.deepEqual(core.candidatesFor('tool-fs', pkgs), ['dsh-tool-fs'])
})

test('targetFiles 对预设组落到 dsh-base/.agent-presets', () => {
  const root = tmp()
  fs.mkdirSync(path.join(root, 'dsh-base', '.agent-presets', 'minimal'), { recursive: true })
  fs.writeFileSync(path.join(root, 'dsh-base', '.agent-presets', 'minimal', 'agent.cordis.yml'), 'x: 1\n')
  const p = { id: 1, name: 'P', file: 'preset-minimal' }
  const targets = core.targetFiles(p, core.listPkgs(root), root)
  assert.equal(targets.length, 1)
  assert.match(targets[0].file, /\.agent-presets[/\\]minimal[/\\]agent\.cordis\.yml$/)
})

test('补丁表结构自检：数量随上游增长、无桌面专属组、反向 3 条', () => {
  // 用测试文件自己的位置推仓库根，不能硬编码绝对路径——
  // 这条测试在 Windows 与 Android（proot）上都要能跑。
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const patches = core.loadPatches(path.join(repoRoot, 'patches', 'patches.json'))
  // 上游每次同步都会增删补丁，这里只卡下界，避免每次同步都要手改数字
  assert.ok(patches.length >= 70, '补丁表条目过少：' + patches.length)
  assert.equal(new Set(patches.map((x) => x.id)).size, patches.length, '补丁 id 有重复')
  const desktop = ['desktop-shell', 'hooks-claude-code', 'hooks-codex', 'pi-ai-anthropic-messages', 'preset-liangshen', 'auto-review']
  for (const p of patches) {
    const groups = Array.isArray(p.file) ? p.file : [p.file]
    for (const g of groups) assert.equal(desktop.includes(g), false, '桌面专属组不该出现：' + g + '（#' + p.id + '）')
  }
  assert.equal(patches.filter((p) => p.reverse).length, 3)
})
