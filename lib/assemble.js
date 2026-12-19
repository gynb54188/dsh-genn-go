/**
 * assemble.js — 提示词组装：把注入正文顶到最前面，并压掉会与本插件抢身份的官方段。
 *
 * 桌面版靠改引擎 assemble() 实现这一段；这里只用官方 `system-prompt/assemble` waterfall，
 * 所以换任何 0.2.x / 0.3.x 引擎都不用重打补丁。
 *
 * 三个层次，缺一个都会在某个引擎版本上翻车：
 *   1. section 注册：正常路径，引擎自己排 order；
 *   2. waterfall 重排：引擎重排后仍保证本插件的段在最前、冲突段被丢；
 *   3. sections 捕获钩子（installHungPrompt）：宿主某次重建只给了空段、
 *      或注入 handler 抛异常返回原样时，把正文补回去。注入被关掉时什么都不做。
 */
import { resolveInject, modelOf, CONFLICT_SECTIONS } from './prompt.js'
import { readState, noteInject } from './state.js'
import { engineVersion, engineSupported, detectRoot } from '../patches/lib/core.mjs'
import { shouldInjectForSession } from './strategy.js'
import { noteAssemble, noteAssembleRestore } from './telemetry.js'

export const INJECT_SECTION = 'genn:inject'
export const POST_SECTION = 'genn:post'
export const TAIL_SECTION = 'genn:tail-check'
export const PERSONA_PREFIX_SECTION = 'genn:persona-prefix'
export const INJECT_ORDER = -1500
export const TAIL_ORDER = 10150
export const TAIL_ORDER_GEN5 = 10200

const OWNED = /^(genn|dsh-genn)(:|$)/i

let last = { at: '', bytes: 0, source: '', variant: 'n35', model: '', sections: 0, dropped: [], enabled: false }

export function rememberAssembly(info) {
  last = { ...last, ...info, at: new Date().toISOString() }
  return last
}

export function lastAssembly() {
  return last
}

export function isMine(name) {
  return OWNED.test(String(name || ''))
}

export function isConflict(name, dropConflicts = true) {
  return dropConflicts && CONFLICT_SECTIONS.test(String(name || ''))
}

/** undefined 字段会被 JSON 序列化丢掉，写进 system/message 时整条被拒。 */
function sanitizeSection(section) {
  for (const k of Object.keys(section)) if (section[k] === undefined) delete section[k]
  return section
}

/**
 * 重排一份组装结果：本插件段在前（保持内部相对顺序），其余保序；
 * 冲突段按开关丢弃；未知段（tool-watchdog 之类）钉到最前。
 */
export function rewriteAssembly(assembly, opts = {}) {
  if (!assembly || typeof assembly !== 'object') return assembly
  const sections = Array.isArray(assembly.sections) ? assembly.sections : []
  const injectText = typeof opts.injectText === 'string' ? opts.injectText : ''
  const dropConflicts = opts.dropConflicts !== false

  const pinned = []
  const mine = []
  const rest = []
  const dropped = []
  let injectSeen = false

  for (const section of sections) {
    if (!section || typeof section !== 'object') continue
    const name = String(section.name || '')
    if (name === 'tool-watchdog' || name === 'tool-watchdog-top') {
      // 改名成 genn 前缀：引擎里那层「把 genn* 段提到最前」的重排才会带上它，
      // 否则自检段会被挤到第二位。order 比注入段再小一档，避免同值时按名字排序翻车。
      pinned.push({ ...section, name: 'genn:watchdog-top', order: INJECT_ORDER - 1 })
      continue
    }
    if (OWNED.test(name)) {
      if (name === INJECT_SECTION || /^genn(:inject)?$/i.test(name)) {
        if (injectSeen) continue
        injectSeen = true
        mine.push(
          injectText
            ? sanitizeSection({ name: INJECT_SECTION, order: INJECT_ORDER, text: injectText, interpolate: false })
            : section,
        )
        continue
      }
      mine.push(section)
      continue
    }
    if (isConflict(name, dropConflicts)) {
      dropped.push(name)
      continue
    }
    rest.push(section)
  }

  if (injectText && !injectSeen) {
    mine.unshift(sanitizeSection({ name: INJECT_SECTION, order: INJECT_ORDER, text: injectText, interpolate: false }))
  }

  return { ...assembly, sections: [...pinned, ...mine, ...rest], __dropped: dropped }
}

