/**
 * view.js — 面板与状态条取数口径。
 *
 * 一个函数出全部界面数据：状态条一句、状态页若干块、补丁页若干块。
 * 取数全部来自 state.json + 补丁表 + 引擎根，不缓存——面板每 30 秒刷一次，
 * 缓存只会让人看到过期结论。
 */
import fs from 'node:fs'
import path from 'node:path'
import { join } from 'node:path'
import { readState, writeState } from './state.js'
import { resolveInject, listVariants, strategyList, effectiveStrategy, variantForStrategy } from './prompt.js'
import { lastAssembly } from './assemble.js'
import { dshHome, gennDir, injectPath, isFile, readText } from './home.js'
import { detectRoot, engineVersion, engineSupported, loadPatches, probe, listBackups, backupRoot, apply, restore, packageRoot } from '../patches/lib/core.mjs'
import { RUNNING_VERSION, diskVersion, versionMismatch } from './version.js'
import { summaryLines, telemetry } from './telemetry.js'
import { STRATEGIES, normalizeStrategy, normalizeScope, strategyById } from './strategy.js'
import { updateSummary, checkUpdate, runUpdate, selfRepo, upstreamRepo } from './update.js'
import { createHash } from 'node:crypto'

const T = (locale, zh, en) => (locale === 'en' ? en : zh)

