/**
 * state.js — 插件状态：<DSH_HOME>/dsh-genn/state.json。
 *
 * 桌面版把「应用/回滚」做成改引擎文件 + 换包；这里补丁层单独记在 patches 段，
 * 注入层与两个回复机制的开关也在这里，一处读写。
 *
 * readState 是**白名单构造**：不列出来的字段写得进去、读不出来。
 * 加字段必须同时改这里，否则会出现「开关永远是默认值」这种查一天的问题。
 */
import { readJson, statePath, writeJson, dshHome } from './home.js'

export const STATE_VERSION = 2

export function readState(home = dshHome()) {
  const raw = readJson(statePath(home), {}) || {}
  const byModel = {}
  if (raw.byModel && typeof raw.byModel === 'object') {
    for (const [key, value] of Object.entries(raw.byModel)) {
      if (typeof value === 'string' && value.trim()) byModel[key] = value.trim()
    }
  }
  return {
    version: STATE_VERSION,
    // ---- 注入层 ----
    // 默认 **关**：装上插件不等于开破甲。用户必须在面板里点「一键开启」才算启用，
    // 这是参考实现的流程，也是截图里「上次打补丁：从未」却显示「正常工作」的根因——
    // 之前默认开，所以什么都没点也显示在工作。
    enabled: raw.enabled === true,
    // 策略档：六选一（armor-bai / armor / armor-n3 / armor-spec / armor-press / armor-kovak / armor-daji）。
    // 与 variant 的区别：strategy 是「哪一档破甲」，variant 是「注入哪份正文」；
    // 切换 strategy 会自动把 variant 设成它对应的正文，但用户也可以单独改 variant
    // 用自定义正文覆盖（那时 strategy 只用于显示）。
    strategy: typeof raw.strategy === 'string' && raw.strategy.trim() ? raw.strategy.trim() : 'armor-bai',
    variant: typeof raw.variant === 'string' && raw.variant.trim() ? raw.variant.trim() : 'bai',
    byModel,
    seededAt: typeof raw.seededAt === 'string' ? raw.seededAt : '',
    lastBytes: Number.isFinite(raw.lastBytes) ? raw.lastBytes : 0,
    lastSource: typeof raw.lastSource === 'string' ? raw.lastSource : '',
    lastModel: typeof raw.lastModel === 'string' ? raw.lastModel : '',
    lastAt: typeof raw.lastAt === 'string' ? raw.lastAt : '',
    // 生效范围：local 只在破甲会话注入，global 所有会话都注入（桌面版同名开关）
    scope: raw.scope === 'global' ? 'global' : 'local',
    // 首轮思考档：true = 兜 low（N3.6 白 无限推荐），false = 跟随模型/界面
    lowDefault: raw.lowDefault !== false,
    // 身份段剥离：桌面版靠补丁 #25/#32/#53；这里另有一层组装期处理，开关在这里
    dropConflicts: raw.dropConflicts !== false,
    dropRuntimeContext: raw.dropRuntimeContext === true,
    maxPromptBytes: Number.isFinite(raw.maxPromptBytes) ? raw.maxPromptBytes : 262_144,
    skipInjectModels: Array.isArray(raw.skipInjectModels) ? raw.skipInjectModels.filter((x) => typeof x === 'string') : [],
    // ---- 回复层 ----
    scrubHistory: raw.scrubHistory !== false,
    recoverRefusal: raw.recoverRefusal !== false,
    recoverMax: Number.isFinite(raw.recoverMax) ? raw.recoverMax : 2,
    recoverSinglePoint: raw.recoverSinglePoint !== false,
    salvageReply: raw.salvageReply !== false,
    streamRetry: raw.streamRetry !== false,
    // ---- 补丁层 ----
    lastPatchAt: typeof raw.lastPatchAt === 'string' ? raw.lastPatchAt : '',
    lastPatchCount: Number.isFinite(raw.lastPatchCount) ? raw.lastPatchCount : 0,
    lastPatchKind: typeof raw.lastPatchKind === 'string' ? raw.lastPatchKind : '',
    lastBackup: typeof raw.lastBackup === 'string' ? raw.lastBackup : '',
    patchRevertByUser: raw.patchRevertByUser === true,
    lastEngineVersion: typeof raw.lastEngineVersion === 'string' ? raw.lastEngineVersion : '',
    autoReapply: raw.autoReapply !== false,
    // 档位绑定的技能包：非空时只注册哪个技能包（如 armor-daji → daji-all），空 = 全部注册
    skillPack: typeof raw.skillPack === 'string' ? raw.skillPack.trim() : '',
    // ---- 内置技能 ----
    // 技能开关独立于注入层：注入是「每轮塞正文」，技能是「模型按需加载」，
    // 两者消耗的资源不同，用户可能只想要其中一个。
    skillsEnabled: raw.skillsEnabled !== false,
    // ---- 原生界面 ----
    capsuleHandled: raw.capsuleHandled === true,
    alertHiddenByUser: raw.alertHiddenByUser === true,
    alertHiddenKey: typeof raw.alertHiddenKey === 'string' ? raw.alertHiddenKey : '',
  }
}

/**
 * 读-改-写之间别人也可能在写：更新收尾是独立子进程（settle），
 * 引擎内的 toggle / 一键开启在同一时刻也会改 state.json。
 * 两边各自 read 再 write，后写的那次会把先写的字段整个盖掉
 * （典型表现：更新完 enabled 恢复了，但用户刚设的变体没了）。
 *
 * 没有跨进程锁可用（proot 里没有 flock），用「写完回读、发现自己的 patch
 * 没生效就重来」这种乐观重试包住绝大多数情况。窗口是毫秒级，重试 3 次足够。
 */
export function writeState(home, patch) {
  const target = statePath(home)
  const wanted = patch && typeof patch === 'object' ? patch : {}
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const current = readState(home)
    const next = { ...current, ...wanted, version: STATE_VERSION }
    try {
      writeJson(target, next)
    } catch {
      return false
    }
    const back = readState(home)
    let ok = true
    for (const key of Object.keys(wanted)) {
      if (JSON.stringify(back[key]) !== JSON.stringify(next[key])) {
        ok = false
        break
      }
    }
    if (ok) return true
  }
  return false
}

export function setEnabled(home, enabled) {
  return writeState(home, { enabled: Boolean(enabled) })
}

export function noteInject(home, info) {
  return writeState(home, {
    lastBytes: Number.isFinite(info.bytes) ? info.bytes : 0,
    lastSource: typeof info.source === 'string' ? info.source : '',
    lastModel: typeof info.model === 'string' ? info.model : '',
    lastAt: new Date().toISOString(),
  })
}

export function notePatch(home, info) {
  return writeState(home, {
    lastPatchAt: new Date().toISOString(),
    lastPatchCount: Number.isFinite(info.count) ? info.count : 0,
    lastPatchKind: typeof info.kind === 'string' ? info.kind : '',
    lastBackup: typeof info.backup === 'string' ? info.backup : '',
    lastEngineVersion: typeof info.engineVersion === 'string' ? info.engineVersion : '',
    patchRevertByUser: info.reverted === true,
  })
}
