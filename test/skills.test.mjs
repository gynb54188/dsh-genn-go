import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

import { registerLayeredSkills, skillList, loadManifest } from '../lib/skills.js'

const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'genn-skill-'))

/** 假 skills 服务：记录注册了什么，dispose 时记一次。 */
function fakeSkills() {
  const regs = []
  const disposed = []
  return {
    regs,
    disposed,
    svc: {
      register(def) {
        regs.push(def)
        return () => disposed.push(def.name)
      },
    },
  }
}

test('skills/manifest.json 存在且结构合法', () => {
  const p = path.join(REPO, 'skills', 'manifest.json')
  assert.ok(fs.existsSync(p), '缺 skills/manifest.json（跑 scripts/import-skills.mjs 生成）')
  const j = JSON.parse(fs.readFileSync(p, 'utf8'))
  assert.equal(j.version, 1)
  assert.ok(Array.isArray(j.skills) && j.skills.length > 0, 'skills 数组不能为空')
  assert.equal(j.count, j.skills.length, 'count 与实际条数不符')
  for (const s of j.skills) {
    assert.ok(s.name, '缺 name')
    assert.ok(s.description, s.name + ' 缺 description')
    assert.ok(s.dir, s.name + ' 缺 dir')
  }
})

test('manifest 里每个技能的 SKILL.md 都存在且非空', () => {
  const list = loadManifest()
  assert.ok(list.length > 0, 'manifest 读不到技能')
  for (const s of list) {
    const p = path.join(REPO, s.dir, 'SKILL.md')
    assert.ok(fs.existsSync(p), '缺文件：' + s.dir + '/SKILL.md')
    assert.ok(fs.readFileSync(p, 'utf8').trim().length > 0, s.name + ' 的 SKILL.md 是空文件')
  }
})

test('技能名唯一', () => {
  const names = loadManifest().map((s) => s.name)
  assert.equal(new Set(names).size, names.length, '技能名有重复')
})

test('注册时把 name / description / whenToUse / content / invocation 都传全', () => {
  const { regs, svc } = fakeSkills()
  const ctx = { get: (n) => (n === 'skills' ? svc : undefined) }
  const r = registerLayeredSkills(ctx, { home: tmp() })

  assert.ok(r.registered.length > 0, '至少要注册成功一个')
  assert.equal(regs.length, r.registered.length)

  for (const def of regs) {
    assert.ok(def.name, '缺 name')
    assert.ok(def.description && def.description.length > 0, def.name + ' 缺 description')
    assert.ok(typeof def.whenToUse === 'string', def.name + ' 的 whenToUse 必须是字符串')
    assert.ok(def.content && def.content.length > 0, def.name + ' 缺 content')
    assert.equal(def.invocation.modelInvocable, true, def.name + ' 应可被模型调用')
    assert.equal(def.invocation.userInvocable, true, def.name + ' 应可被用户调用')
    assert.equal(def.source, 'plugin:dsh-genn-go')
  }
})

test('带附属文件的技能给 resourceBase，单文件的不给', () => {
  const { regs, svc } = fakeSkills()
  const ctx = { get: (n) => (n === 'skills' ? svc : undefined) }
  registerLayeredSkills(ctx, { home: tmp() })

  const list = loadManifest()
  for (const def of regs) {
    const meta = list.find((s) => s.name === def.name)
    assert.ok(meta, '注册了清单里没有的技能：' + def.name)
    if (Number(meta.files) > 1) {
      assert.ok(def.resourceBase, def.name + ' 有附属文件，应给 resourceBase')
      assert.equal(def.resourceBase.kind, 'directory')
      assert.ok(fs.existsSync(def.resourceBase.path), 'resourceBase.path 不存在：' + def.resourceBase.path)
    } else {
      assert.equal(def.resourceBase, undefined, def.name + ' 单文件技能不该给 resourceBase')
    }
  }
})

test('宿主没有 skills 服务时安全跳过，不抛', () => {
  const ctx = { get: () => undefined }
  const r = registerLayeredSkills(ctx, { home: tmp() })
  assert.equal(r.registered.length, 0)
  assert.equal(r.skipped[0].why, 'no-skills-service')
  assert.doesNotThrow(() => r.dispose())
})

test('dispose 把注册过的全部撤掉', () => {
  const { disposed, svc } = fakeSkills()
  const ctx = { get: (n) => (n === 'skills' ? svc : undefined) }
  const r = registerLayeredSkills(ctx, { home: tmp() })
  const n = r.registered.length
  r.dispose()
  assert.equal(disposed.length, n, 'dispose 应撤掉全部 ' + n + ' 个')
})

test('only 参数只注册指定的几个', () => {
  const list = loadManifest()
  assert.ok(list.length >= 2, '清单里至少要有两个技能才能测 only')
  const pick = list[0].name
  const { regs, svc } = fakeSkills()
  const ctx = { get: (n) => (n === 'skills' ? svc : undefined) }
  const r = registerLayeredSkills(ctx, { home: tmp(), only: [pick] })
  assert.deepEqual(r.registered, [pick])
  assert.equal(regs.length, 1)
})

test('register 抛错时记进 skipped，不影响其余', () => {
  const list = loadManifest()
  const bad = list[0].name
  const svc = {
    register(def) {
      if (def.name === bad) throw new Error('boom')
      return () => {}
    },
  }
  const ctx = { get: (x) => (x === 'skills' ? svc : undefined) }
  const r = registerLayeredSkills(ctx, { home: tmp(), warn: () => {} })
  assert.equal(r.registered.length, list.length - 1, '其余都要注册成功')
  assert.ok(r.skipped.some((s) => s.name === bad), '抛错的要记进 skipped')
})

test('skillList 返回完整清单（工具/面板回报用）', () => {
  const list = skillList()
  assert.ok(list.length > 0)
  for (const s of list) {
    assert.ok(s.name && s.description && s.dir)
  }
})

test('index.js 把技能注册接进 apply，且跟随 skillsEnabled 开关', () => {
  const src = fs.readFileSync(path.join(REPO, 'lib', 'index.js'), 'utf8')
  assert.match(src, /registerLayeredSkills/, 'index.js 应调用 registerLayeredSkills')
  assert.match(src, /syncSkills/, '应有同步逻辑')
  assert.match(src, /skillsState/, '应读 skillsEnabled / skillPack 开关')
  assert.match(src, /skillPack/, '应支持档位绑定的技能包')
})

test('state.js 有 skillsEnabled 字段（默认开）', () => {
  const src = fs.readFileSync(path.join(REPO, 'lib', 'state.js'), 'utf8')
  assert.match(src, /skillsEnabled:/, 'state 白名单里要有 skillsEnabled')
})

test('面板视图里有技能开关按钮', () => {
  const src = fs.readFileSync(path.join(REPO, 'lib', 'view.js'), 'utf8')
  assert.match(src, /action: 'skills:on'/, '缺开技能按钮')
  assert.match(src, /action: 'skills:off'/, '缺关技能按钮')
})