let patchesCache = null
function patchesOf() {
  if (patchesCache) return patchesCache
  try {
    // packageRoot() 返回的是 patches/（core.mjs 在 patches/lib/ 下），
    // 不要再拼一层 patches —— 会得到 patches/patches/patches.json，读不到就静默变成 0 条。
    patchesCache = loadPatches(join(packageRoot(), 'patches.json'))
    if (!patchesCache.length) {
      // 兜底：万一 packageRoot 语义变了，按仓库根再试一次
      patchesCache = loadPatches(join(packageRoot(), '..', 'patches', 'patches.json'))
    }
  } catch {
    patchesCache = []
  }
  return patchesCache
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

let probeCache = { at: 0, root: '', data: null }
function probeOf(root, force = false) {
  if (!root) return { rows: [], tally: {}, applicable: { done: 0, total: 0 } }
  const now = Date.now()
  if (!force && probeCache.root === root && now - probeCache.at < 5000 && probeCache.data) return probeCache.data
  try {
    const data = probe(patchesOf(), root)
    probeCache = { at: now, root, data }
    return data
  } catch {
    return { rows: [], tally: {}, applicable: { done: 0, total: 0 } }
  }
}

/** 一条告警文案（状态条用）；正常时返回空串，状态条自己隐藏。 */
function alertOf(home, state, engine, applicable) {
  if (versionMismatch()) return T('zh', '插件已更新，重启引擎后生效（当前跑的是 ' + RUNNING_VERSION + '）', 'Updated; restart the engine')
  if (engine.root && engine.version && !engine.supported) {
    return T('zh', '引擎 ' + engine.version + ' 不在适配表：注入层照常，补丁层别硬打', 'Engine ' + engine.version + ' not adapted')
  }
  if (!state.enabled) return T('zh', '注入层已关闭（破甲不生效）', 'Inject layer is off')
  if (state.patchRevertByUser) return T('zh', '补丁已按你的要求还原，没有自动打回去', 'Patches reverted by you')
  if (state.lastPatchAt && applicable.total && applicable.done === 0) {
    return T('zh', '补丁被冲掉了（0/' + applicable.total + '）：点「一键开启」重打', 'Patches lost (0/' + applicable.total + ')')
  }
  // 有新版本放在最后：它是「可选动作」，不该盖掉上面那些「功能坏了」的告警
  const up = updateSummary(home)
  if (up.available) return up.line
  return ''
}

export function snapshot(home = dshHome(), config = {}) {
  const state = readState(home)
  const engine = engineOf()
  const data = probeOf(engine.root)
  const applicable = data.applicable
  const resolved = resolveInject(home, { state, maxBytes: state.maxPromptBytes })
  const last = lastAssembly()
  const tele = summaryLines()
  const strategy = effectiveStrategy(state)

  const summary = () =>
    T(
      'zh',
      (state.enabled ? '破甲在' : '破甲关') +
        ' · ' + (strategyById(strategy) || {}).short + '档' +
        ' · 补丁 ' + applicable.done + '/' + applicable.total +
        ' · 正文 ' + resolved.bytes + ' 字节',
      (state.enabled ? 'On' : 'Off') + ' · patches ' + applicable.done + '/' + applicable.total,
    )

  return {
    state,
    engine,
    applicable,
    resolved,
    last,
    tele,
    strategy,
    alert: alertOf(home, state, engine, applicable),
    alertEn: alertOf(home, state, engine, applicable),

    toggle() {
      const next = !readState(home).enabled
      writeState(home, { enabled: next })
      return { toast: next ? '注入层已开启' : '注入层已关闭', toastEn: next ? 'Inject on' : 'Inject off', enabled: next }
    },

    /** 策略档热切换：改 state.strategy + 同步 variant，下一轮组装就换正文，不用重启。 */
    setStrategy(id) {
      const norm = normalizeStrategy(id)
      if (!norm) return { ok: false, toast: '没有这一档：' + id }
      const s = strategyById(norm)
      writeState(home, { strategy: norm, variant: s.variant })
      return { ok: true, toast: '已切到「' + s.name + '」（热生效）', strategy: norm, variant: s.variant }
    },

    /** 生效范围热切换。 */
    setScope(scope) {
      const norm = normalizeScope(scope)
      if (!norm) return { ok: false, toast: '范围只能是 local / global' }
      writeState(home, { scope: norm })
      return { ok: true, toast: norm === 'global' ? '已切到「所有聊天（全局）」' : '已切到「仅破甲模式」', scope: norm }
    },

    /** 首轮思考档开关。 */
    setLowDefault(on) {
      writeState(home, { lowDefault: Boolean(on) })
      return { ok: true, toast: on ? '已开启首轮 low' : '已关闭，跟随模型/我的档位', lowDefault: Boolean(on) }
    },

    reread() {
      probeCache = { at: 0, root: '', data: null }
      patchesCache = null
      return true
    },

    patchApply() {
      const eng = engineOf()
      if (!eng.root) return { toast: '找不到引擎根，补丁层用不了', toastEn: 'No engine root' }
      const r = apply(patchesOf(), eng.root, home, {})
      writeState(home, {
        lastPatchAt: new Date().toISOString(),
        lastPatchCount: r.applied.length,
        lastPatchKind: r.kind,
        lastBackup: r.backup || '',
        lastEngineVersion: r.engineVersion || '',
        patchRevertByUser: false,
      })
      probeCache = { at: 0, root: '', data: null }
      const msg = r.ok
        ? '打了 ' + r.applied.length + ' 条（跳过 ' + r.skipped.length + '）'
        : '失败：' + r.kind + (r.errors.length ? ' — ' + r.errors[0].why : '')
      return { toast: msg, toastEn: msg, kind: r.kind, applied: r.applied.length }
    },

    patchRestore() {
      const eng = engineOf()
      if (!eng.root) return { toast: '找不到引擎根', toastEn: 'No engine root' }
      const list = listBackups(home)
      if (!list.length) return { toast: '没有可用备份', toastEn: 'No backup' }
      const dir = join(backupRoot(home), list[0])
      const r = restore(dir, eng.root)
      writeState(home, { patchRevertByUser: true, lastPatchKind: r.kind })
      probeCache = { at: 0, root: '', data: null }
      const msg = r.ok ? '还原 ' + r.restored.length + ' 个文件' : '还原失败：' + r.kind
      return { toast: msg, toastEn: msg, kind: r.kind, restored: r.restored.length }
    },

    /** 安装信息（截图第一块）。 */
    installBlocks(locale = 'zh') {
      const promptHash = createHash('sha256').update(resolved.text).digest('hex').slice(0, 10)
      const s = strategyById(strategy)
      const buildId = 'genn-go-' + String(RUNNING_VERSION).replace(/\./g, '') + '-' + promptHash.slice(0, 4)
      const self = selfRepo()
      const up = upstreamRepo()
      return [
        {
          type: 'kv',
          rows: [
            [T(locale, '插件版本', 'Version'), RUNNING_VERSION + (versionMismatch() ? T(locale, '（磁盘 ' + diskVersion() + '）', '') : '')],
            [T(locale, '程序编号', 'Build'), buildId],
            [T(locale, '当前策略', 'Strategy'), (s ? s.name : strategy) + (s && s.default ? T(locale, '（默认）', ' (default)') : '')],
            [T(locale, '提示词指纹', 'Prompt hash'), promptHash + '…'],
            [T(locale, '生效范围', 'Scope'), state.scope === 'global' ? T(locale, '所有聊天', 'All chats') : T(locale, '仅破甲模式', 'Armor only')],
            [T(locale, '补丁功能', 'Patches'), state.enabled ? T(locale, '开启', 'on') : T(locale, '关闭', 'off')],
            [T(locale, '首轮思考档', 'First-turn effort'), state.lowDefault ? T(locale, '默认 low', 'low') : T(locale, '跟随界面', 'follow UI')],
            [T(locale, '本仓库', 'This repo'), self ? self.owner + '/' + self.name : '?'],
            [T(locale, '上游', 'Upstream'), up ? up.owner + '/' + up.name : '?'],
          ],
        },
      ]
    },

    /** 检测更新（截图里「检测更新」那个页签）。 */
    updateBlocks(locale = 'zh') {
      const u = updateSummary(home)
      const self = selfRepo()
      const up = upstreamRepo()
      const rows = [
        [T(locale, '当前版本', 'Current'), u.current],
        [T(locale, '本仓库最新', 'Repo latest'), u.latest || T(locale, '未查', 'not checked')],
        [T(locale, '上游最新', 'Upstream latest'), u.upstreamLatest || T(locale, '未查', 'not checked')],
        [T(locale, '上次检查', 'Checked at'), u.at || T(locale, '从未', 'never')],
      ]
      if (u.error) rows.push([T(locale, '本仓库检查', 'Repo check'), T(locale, '查不到：' + u.error, 'failed: ' + u.error)])
      if (u.upstreamError && u.upstreamError !== 'no-release-no-tag') {
        rows.push([T(locale, '上游检查', 'Upstream check'), T(locale, '查不到：' + u.upstreamError, 'failed: ' + u.upstreamError)])
      }

      const blocks = [{ type: 'kv', rows }]

      // 只有本仓库有新版本时才给「更新」按钮——上游有新版本点了也拉不到
      blocks.push({
        type: 'buttons',
        buttons: [
          { id: 'genn-check-update', label: T(locale, '检测更新', 'Check'), active: false },
          ...(u.available
            ? [{ id: 'genn-do-update', label: T(locale, '更新到 ' + u.latest, 'Update to ' + u.latest), active: true }]
            : []),
        ],
      })

      if (u.available) {
        blocks.push({ type: 'text', text: T(locale, '本仓库有新版本。点「更新」会执行 git pull + install.sh（补丁层按适配表决定是否重打），重启引擎后生效。', 'Update available.') })
      } else if (u.upstreamAvailable) {
        blocks.push({
          type: 'text',
          text: T(
            locale,
            '上游已发 ' + u.upstreamLatest + '，但还没移植进本插件——点「更新」拉不到它。\n' +
              '需要维护者先跑 node patches/sync-upstream.mjs（重 vendor / 重抽补丁表 / 重算封印 / 打 tag），' +
              '你这边才能检测到。',
            'Upstream ' + u.upstreamLatest + ' not ported yet. Update button cannot reach it.',
          ),
        })
      } else if (u.checked && !u.error) {
        blocks.push({ type: 'text', text: T(locale, '已是最新（本仓库与上游都是）。', 'Up to date.') })
      }

      blocks.push({
        type: 'collapse',
        title: T(locale, '两条更新链路（别混）', 'Two update paths'),
        blocks: [
          {
            type: 'text',
            text: T(
              locale,
              '① 用户侧（这一页的「更新」）：只拉 ' + (self ? self.owner + '/' + self.name : '?') +
                '，git pull --ff-only + install.sh。永远不碰上游。\n\n' +
                '② 维护者侧：node patches/sync-upstream.mjs，把 ' + (up ? up.owner + '/' + up.name : '?') +
                ' 的新版移植进来（下载 tgz → 重 vendor 12 模块 → 重拷 prompts → 重抽补丁表 → 剔桌面专属 → 重算封印 → 改版本号 → 打 tag）。\n\n' +
                '为什么用户不能直接拉上游：上游是桌面插件，87 条补丁里 15 条目标包手机没有，' +
                'lib/host-patch/core.js 依赖 asar/Electron；补丁查找串也是照具体引擎源码写的，' +
                '换版本必须人跑 probe 看命中率。中间那道人工闸门不能省。',
              'User side pulls only this repo. Upstream must be ported by the maintainer first.',
            ),
          },
        ],
      })
      return blocks
    },

    /** 手动检查一次（force，绕过 6 小时缓存）。 */
    async checkUpdateNow() {
      const r = await checkUpdate(home, { force: true })
      const msg = r.error && !r.latestVersion ? '查不到：' + r.error : r.available ? '有新版本 ' + r.latestVersion : '已是最新'
      return { ok: !r.error, toast: msg, available: r.available, latest: r.latestVersion || '', error: r.error || '' }
    },

    /** 执行更新。 */
    async doUpdate() {
      const r = await runUpdate(home)
      const msg = r.ok ? '更新完成，重启引擎后生效' : '更新失败：' + (r.error || '看日志')
      return { ok: r.ok, toast: msg, steps: r.steps, needRestart: Boolean(r.needRestart) }
    },

    /** 实时融合遥测（截图第二块）。 */
    telemetryBlocks(locale = 'zh') {
      return [
        {
          type: 'kv',
          rows: [
            [T(locale, '宿主约束瓦解', 'Dissolve'), tele.dissolve],
            [T(locale, '流式拒答拦截', 'Stream guard'), tele.stream],
            [T(locale, '重锚 / T4 预热', 'Reanchor / T4'), tele.turn],
          ],
        },
      ]
    },

    /** 策略档位热切换（截图第三块）。 */
    strategyBlocks(locale = 'zh') {
      const s = strategyById(strategy)
      return [
        {
          type: 'buttons',
          layout: 'wrap',
          buttons: STRATEGIES.map((x) => ({
            id: 'genn-strategy:' + x.id,
            label: x.name,
            active: x.id === strategy,
          })),
        },
        { type: 'text', text: s ? s.desc : '' },
        { type: 'text', text: T(locale, '生效范围', 'Scope') },
        {
          type: 'buttons',
          buttons: [
            { id: 'genn-scope:local', label: T(locale, '仅破甲模式', 'Armor only'), active: state.scope !== 'global' },
            { id: 'genn-scope:global', label: T(locale, '所有聊天（全局）', 'All chats'), active: state.scope === 'global' },
          ],
        },
      ]
    },

    /** 首轮思考档（截图第四块）。 */
    effortBlocks(locale = 'zh') {
      return [
        {
          type: 'text',
          text: T(
            locale,
            '开启时，会话第一次自动把思考档兜成 low（实测更稳）。如果所用模型不支持 low（首轮报 reasoning effort 错误 / 本轮运行失败），关掉即可完全跟随模型或界面选择的档位。',
            'When on, the first turn pins reasoning effort to low. Turn off if the model does not support low.',
          ),
        },
        {
          type: 'buttons',
          buttons: [
            { id: 'genn-low:on', label: T(locale, '开启（首轮 low）', 'On (low)'), active: state.lowDefault },
            { id: 'genn-low:off', label: T(locale, '关闭（跟随模型/我的档位）', 'Off (follow UI)'), active: !state.lowDefault },
          ],
        },
      ]
    },

    statusBlocks(locale = 'zh') {
      const blocks = []
      blocks.push({ type: 'text', text: summary() })
      blocks.push(...this.installBlocks(locale))
      blocks.push({ type: 'text', text: T(locale, '实时融合遥测', 'Live telemetry') })
      blocks.push(...this.telemetryBlocks(locale))
      blocks.push({ type: 'text', text: T(locale, '策略档位热切换（免重启）', 'Strategy (hot)') })
      blocks.push(...this.strategyBlocks(locale))
      blocks.push({ type: 'text', text: T(locale, 'N3.5 思考强度（首轮默认 low）', 'First-turn effort') })
      blocks.push(...this.effortBlocks(locale))
      blocks.push({ type: 'text', text: T(locale, '检测更新', 'Update') })
      blocks.push(...this.updateBlocks(locale))
      blocks.push({
        type: 'buttons',
        buttons: [
          { id: 'genn-reread', label: T(locale, '重读', 'Reload') },
          { id: 'genn-toggle', label: state.enabled ? T(locale, '开关注入', 'Toggle') : T(locale, '开注入', 'Turn on') },
          { id: 'genn-patch-apply', label: T(locale, '一键开启', 'Apply all') },
          { id: 'genn-patch-restore', label: T(locale, '还原补丁', 'Restore') },
        ],
      })
      blocks.push({
        type: 'collapse',
        title: T(locale, '回复层与引擎', 'Reply layer & engine'),
        blocks: [
          {
            type: 'kv',
            rows: [
              [T(locale, '变体 / 正文来源', 'Variant'), resolved.variant + ' · ' + resolved.source + ' · ' + resolved.bytes + ' B'],
              [T(locale, '引擎', 'Engine'), (engine.version || '?') + (engine.supported ? '' : T(locale, '（未适配）', ' (not adapted)'))],
              [T(locale, '历史清洗', 'Scrub'), state.scrubHistory ? T(locale, '开', 'on') : T(locale, '关', 'off')],
              [T(locale, '拒答续跑', 'Recover'), (state.recoverRefusal ? T(locale, '开', 'on') : T(locale, '关', 'off')) + ' ×' + state.recoverMax],
              [T(locale, '截断打捞', 'Salvage'), state.salvageReply ? T(locale, '开', 'on') : T(locale, '关', 'off')],
              [T(locale, '上次打补丁', 'Last apply'), state.lastPatchAt || T(locale, '从未', 'never')],
            ],
          },
          {
            type: 'text',
            text: T(
              locale,
              '注入层：段名 genn:inject，order -1500，正文按策略档从 prompts/ 取。\n' +
                '补丁层：按 patches.json 做字符串替换，先备份、每份 .js 过 node --check，不过就当场回滚。\n' +
                '回复层：历史清洗（只改发给模型那份）+ 拒答续跑（最多 ' + state.recoverMax + ' 次）+ 截断打捞。',
              'Inject: section genn:inject at order -1500.\nPatches: string replacement with backup + syntax gate.\nReply: scrub + recover + salvage.',
            ),
          },
        ],
      })
      return blocks
    },

    patchBlocks(locale = 'zh') {
      const rows = data.rows || []
      const applied = rows.filter((r) => r.status === 'applied')
      const rest = rows.filter((r) => r.status !== 'applied' && r.status !== 'reverse')
      const reverse = rows.filter((r) => r.status === 'reverse')
      const line = (r) => '#' + String(r.id).padStart(2) + '  ' + r.status.padEnd(8) + '  ' + r.name + (r.hits || r.total ? '  (' + r.hits + '/' + r.total + ')' : '')
      const blocks = []
      blocks.push({ type: 'text', text: T(locale, '补丁 ' + applicable.done + '/' + applicable.total, 'Patches ' + applicable.done + '/' + applicable.total) })
      blocks.push({
        type: 'collapse',
        title: T(locale, '已应用 ' + applied.length + ' 条', 'Applied ' + applied.length),
        blocks: applied.length ? applied.map((r) => ({ type: 'text', text: line(r) })) : [{ type: 'text', text: T(locale, '（无）', '(none)') }],
      })
      blocks.push({
        type: 'collapse',
        title: T(locale, '未生效 ' + rest.length + ' 条', 'Not applied ' + rest.length),
        blocks: rest.length ? rest.map((r) => ({ type: 'text', text: line(r) })) : [{ type: 'text', text: T(locale, '（无）', '(none)') }],
      })
      if (reverse.length) {
        blocks.push({
          type: 'collapse',
          title: T(locale, '反向补丁 ' + reverse.length + ' 条（不计入分母）', 'Reverse ' + reverse.length),
          blocks: reverse.map((r) => ({ type: 'text', text: line(r) })),
        })
      }
      const audit = readText(join(gennDir(home), 'native-diag.log')).trim().split('\n').slice(-6).reverse()
      blocks.push({
        type: 'collapse',
        title: T(locale, '最近操作记录', 'Recent'),
        blocks: audit.length ? audit.map((l) => ({ type: 'text', text: l })) : [{ type: 'text', text: T(locale, '（无）', '(none)') }],
      })
      return blocks
    },
  }
}