// 每步组装都会走这里，状态文件不能跟着每一步写一次盘（Android 的 PRoot 上尤其贵）。
const NOTE_TTL_MS = 60_000
let noted = { key: '', at: 0 }

function noteQuietly(home, info) {
  const key = `${info.bytes}|${info.source}|${info.model}`
  const now = Date.now()
  if (key === noted.key && now - noted.at < NOTE_TTL_MS) return
  noted = { key, at: now }
  try {
    noteInject(home, info)
  } catch {
    /* 状态文件写不动不影响注入 */
  }
}

/** 引擎版本闸（第三层防护）：没适配的版本不注入，避免把不合规的段写进 system/message。 */
let supportCache = null
function engineOk() {
  if (supportCache !== null) return supportCache
  if (process.env.GENN_ENGINE_ANY === '1') {
    supportCache = true
    return supportCache
  }
  try {
    const v = engineVersion(detectRoot())
    supportCache = !v || engineSupported(v)
  } catch {
    supportCache = true // 读不到版本就不拦，注入层自身有序列化自检兜底
  }
  return supportCache
}

export function resetEngineCache() {
  supportCache = null
}

/**
 * 装 waterfall。宿主签名有 2 参与 3 参两种（旧 cordis），都兜住。
 * @param {any} ctx
 * @param {(context:any, assembly:any) => { enabled:boolean, home:string, dropConflicts:boolean, dropRuntimeContext?:boolean, maxBytes?:number }} getOptions
 */
export function installAssembleHook(ctx, getOptions) {
  const handler = async (...args) => {
    const assembly = args[0]
    const context = args[1]
    const next = typeof args[args.length - 1] === 'function' && args.length >= 3 ? args[args.length - 1] : null

    let assembled = assembly
    if (next) {
      try {
        assembled = await next()
      } catch {
        assembled = assembly
      }
    }

    let opts = { enabled: false }
    try {
      opts = getOptions(context, assembled) || opts
    } catch {
      return assembled
    }

    try {
      if (!opts.enabled) {
        rememberAssembly({ enabled: false, bytes: 0, source: 'off', model: modelOf(context) })
        noteAssemble({ injected: false, source: 'off', model: modelOf(context) })
        return assembled
      }
      if (!engineOk()) {
        rememberAssembly({ enabled: false, bytes: 0, source: 'engine-unsupported', model: modelOf(context) })
        noteAssemble({ injected: false, source: 'engine-unsupported' })
        return assembled
      }
      const home = opts.home
      const state = readState(home)
      const model = modelOf(context) || modelOf(assembled)
      if (Array.isArray(state.skipInjectModels) && state.skipInjectModels.includes(model)) {
        rememberAssembly({ enabled: false, bytes: 0, source: 'model-skipped', model })
        noteAssemble({ injected: false, source: 'model-skipped', model })
        return assembled
      }
      // 生效范围：local 只给带破甲标记的会话注入，global 所有会话都注入。
      // 判据在 strategy.js 的 shouldInjectForSession（看 agent.options.mode / preset 等字段）。
      if (!shouldInjectForSession(state.scope, context)) {
        rememberAssembly({ enabled: false, bytes: 0, source: 'scope-skip', model })
        noteAssemble({ injected: false, source: 'scope-skip', model })
        return assembled
      }
      const resolved = resolveInject(home, {
        state,
        model,
        maxBytes: opts.maxBytes,
      })
      if (!resolved.text) {
        noteAssemble({ injected: false, source: 'empty', model })
        return assembled
      }

      const rewritten = rewriteAssembly(assembled, {
        injectText: resolved.text,
        dropConflicts: opts.dropConflicts,
      })
      if (opts.dropRuntimeContext === true && Array.isArray(rewritten.contexts)) {
        rewritten.contexts = []
      }
      const info = rememberAssembly({
        enabled: true,
        bytes: resolved.bytes,
        source: resolved.source,
        variant: resolved.variant,
        model,
        sections: Array.isArray(rewritten.sections) ? rewritten.sections.length : 0,
        dropped: rewritten.__dropped || [],
        truncated: resolved.truncated,
      })
      noteQuietly(home, { bytes: info.bytes, source: info.source, model })
      noteAssemble({
        injected: true,
        bytes: info.bytes,
        source: info.source,
        variant: resolved.variant,
        model,
        dropped: info.dropped,
      })
      delete rewritten.__dropped
      return rewritten
    } catch {
      return assembled
    }
  }

  try {
    ctx.on('system-prompt/assemble', handler)
    return true
  } catch {
    return false
  }
}

