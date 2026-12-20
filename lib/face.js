/**
 * face.js — 给客户端面板用的宿主侧服务（`gennFace`）。
 *
 * 为什么要这一层：客户端 bundle 跑在浏览器里，拿不到 fs / state.json / 补丁表。
 * 它只能通过宿主侧提供的服务取数与触发动作。这个文件就是那个服务：
 *
 *   客户端                                 宿主（这里）
 *   ctx.gennFace.snapshot()   ────────→   读 state.json + 补丁表 + 遥测 → 纯 JSON
 *   ctx.gennFace.action(id)   ────────→   改 state / 打补丁 / 查更新 → { toast }
 *
 * 三条纪律：
 *   1. snapshot 必须返回**纯 JSON**（无函数、无循环引用），否则跨进程序列化会炸；
 *   2. snapshot 会被面板每 2 秒调一次，必须便宜——补丁表探测带 5 秒缓存（在 view.js 里）；
 *   3. action 失败只回 toast，不抛——界面不该因为一次打补丁失败就白屏。
 */
import { readState, writeState } from './state.js'
import { resolveInject, effectiveStrategy, strategyList, variantForStrategy } from './prompt.js'
import { strategyById, normalizeStrategy, normalizeScope } from './strategy.js'
import { summaryLines } from './telemetry.js'
import { updateSummary, checkUpdate, runUpdate, selfRepo, upstreamRepo } from './update.js'
import { detectRoot, engineVersion, engineSupported, loadPatches, probe, packageRoot, listBackups, backupRoot, apply, restore } from '../patches/lib/core.mjs'
import { RUNNING_VERSION, diskVersion, versionMismatch } from './version.js'
import { dshHome, isFile, injectPath } from './home.js'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { glassCss } from './glass.js'

/** 补丁探测缓存：面板 2 秒拉一次，全表扫一遍几十毫秒，缓存 5 秒够了。 */
let probeCache = { at: 0, root: '', data: null }
function probeOf(root) {
  if (!root) return { rows: [], applicable: { done: 0, total: 0 } }
  const now = Date.now()
  if (probeCache.root === root && now - probeCache.at < 5000 && probeCache.data) return probeCache.data
  try {
    const patches = loadPatches(join(packageRoot(), 'patches.json'))
    const data = probe(patches, root)
    probeCache = { at: now, root, data }
    return data
  } catch {
    return { rows: [], applicable: { done: 0, total: 0 } }
  }
}

function engineOf() {
  try {
    const root = detectRoot()
    const version = engineVersion(root)
    return { root, version, supported: engineSupported(version) }
  } catch (error) {
    return { root: '', version: '', supported: false, error: String((error && error.message) || error) }
  }
}

/** 面板要的全部数据。纯 JSON，无函数。 */
export function snapshot(home = dshHome()) {
  const state = readState(home)
  const engine = engineOf()
  const ap = probeOf(engine.root).applicable
  const resolved = resolveInject(home, { state, maxBytes: state.maxPromptBytes })
  const strat = effectiveStrategy(state)
  const s = strategyById(strat)
  const tele = summaryLines()
  const up = updateSummary(home)
  const promptHash = createHash('sha256').update(resolved.text).digest('hex').slice(0, 10)
  const self = selfRepo()
  const upstream = upstreamRepo()

  const alert = (() => {
    if (versionMismatch()) return '插件已更新，重启引擎后生效（当前跑的是 ' + RUNNING_VERSION + '）'
    if (engine.root && engine.version && !engine.supported) return '引擎 ' + engine.version + ' 不在适配表：注入层照常，补丁层别硬打'
    if (!state.enabled) return '注入层已关闭（破甲不生效）'
    if (state.lastPatchAt && ap.total && ap.done === 0) return '补丁被冲掉了（0/' + ap.total + '）：点「一键开启」重打'
    if (up.available) return up.line
    if (up.upstreamAvailable) return '上游已发 ' + up.upstreamLatest + '，还没移植到本插件'
    return ''
  })()

  return {
    version: RUNNING_VERSION,
    diskVersion: diskVersion(),
    versionMismatch: versionMismatch(),
    buildId: 'genn-go-' + String(RUNNING_VERSION).replace(/\./g, '') + '-' + promptHash.slice(0, 4),
    summary:
      (state.enabled ? '破甲在' : '破甲关') +
      ' · ' + (s ? s.short : '?') + '档' +
      ' · 补丁 ' + ap.done + '/' + ap.total +
      ' · 正文 ' + resolved.bytes + ' 字节',
    alert,
    strategy: strat,
    strategyName: (s ? s.name : strat) + (s && s.default ? '（默认）' : ''),
    strategies: strategyList().map((x) => ({ id: x.id, name: x.name, variant: x.variant, active: x.id === strat })),
    scope: state.scope,
    lowDefault: state.lowDefault ? '开' : '关',
    promptHash: promptHash + '…',
    promptBytes: resolved.bytes,
    promptSource: resolved.source,
    variant: resolved.variant,
    injectPath: injectPath(home),
    injectExists: isFile(injectPath(home)),
    selfRepo: self ? self.owner + '/' + self.name : '',
    upstreamRepo: upstream ? upstream.owner + '/' + upstream.name : '',
    telemetry: tele,
    engineRoot: engine.root,
    engineVersion: (engine.version || '?') + (engine.supported ? '' : '（未适配）'),
    patchCount: ap.done + '/' + ap.total,
    lastPatchAt: state.lastPatchAt,
    lastPatchKind: state.lastPatchKind,
    latestVersion: up.latest,
    upstreamVersion: up.upstreamLatest,
    updateAvailable: up.available,
    updateCheckedAt: up.at,
    scrub: state.scrubHistory ? '开' : '关',
    recover: (state.recoverRefusal ? '开' : '关') + ' ×' + state.recoverMax,
    salvage: state.salvageReply ? '开' : '关',
  }
}

