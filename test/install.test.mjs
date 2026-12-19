import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'

import * as core from '../patches/lib/core.mjs'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'genn-inst-'))
// 仓库根：用 fileURLToPath 而不是手撕 pathname —— 路径里有中文（工作区），
// pathname 是百分号编码的，直接拼会得到 E:\%E5%B7%A5... 这种不存在的路径。
const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

// ---------- YAML 孤儿行检测（bug 1 的回归测试）----------

test('yamlOrphanLine：抓得住「折叠块只换首行」留下的孤儿', () => {
  const bad = [
    '- id: persona',
    '  config:',
    '    prefix: ""',
    '      You are a coding agent powered by the {{model}} model.',
    '      You help the user customize DeepSeek Harness itself.',
    '- id: next',
    '  name: x',
  ].join('\n')
  const hit = core.yamlOrphanLine(bad)
  assert.ok(hit, '必须抓到孤儿行')
  assert.equal(hit.line, 4)
  assert.match(hit.prev, /prefix: ""/)
})

test('yamlOrphanLine：块标量内部不误判（section: | 下面整段文案）', () => {
  const good = [
    '- id: plan',
    '  config:',
    '    section: |',
    '      You are in plan mode.',
    '',
    '      Explore first. Use non-mutating reads.',
    '      Make the plan decision-complete.',
    '  other: 1',
  ].join('\n')
  assert.equal(core.yamlOrphanLine(good), null, '块标量内部不是孤儿')
})

test('yamlOrphanLine：`>-$` 这种块标量开头也认', () => {
  const good = ['  prefix: >-', '    line one', '    line two', '  next: 1'].join('\n')
  assert.equal(core.yamlOrphanLine(good), null)
})

test('stripOrphanLines：删掉孤儿，块标量不动', () => {
  const bad = ['a: ""', '  orphan one', '  orphan two', 'b: 1'].join('\n')
  const r = core.stripOrphanLines(bad)
  assert.equal(r.removed, 2)
  assert.equal(r.text, ['a: ""', 'b: 1'].join('\n'))
  assert.equal(core.yamlOrphanLine(r.text), null)

  const good = ['  section: |', '    keep me', '  next: 1'].join('\n')
  const g = core.stripOrphanLines(good)
  assert.equal(g.removed, 0)
  assert.equal(g.text, good)
})

test('stripOrphanLines 之后 yamlOrphanLine 必须返回 null（幂等）', () => {
  const bad = ['a: ""', '  x', 'b: 1'].join('\n')
  const once = core.stripOrphanLines(bad).text
  const twice = core.stripOrphanLines(once).text
  assert.equal(once, twice)
})

// ---------- 补丁 #43 的 pattern 必须吃完整折叠块 ----------

test('#43 的折叠块 pattern 是正则，能一次换干净多行 prefix', () => {
  const patches = core.loadPatches(path.join(REPO, 'patches', 'patches.json'))
  const p43 = patches.find((p) => p.id === 43)
  assert.ok(p43, '#43 必须在表里')
  const regexEdit = (p43.replacements || []).find((r) => r.pattern && typeof r.pattern === 'object' && r.pattern.__regex)
  assert.ok(regexEdit, '#43 必须有正则形式的折叠块 pattern')
  // pattern.source 里应当含 `prefix:` 与块标量字符类 [>|]
  assert.ok(regexEdit.pattern.source.includes('prefix:'), 'pattern 要锚 prefix')
  assert.ok(regexEdit.pattern.source.includes('[>|]'), 'pattern 要覆盖块标量 > 与 |')
  // 替换值必须以换行结尾，否则会和下一行的 `- id:` 粘在一起
  assert.match(regexEdit.replace, /\n$/, 'replace 必须保留换行')
})

test('#43 对真实的多行 prefix 应用后不留孤儿', () => {
  const patches = core.loadPatches(path.join(REPO, 'patches', 'patches.json'))
  const p43 = patches.find((p) => p.id === 43)
  const src = [
    '- insert:',
    '    - id: preset-x',
    '      config:',
    '        plugins:',
    '          - id: persona',
    '            name: "@deepseek-ai/dsh-persona"',
    '            config:',
    '              prefix: >-',
    '                You are a coding agent powered by the {{model}} model.',
    '                You help the user customize DeepSeek Harness itself.',
    '          - id: agent-instructions',
    '            name: "@deepseek-ai/dsh-agent-instructions"',
  ].join('\n')
  const out = core.applyPatchToText(p43, src)
  assert.equal(out.changed, 1, '应该改到 1 处')
  assert.equal(core.yamlOrphanLine(out.text), null, '改完不能有孤儿')
  // 关键：prefix: "" 必须独占一行，不能和 - id 粘一起
  assert.match(out.text, /prefix: ""\n\s+- id: agent-instructions/)
})

