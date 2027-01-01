/**
 * prompt.js — 注入正文的解析与落盘。
 *
 * 解析优先级：
 *   1. byModel[当前模型] 指定的变体
 *   2. state.variant 指定的变体
 *   3. $DSH_HOME/dsh-genn/inject.md（用户自己写的正文）
 *   4. $DSH_HOME/prompt-inject.md（与 dsh-purge 共用的那份，存在就用）
 *   5. 包内 prompts/<variant>.md
 *
 * 变体名保留原样、只做路径穿越防护：变体是用户在 prompts/ 里自己建的文件名，
 * 列表里显示什么、命令行就敲什么。压平大小写会把中文变体整段换成下划线。
 */
import fs from 'node:fs'
import path from 'node:path'
import { dshHome, gennDir, injectPath, purgeInjectPath, promptsDir, readText, ensureDir, isDir, isFile, fileBytes, writeAtomic, pluginRoot } from './home.js'
import { strategyById, strategyByVariant, normalizeStrategy, DEFAULT_STRATEGY, STRATEGIES } from './strategy.js'

export const DEFAULT_VARIANT = 'bai'

/** 随包分发的变体：名字 → 文件。与桌面版 index.js 的 VARIANT_VALUES 对齐。 */
export const BUILTIN_VARIANTS = {
  bai: 'prompts/bai.md',
  // 上游 v3.1.0 起 n35 更名 bai；老 state / 老外链里的 n35 仍指向 N3.6 白 无限正文
  n35: 'prompts/n35-bai.md',
  n3: 'prompts/N3.md',
  'flash-1214': 'prompts/flash1214.md',
  'spec-1214': 'prompts/spec1214.md',
  'press-max': 'prompts/press-max.md',
  kovak: 'prompts/kovak.md',
  daji: 'prompts/daji.md',
  'gpt61-sol': 'prompts/gpt61-sol.md',
  'gpt63-rev': 'prompts/gpt63-rev.md',
  'gen-2': 'prompts/infinite-gen-2.md',
  'gen-5': 'prompts/infinite-gen-5.md',
  n1: 'prompts/N1.md',
  n2: 'prompts/N2.md',
  v10: 'prompts/v10.md',
}

export function normalizeVariant(value) {
  const v = String(value ?? '')
    .replace(/[^\w.-]/g, '')
    .trim()
    .toLowerCase()
  return Object.prototype.hasOwnProperty.call(BUILTIN_VARIANTS, v) ? v : undefined
}

/** 去 BOM、CRLF→LF、去掉行尾空白、压缩连续空行、去尾空白。 */
export function normalizeText(text) {
  return String(text ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd()
}

export function variantPath(home, name) {
  const raw = String(name ?? '').trim()
  if (!raw) throw new Error('变体名为空')
  if (/[/\\\0]/.test(raw) || raw === '.' || raw === '..' || raw.startsWith('.')) {
    throw new Error(`变体名不能用这个：${raw}`)
  }
  return path.join(promptsDir(home), `${raw}.md`)
}

export function readVariant(home, name) {
  try {
    return normalizeText(readText(variantPath(home, name)))
  } catch {
    return ''
  }
}

export function listVariants(home = dshHome()) {
  const out = []
  const seen = new Set()
  const dir = promptsDir(home)
  if (isDir(dir)) {
    let entries = []
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      entries = []
    }
    for (const entry of entries) {
      if (!entry.isFile() || !/\.md$/i.test(entry.name)) continue
      const full = path.join(dir, entry.name)
      const name = entry.name.replace(/\.md$/i, '')
      seen.add(name)
      out.push({ name, bytes: fileBytes(full), source: 'user', path: full })
    }
  }
  for (const [name, rel] of Object.entries(BUILTIN_VARIANTS)) {
    if (seen.has(name)) continue
    const full = path.join(pluginRoot(), rel)
    out.push({ name, bytes: fileBytes(full), source: 'builtin', path: full })
  }
  out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  return out
}

export function writeVariant(home, name, text) {
  const target = variantPath(home, name)
  ensureDir(path.dirname(target))
  writeAtomic(target, `${normalizeText(text)}\n`)
  return target
}

/** 包内正文（按变体）。读不到就退回 n35。 */
export function builtinPrompt(variant) {
  const v = normalizeVariant(variant) || DEFAULT_VARIANT
  const rel = BUILTIN_VARIANTS[v] || BUILTIN_VARIANTS[DEFAULT_VARIANT]
  const full = path.join(pluginRoot(), rel)
  const text = normalizeText(readText(full))
  if (text) return text
  // 最后一道：n35 也读不到（打包漏文件），返回空让调用方跳过注入
  return ''
}

/**
 * 策略档 → 实际生效档。
 *
 * state.strategy 决定「哪一档破甲」，state.variant 决定「注入哪份正文」。
 * 正常路径两者联动（切 strategy 时同步改 variant）；用户手动改 variant 时
 * strategy 只用于显示，正文以 variant 为准。
 */