/**
 * 面板动作。id 形如 `strategy:armor-n3` / `scope:global` / `low:on` / `patch-apply`。
 * 永远返回 { ok, toast }，不抛。
 */
export async function action(home, id, deps = {}) {
  const raw = String(id || '')
  const [head, ...rest] = raw.split(':')
  const arg = rest.join(':')
  const done = (toast, extra = {}) => ({ ok: true, toast, ...extra })

  try {
    if (head === 'strategy') {
      const norm = normalizeStrategy(arg)
      if (!norm) return { ok: false, toast: '没有这一档：' + arg }
      const s = strategyById(norm)
      writeState(home, { strategy: norm, variant: s.variant })
      return done('已切到「' + s.name + '」（热生效）')
    }
    if (head === 'scope') {
      const sc = normalizeScope(arg)
      if (!sc) return { ok: false, toast: '范围只能是 local / global' }
      writeState(home, { scope: sc })
      return done(sc === 'global' ? '已切到「所有聊天（全局）」' : '已切到「仅破甲模式」')
    }
    if (head === 'low') {
      const on = arg === 'on'
      writeState(home, { lowDefault: on })
      return done(on ? '已开启首轮 low' : '已关闭，跟随模型/我的档位')
    }
    if (raw === 'patch-apply') {
      const engine = engineOf()
      if (!engine.root) return { ok: false, toast: '找不到引擎根，补丁层用不了' }
      const patches = loadPatches(join(packageRoot(), 'patches.json'))
      const r = apply(patches, engine.root, home, {})
      writeState(home, {
        lastPatchAt: new Date().toISOString(),
        lastPatchCount: r.applied.length,
        lastPatchKind: r.kind,
        lastBackup: r.backup || '',
        lastEngineVersion: r.engineVersion || '',
        patchRevertByUser: false,
      })
      probeCache = { at: 0, root: '', data: null }
      if (!r.ok) return { ok: false, toast: '失败：' + r.kind + (r.errors.length ? ' — ' + r.errors[0].why : '') }
      const healed = r.healed && r.healed.length ? '，自愈 ' + r.healed.length + ' 处 YAML' : ''
      return done('打了 ' + r.applied.length + ' 条（跳过 ' + r.skipped.length + '）' + healed)
    }
    if (raw === 'patch-restore') {
      const engine = engineOf()
      if (!engine.root) return { ok: false, toast: '找不到引擎根' }
      const list = listBackups(home)
      if (!list.length) return { ok: false, toast: '没有可用备份' }
      const r = restore(join(backupRoot(home), list[0]), engine.root)
      writeState(home, { patchRevertByUser: true, lastPatchKind: r.kind })
      probeCache = { at: 0, root: '', data: null }
      return r.ok ? done('还原 ' + r.restored.length + ' 个文件') : { ok: false, toast: '还原失败：' + r.kind }
    }
    if (raw === 'check-update') {
      const r = await checkUpdate(home, { force: true })
      if (r.available) return done('有新版本 ' + r.latestVersion + '，点「更新」')
      if (r.upstreamAvailable) return done('上游已发 ' + r.upstreamVersion + '，还没移植进来')
      if (r.error && !r.latestVersion) return { ok: false, toast: '查不到：' + r.error }
      return done('已是最新 ' + (r.latestVersion || r.currentVersion))
    }
    if (raw === 'do-update') {
      const r = await runUpdate(home)
      return r.ok ? done('更新完成，重启引擎后生效') : { ok: false, toast: '更新失败：' + (r.error || '看日志') }
    }
    if (raw === 'reread') {
      probeCache = { at: 0, root: '', data: null }
      return done('已重读')
    }
    if (raw === 'toggle') {
      const next = !readState(home).enabled
      writeState(home, { enabled: next })
      return done(next ? '注入层已开启' : '注入层已关闭')
    }
    return { ok: false, toast: '未知动作：' + raw }
  } catch (error) {
    return { ok: false, toast: '失败：' + String((error && error.message) || error).slice(0, 160) }
  }
}

/**
 * 注册成宿主侧服务，客户端通过 `ctx.gennFace` 拿到。
 *
 * 为什么用 ctx.provide 而不是 ctx.set：cordis 的服务命名空间就是 provide，
 * 客户端 bundle 里 `inject: ['slots']` 之外再写 `gennFace` 就能直接取。
 */
export function installFace(ctx, deps = {}) {
  const home = String(deps.home || dshHome())
  const face = {
    snapshot: () => snapshot(home),
    action: (id) => action(home, id),
    // 客户端 bundle 不能 import ESM，样式表通过这里取
    glassCss: () => glassCss('genng'),
  }
  try {
    if (typeof ctx.provide === 'function') {
      const dispose = ctx.provide('gennFace', face)
      return { face, dispose: typeof dispose === 'function' ? dispose : () => {} }
    }
    // 老 cordis：直接挂到 ctx 上（客户端 inject 走同名服务）
    ctx.gennFace = face
    return { face, dispose: () => { try { delete ctx.gennFace } catch { ctx.gennFace = undefined } } }
  } catch {
    return { face, dispose: () => {} }
  }
}