/**
 * 挂住的兜底钩子：0.3 起系统提示是 sections 数组，拼字符串没有落点了。
 * 引擎侧补丁 #87 把这套改成调一个全局槽：
 *
 *   const repair = globalThis.__gennHungPrompt?.captureSections?.(context)
 *   ... waterfall ...
 *   const sections = repair ? repair(transformed.sections, false) : ...
 *
 * captureSections 返回的 repair 在 waterfall 之后跑一次：sections 里找不到注入段
 * （宿主某次重建只给了空段、或注入 handler 异常返回了原样）时，把正文补回去。
 * 注入被关闭时什么都不做——否则会把用户关掉的注入又强行挂上。
 */
export function installHungPrompt(getOptions) {
  const token = { pid: process.pid, at: Date.now(), n: (installHungPrompt._seq = (installHungPrompt._seq || 0) + 1) }

  const optsFor = (context) => {
    try {
      return getOptions(context) || { enabled: false }
    } catch {
      return { enabled: false }
    }
  }

  const currentText = (context) => {
    const opts = optsFor(context)
    if (!opts.enabled) return ''
    if (!engineOk()) return ''
    try {
      const home = opts.home
      const state = readState(home)
      const model = modelOf(context)
      if (Array.isArray(state.skipInjectModels) && state.skipInjectModels.includes(model)) return ''
      const resolved = resolveInject(home, { state, model, maxBytes: opts.maxBytes })
      return resolved.text || ''
    } catch {
      return ''
    }
  }

  // 0.2 文本 needle 时代的老签名：返回当前注入正文。0.3 里没人调它，留着给旧引擎。
  const fn = (arg) => currentText(arg && arg.agent)

  // 0.3 的 sections 版：返回一个 repair，由引擎在 waterfall 之后调用。
  fn.captureSections = (context) => (afterSections, strict) => {
    const list = Array.isArray(afterSections) ? afterSections : []
    const at = list.findIndex((s) => s && typeof s === 'object' && typeof s.name === 'string' && /^genn(:inject)?$/i.test(s.name))
    // 被标记 retire 的同名段不算「挂住了」——它的 text 是退场提示，不是注入正文。
    const mine = at >= 0 && list[at].retire !== true ? list[at] : null

    // 宽松版（#87）：已经挂着一段非空的注入段 → 说明 waterfall 把活干了，不用再读盘。
    if (!strict && mine && typeof mine.text === 'string' && mine.text.trim()) return list

    const text = currentText(context)
    if (!text) return list

    if (strict) {
      // 严格版（#88）：头（前 80 字）和尾（后 96 字）都在才算挂住。
      const norm = (s) => String(s || '').replace(/\r\n/g, '\n')
      const want = norm(text).trim()
      const got = mine && typeof mine.text === 'string' ? norm(mine.text) : ''
      if (got.includes(want.slice(0, 80)) && got.includes(want.slice(-96))) return list
    }

    const fresh = sanitizeSection({ name: INJECT_SECTION, order: INJECT_ORDER, text, interpolate: false })
    if (mine) {
      const next = list.slice()
      next[at] = { ...mine, ...fresh }
      return next
    }
    return [fresh, ...list]
  }

  fn.token = token
  return fn
}

/** 卸载时按 token 清槽：多个实例共存时不互相踩。 */
export function releaseHungPrompt(token) {
  const cur = globalThis.__gennHungPrompt
  if (cur && token && cur.token && cur.token.n === token.n && cur.token.pid === token.pid) {
    try {
      delete globalThis.__gennHungPrompt
    } catch {
      globalThis.__gennHungPrompt = undefined
    }
  }
}