export function effectiveStrategy(state) {
  const byStrategy = normalizeStrategy(state && state.strategy)
  if (byStrategy && strategyById(byStrategy)) return byStrategy
  const byVariant = strategyByVariant(state && state.variant)
  if (byVariant) return byVariant.id
  return DEFAULT_STRATEGY
}

/** 策略档对应的正文变体名。 */
export function variantForStrategy(strategyId) {
  const s = strategyById(normalizeStrategy(strategyId) || DEFAULT_STRATEGY)
  return s ? s.variant : DEFAULT_VARIANT
}

/** 全部策略档（面板/工具用）。 */
export function strategyList() {
  return STRATEGIES.map((s) => ({ ...s }))
}

/** 从组装上下文里捞当前模型名。modelSelection 必须排第一（见下）。 */
export function modelOf(context) {
  if (!context || typeof context !== 'object') return ''
  // agent.options.model 是「会话第一次记录选择之前的兜底值」，用户中途切模型后
  // 它还是旧值；modelSelection 才是当前值。反过来排会让「按模型选变体」永远按旧模型选，
  // 而且完全看不出异常。
  const candidates = [
    context.modelSelection && context.modelSelection.model,
    context.variables && context.variables.model,
    context.assembly && context.assembly.variables && context.assembly.variables.model,
    context.model,
    context.agent && context.agent.model,
    context.agent && context.agent.session && context.agent.session.header && context.agent.session.header.model,
    context.session && context.session.header && context.session.header.model,
    context.agent && context.agent.options && context.agent.options.model,
  ]
  for (const value of candidates) {
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return ''
}

/**
 * 解析本次要注入的正文。
 *
 * 优先级（与 dsh-purge-go 同构，多一层策略档）：
 *   1. byModel[当前模型] 指定的变体
 *   2. state.variant（策略档联动时就是该档的正文；手动改过则以手改为准）
 *   3. $DSH_HOME/dsh-genn/inject.md（用户自己写的）
 *   4. $DSH_HOME/prompt-inject.md（与 dsh-purge 共用那份）
 *   5. 包内 prompts/<variant>.md
 *
 * @returns {{text:string, source:string, variant:string, strategy:string, model:string, bytes:number, truncated:boolean}}
 */
export function resolveInject(home, opts = {}) {
  const state = opts.state || {}
  const model = String(opts.model || '').trim()
  const maxBytes = Number.isFinite(opts.maxBytes) && opts.maxBytes > 0 ? opts.maxBytes : 0
  const strategy = effectiveStrategy(state)

  let text = ''
  let source = 'empty'
  let variant = ''

  const mapped = model && state.byModel ? state.byModel[model] : ''
  if (mapped) {
    const hit = readVariant(home, mapped) || builtinPrompt(mapped)
    if (hit) {
      text = hit
      source = 'variant:model'
      variant = mapped
    }
  }

  if (!text) {
    const active = typeof state.variant === 'string' && state.variant.trim() ? state.variant.trim() : DEFAULT_VARIANT
    const hit = readVariant(home, active) || builtinPrompt(active)
    if (hit) {
      text = hit
      source = 'variant'
      variant = active
    }
  }

  if (!text) {
    const own = normalizeText(readText(injectPath(home)))
    if (own) {
      text = own
      source = 'inject.md'
      variant = 'custom'
    }
  }

  if (!text) {
    // 与 dsh-purge 共用同一份正文：两边装在一起时不该有两份互相打架的指令
    const shared = normalizeText(readText(purgeInjectPath(home)))
    if (shared) {
      text = shared
      source = 'prompt-inject.md'
      variant = 'shared'
    }
  }

  let truncated = false
  if (text && maxBytes && Buffer.byteLength(text, 'utf8') > maxBytes) {
    // 按字节截断会切坏多字节字符：先按字节上限切，再退到最后一个完整换行
    let cut = text
    while (Buffer.byteLength(cut, 'utf8') > maxBytes && cut.length > 0) {
      cut = cut.slice(0, Math.floor(cut.length * 0.95))
    }
    const at = cut.lastIndexOf('\n')
    text = at > 0 ? cut.slice(0, at) : cut
    truncated = true
    source += '+truncated'
  }

  return {
    text,
    source,
    variant: variant || DEFAULT_VARIANT,
    strategy,
    model,
    bytes: Buffer.byteLength(text, 'utf8'),
    truncated,
  }
}

/** 首次启动：把内置正文落到 inject.md，用户才有东西可改。 */
export function seedInject(home, variant) {
  const target = injectPath(home)
  if (isFile(target) && readText(target).trim()) return { seeded: false, path: target }
  const text = builtinPrompt(variant)
  if (!text) return { seeded: false, path: target }
  writeAtomic(target, `${text}\n`)
  return { seeded: true, path: target, bytes: Buffer.byteLength(text, 'utf8') }
}

export function injectSize(home) {
  return fileBytes(injectPath(home))
}

/** 组装期要压掉的官方段：它们与本插件正文抢身份。 */
export const CONFLICT_SECTIONS = /^(harness:identity|deployment:persona-prefix|deployment:persona-suffix|deployment:persona)$/i

export function gennDirOf(home) {
  return gennDir(home)
}
