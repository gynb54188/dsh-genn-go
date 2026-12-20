import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

import { registerLayeredSkills, skillList, LAYERED_SKILLS } from '../lib/skills.js'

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
        const off = () => disposed.push(def.name)
        return off
      },
    },
  }
}

test('四个分层技能文件都在，且内容非空', () => {
  assert.equal(LAYERED_SKILLS.length, 4)
  for (const s of LAYERED_SKILLS) {
    const p = path.join(REPO, s.file)
    assert.ok(fs.existsSync(p), '缺文件：' + s.file)
    const text = fs.readFileSync(p, 'utf8').trim()
    assert.ok(text.length > 0, s.file + ' 是空文件')
  }
})

test('技能名唯一', () => {
  const names = LAYERED_SKILLS.map((s) => s.name)
  assert.equal(new Set(names).size, names.length, '技能名有重复')
})

test('注册时把 name / description / whenToUse / content / invocation 都传全', () => {
  const { regs, svc } = fakeSkills()
  const ctx = { get: (n) => (n === 'skills' ? svc : undefined) }
  const r = registerLayeredSkills(ctx, { home: tmp() })

  assert.equal(r.registered.length, 4, '四个都该注册成功')
  assert.deepEqual(r.skipped, [])
  assert.equal(regs.length, 4)

  for (const def of regs) {
    assert.ok(def.name, '缺 name')
    assert.ok(def.description && def.description.length > 0, def.name + ' 缺 description')
    assert.ok(def.whenToUse && def.whenToUse.length > 0, def.name + ' 缺 whenToUse')
    assert.ok(def.content && def.content.length > 0, def.name + ' 缺 content')
    assert.equal(def.invocation.modelInvocable, true, def.name + ' 应可被模型调用')
    assert.equal(def.invocation.userInvocable, true, def.name + ' 应可被用户调用')
    assert.equal(def.source, 'plugin:dsh-genn-go')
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
  r.dispose()
  assert.equal(disposed.length, 4, 'dispose 应撤掉 4 个')
})

test('only 参数只注册指定的几个', () => {
  const { regs, svc } = fakeSkills()
  const ctx = { get: (n) => (n === 'skills' ? svc : undefined) }
  const r = registerLayeredSkills(ctx, { home: tmp(), only: ['genn-exam'] })
  assert.deepEqual(r.registered, ['genn-exam'])
  assert.equal(regs.length, 1)
})

test('register 抛错时记进 skipped，不影响其余', () => {
  let n = 0
  const svc = {
    register(def) {
      n += 1
      if (def.name === 'genn-writing') throw new Error('boom')
      return () => {}
    },
  }
  const ctx = { get: (x) => (x === 'skills' ? svc : undefined) }
  const r = registerLayeredSkills(ctx, { home: tmp(), warn: () => {} })
  assert.equal(n, 4, '四条都要尝试')
  assert.equal(r.registered.length, 3)
  assert.equal(r.skipped.length, 1)
  assert.equal(r.skipped[0].name, 'genn-writing')
})

test('skillList 返回完整清单（工具/面板回报用）', () => {
  const list = skillList()
  assert.equal(list.length, 4)
  for (const s of list) {
    assert.ok(s.name && s.description && s.whenToUse && s.file)
  }
})

test('index.js 把技能注册接进 apply，且跟随注入层开关', () => {
  const src = fs.readFileSync(path.join(REPO, 'lib', 'index.js'), 'utf8')
  assert.match(src, /registerLayeredSkills/, 'index.js 应 import 并调用 registerLayeredSkills')
  assert.match(src, /syncSkills/, '应有跟随 enabled 的同步逻辑')
  assert.match(src, /skills: true/, 'DEFAULTS 应有 skills 开关')
})