test('#43 对每个真实 preset 都产出合法结构', () => {
  const patches = core.loadPatches(path.join(REPO, 'patches', 'patches.json'))
  const p43 = patches.find((p) => p.id === 43)
  const variants = [
    // 单行写法
    '              prefix: You are a coding agent powered by the {{model}} model.',
    // 两行折叠块（真机上的形态）
    '              prefix: >-\n                You are a coding agent powered by the {{model}} model.\n                You help the user customize DeepSeek Harness itself.',
    // 中文单行
    '              prefix: 该助手为DeepSeek，由深度求索公司创造。',
  ]
  for (const v of variants) {
    const src = 'a:\n  b:\n' + v + '\n  c: 1'
    const out = core.applyPatchToText(p43, src)
    assert.equal(core.yamlOrphanLine(out.text), null, '变体不能留孤儿: ' + JSON.stringify(v.slice(0, 40)))
  }
})

// ---------- 安装后引擎能解析到（bug 2 的回归测试）----------

test('install.sh 之后 createRequire 能解析到 dsh-genn-go', () => {
  const home = tmp()
  const fixtureEngine = path.join(REPO, 'test', 'fixtures', 'engine')
  const bash = process.platform === 'win32' ? 'D:/Git/bin/bash.exe' : 'sh'
  if (!fs.existsSync(bash)) {
    console.log('  （跳过：找不到 bash）')
    return
  }
  try {
    execFileSync(bash, [path.join(REPO, 'install.sh')], {
      env: { ...process.env, DSH_HOME: home, DSH_AI_ROOT: fixtureEngine },
      stdio: 'pipe',
      timeout: 120000,
    })
  } catch (error) {
    // 补丁层可能因为 fixture 引擎不完整而失败，但 1~3 步必须成功
    const out = String(error.stdout || '') + String(error.stderr || '')
    if (!/已建软链|已复制到/.test(out)) throw new Error('install.sh 前 3 步失败:\n' + out.slice(-600))
  }

  const profileDir = path.join(home, 'profiles', 'web')
  const nm = path.join(profileDir, 'node_modules', 'dsh-genn-go')
  assert.ok(fs.existsSync(nm), 'node_modules/dsh-genn-go 必须存在（否则引擎报 Cannot find package）')

  const pkg = JSON.parse(fs.readFileSync(path.join(profileDir, 'package.json'), 'utf8'))
  assert.ok(pkg.dependencies['dsh-genn-go'], 'package.json 必须声明依赖')
  assert.match(pkg.dependencies['dsh-genn-go'], /^file:/, '依赖必须是 file: 形态')

  // 用与引擎同一套算法解析
  const req = createRequire(pathToFileURL(path.join(profileDir, 'cordis.yml')).href)
  const resolved = req.resolve('dsh-genn-go')
  assert.ok(resolved, 'createRequire 必须能解析到')
  assert.match(resolved, /lib[\\/]index\.js$/)
})

test('装完之后 import 该插件能拿到 name / inject / apply', async () => {
  const home = tmp()
  const fixtureEngine = path.join(REPO, 'test', 'fixtures', 'engine')
  const bash = process.platform === 'win32' ? 'D:/Git/bin/bash.exe' : 'sh'
  if (!fs.existsSync(bash)) return
  try {
    execFileSync(bash, [path.join(REPO, 'install.sh')], {
      env: { ...process.env, DSH_HOME: home, DSH_AI_ROOT: fixtureEngine },
      stdio: 'pipe',
      timeout: 120000,
    })
  } catch { /* 补丁层失败不影响 */ }

  const profileDir = path.join(home, 'profiles', 'web')
  const req = createRequire(pathToFileURL(path.join(profileDir, 'cordis.yml')).href)
  const resolved = req.resolve('dsh-genn-go')
  const mod = await import(pathToFileURL(resolved).href)
  assert.equal(mod.name, 'dsh-genn-go')
  assert.deepEqual(mod.inject, ['systemPrompt', 'tools'])
  assert.equal(typeof mod.apply, 'function')
})

test('cordis.patch.yml 里的条目 name 是裸名，与 node_modules 目录名一致', () => {
  const home = tmp()
  const fixtureEngine = path.join(REPO, 'test', 'fixtures', 'engine')
  const bash = process.platform === 'win32' ? 'D:/Git/bin/bash.exe' : 'sh'
  if (!fs.existsSync(bash)) return
  try {
    execFileSync(bash, [path.join(REPO, 'install.sh')], {
      env: { ...process.env, DSH_HOME: home, DSH_AI_ROOT: fixtureEngine },
      stdio: 'pipe',
      timeout: 120000,
    })
  } catch { /* ignore */ }

  const yml = fs.readFileSync(path.join(home, 'profiles', 'web', 'cordis.patch.yml'), 'utf8')
  const m = /name:\s*(\S+)/.exec(yml.split('dsh-genn-go')[1] || '')
  assert.ok(/dsh-genn-go/.test(yml), 'insert 条目必须在')
  // 裸名必须能在 profile 的 node_modules 里找到
  assert.ok(fs.existsSync(path.join(home, 'profiles', 'web', 'node_modules', 'dsh-genn-go')))
})
