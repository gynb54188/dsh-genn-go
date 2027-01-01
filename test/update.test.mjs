import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

import * as update from '../lib/update.js'
import { RUNNING_VERSION, cmpVersion } from '../lib/version.js'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'genn-upd-'))

// ---------- 仓库解析 ----------

test('selfRepo 从 package.json 的 dsh.repo 解析', () => {
  const r = update.selfRepo()
  assert.ok(r, '应能解析出本仓库')
  assert.equal(r.owner, 'gynb54188')
  assert.equal(r.name, 'dsh-genn-go')
  assert.match(r.url, /^https:\/\/github\.com\/gynb54188\/dsh-genn-go$/)
})

test('upstreamRepo 从 package.json 的 upstream.repo 解析', () => {
  const r = update.upstreamRepo()
  assert.ok(r, '应能解析出上游仓库')
  assert.equal(r.owner, 'Minglink')
  assert.equal(r.name, 'dsh-infinite-gen-n')
})

test('selfRepo 与 upstreamRepo 不是同一个仓库（两条链路别混）', () => {
  const a = update.selfRepo()
  const b = update.upstreamRepo()
  assert.notEqual(a.owner + '/' + a.name, b.owner + '/' + b.name)
})

// ---------- 缓存语义 ----------

test('isFresh：TTL 内新鲜、超时失效、空值不新鲜', () => {
  const now = Date.now()
  assert.equal(update.isFresh({ checkedAt: new Date(now - 1000).toISOString() }, now), true)
  assert.equal(update.isFresh({ checkedAt: new Date(now - update.UPDATE_TTL_MS - 1000).toISOString() }, now), false)
  assert.equal(update.isFresh(null, now), false)
  assert.equal(update.isFresh({}, now), false)
  assert.equal(update.isFresh({ checkedAt: '乱写' }, now), false)
})

test('isUsable：失败结果不进缓存（这是实测踩出来的 bug）', () => {
  // 查到版本号 → 可用缓存
  assert.equal(update.isUsable({ checkedAt: new Date().toISOString(), latestVersion: '3.0.4' }), true)
  // 查失败 / 无版本 → 不可用，下次必须重查
  assert.equal(update.isUsable({ checkedAt: new Date().toISOString(), latestVersion: '', error: 'no-release-no-tag' }), false)
  assert.equal(update.isUsable(null), false)
})

test('updateLine：三种情况分开说', () => {
  // 本仓库有新版本 → 可点更新
  assert.equal(update.updateLine({ available: true, latestVersion: '9.9.9' }), '有新版本 9.9.9（当前 ' + RUNNING_VERSION + '），点「更新」')
  // 只有上游有新版本 → 说清「还没移植」，不给按钮语义
  assert.match(update.updateLine({ available: false, upstreamAvailable: true, upstreamVersion: '9.9.9' }), /上游已发 9\.9\.9.*还没移植/)
  // 都没有
  assert.equal(update.updateLine({ available: false, upstreamAvailable: false, latestVersion: '3.0.4' }), '')
  // 空仓库（无 release 无 tag）不打扰用户
  assert.equal(update.updateLine({ available: false, error: 'no-release-no-tag' }), '')
  // 网络失败也不打扰
  assert.equal(update.updateLine({ available: false, error: 'http 500' }), '')
  assert.equal(update.updateLine(null), '')
})

test('updateLine 优先级：本仓库有更新时盖过上游提示', () => {
  const line = update.updateLine({ available: true, latestVersion: '9.9.9', upstreamAvailable: true, upstreamVersion: '10.0.0' })
  assert.match(line, /有新版本 9\.9\.9/)
  assert.ok(!line.includes('还没移植'), '本仓库能更新时不该提上游')
})

test('updateSummary：从没查过时 current 也要填（否则面板显示 undefined）', () => {
  const home = tmp()
  const s = update.updateSummary(home)
  assert.equal(s.checked, false)
  assert.equal(s.current, RUNNING_VERSION)
  assert.ok(s.current.length > 0, 'current 不能是空串')
  assert.equal(s.available, false)
  assert.equal(s.latest, '')
})

test('updateSummary：读过缓存后各字段齐全', () => {
  const home = tmp()
  update.writeUpdateState(home, {
    checkedAt: new Date().toISOString(),
    currentVersion: '3.0.0',
    latestTag: 'v3.0.4',
    latestVersion: '3.0.4',
    available: true,
    htmlUrl: 'https://github.com/gynb54188/dsh-genn-go/releases/tag/v3.0.4',
    error: '',
  })
  const s = update.updateSummary(home)
  assert.equal(s.checked, true)
  assert.equal(s.latest, '3.0.4')
  assert.equal(s.available, true)
  assert.match(s.line, /有新版本 3\.0\.4/)
  assert.equal(s.cached, true)
})

// ---------- 网络失败必须优雅降级 ----------

test('fetchLatest：不存在的仓库返回 ok:false 且不抛', async () => {
  const r = await update.fetchLatest('gynb54188', 'this-repo-does-not-exist-genn-test', { timeoutMs: 15000 })
  assert.equal(r.ok, false)
  assert.ok(typeof r.error === 'string' && r.error.length > 0)
})

test('checkUpdate：仓库不可达时落盘 error 且 available=false', async () => {
  const home = tmp()
  const r = await update.checkUpdate(home, { force: true, repo: { owner: 'gynb54188', name: 'nope-genn-test-xyz' } })
  assert.equal(r.available, false)
  assert.ok(r.error.length > 0)
  // 落盘了，但 isUsable 判它不可用 → 下次会重查
  const cached = update.readUpdateState(home)
  assert.ok(cached)
  assert.equal(update.isUsable(cached), false)
})

// ---------- 版本方向 ----------

test('版本比较方向：远端更新才提示，本地更新不提示', async () => {
  assert.ok(cmpVersion('3.0.4', '3.0.3') > 0, '远端 3.0.4 比本地 3.0.3 新')
  assert.ok(cmpVersion('3.0.4', '3.0.5') < 0, '远端 3.0.4 比本地 3.0.5 旧')
  assert.equal(cmpVersion('3.0.4', '3.0.4'), 0)
  assert.ok(cmpVersion('v3.0.4', '3.0.3') > 0, 'v 前缀要能处理')
})

// ---------- 真网络（可选）----------

test('fetchLatest 对上游仓库能拿到版本（真网络，失败则跳过）', async () => {
  const up = update.upstreamRepo()
  const r = await update.fetchLatest(up.owner, up.name, { timeoutMs: 20000 })
  if (!r.ok) {
    // 离线/限流环境：不算失败，只提示
    console.log('  （跳过：' + r.error + '）')
    return
  }
  assert.match(r.version, /^\d+\.\d+/, '版本号形状')
  assert.ok(['release', 'tag'].includes(r.source), 'source 必须是 release 或 tag')
})

test('上游比较基线走 syncedTag，不用本仓库版本号', () => {
  // 本仓库编号（3.1.6）与上游编号（3.3.1）不是一条线：
  // 拿 RUNNING_VERSION 比上游，会永远判「上游有新版没移植」，面板挂假警报。
  const synced = update.syncedVersion()
  assert.match(synced, /^\d+\.\d+/, 'syncedTag 必须能解析出版本号，当前：' + JSON.stringify(synced))
  // 基线必须来自 upstream.syncedTag 而不是 RUNNING_VERSION：
  // 两者在同一提交上本来就允许不相等（本仓库 3.1.6 / 上游 3.3.1）
  assert.ok(synced.length > 0, 'syncedTag 不能为空，否则基线会退回 RUNNING_VERSION')
})
