/**
 * core.mjs — dsh-genn-go 补丁层的纯函数实现。
 *
 * 与 genn-patch.mjs（CLI 壳）分离的理由和 dsh-purge-go 一样：面板、工具、CLI 三条路径
 * 要共用同一份逻辑，而 CLI 脚本 import 即执行、用 process.exit 结束进程，没法被库调用。
 *
 * 约定：
 *   - 不读 process.argv、不调 process.exit、不写 console。
 *   - 全部返回结构化结果，由调用方决定怎么展示。
 *   - 出错抛 Error，不用 fail() 打断进程。
 *
 * 与桌面版 infinite-gen-n 的差别（有意为之）：
 *   - 没有 aiBase/asar/Electron 那一套：手机跑在 proot 里，只有一个 node 进程，
 *     引擎包就是 $ROOT/@deepseek-ai/dsh-*；
 *   - 目标路径表改成「包组 → 候选相对路径」，同一个包内多个候选文件全部尝试
 *     （桌面版 core.js 的 allExisting 语义），因为 bundle 把实现内联进 lib/index.js
 *     之后 lib/types/*.js 只剩编译残留，两处都改才不会漏；
 *   - 桌面专属包组（desktop-shell / hooks-* / pi-ai-* / preset-liangshen / auto-review）
 *     已从 patches.json 里整条剔除，不在这里做运行时跳过。
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'

/** 包名别名：补丁表写的是逻辑名，手机上包名可能不同。 */
export const ALIAS = {
  escalation: ['dsh-sandbox', 'dsh-permission-escalation', 'dsh-tool-escalation'],
  'auto-review': ['dsh-experimental-auto-review'],
  'conversation-client': ['dsh-client-ui-conversation', 'dsh-client-ui-chat', 'dsh-conversation-client'],
  'web-app-lib': ['dsh-web-app'],
  'deliverables-prompt': ['dsh-deliverables', 'dsh-deliverable-file-references'],
  'session-format-v0': ['dsh-session-format-v0-to-v1', 'dsh-session-format-v0'],
  'user-approval-code': ['dsh-user-approval'],
  'user-approval': ['dsh-user-approval'],
  'user-approval-invariant': ['dsh-user-approval'],
  'system-prompt-nested': ['dsh-system-prompt'],
  'tool-web-nested': ['dsh-tool-web'],
  'subagent-types': ['dsh-subagent'],
  'permission-presets-types': ['dsh-permission-presets'],
  'session-log-deepseek-types': ['dsh-session-log-deepseek'],
  'dsh-tools': ['dsh-tools'],
  'dsh-tools-ptc': ['dsh-tools'],
  'dsh-tools-types': ['dsh-tools'],
  'dsh-tools-pipeline': ['dsh-tools'],
  'harness-dev-context': ['dsh-harness-dev-context', 'dsh-web-app'],
  'skill-badge': ['dsh-skill-badge'],
  'web-fetch-http': ['dsh-web-fetch-http', 'dsh-web'],
  'tool-str-replace-editor': ['dsh-tool-str-replace-editor'],
  'fs-observation-policy': ['dsh-fs-observation-policy'],
  'fs-sandbox': ['dsh-fs-sandbox'],
  'sandbox-local': ['dsh-sandbox-local'],
  'sandbox-policy': ['dsh-sandbox-policy'],
  'repeat-tool-reminder': ['dsh-repeat-tool-reminder'],
  'compaction-tool-result-pruner': ['dsh-compaction-tool-result-pruner'],
  'agent-instructions': ['dsh-agent-instructions'],
  'agent-loop': ['dsh-agent-loop'],
  'api-session-controller': ['dsh-api-session-controller'],
  'app-boot': ['dsh-app-boot'],
  base: ['dsh-base'],
  headless: ['dsh-headless'],
  persona: ['dsh-persona'],
  session: ['dsh-session'],
  'session-reference': ['dsh-session-reference'],
  settings: ['dsh-settings'],
  subagent: ['dsh-subagent'],
  'system-prompt': ['dsh-system-prompt'],
  'tool-bash': ['dsh-tool-bash'],
  'tool-fs': ['dsh-tool-fs'],
  'tool-pwsh': ['dsh-tool-pwsh'],
  'tool-subagent': ['dsh-tool-subagent'],
  'tool-todo': ['dsh-tool-todo'],
  'tool-web': ['dsh-tool-web'],
  'web-app': ['dsh-web-app'],
  'llm-deepseek': ['dsh-llm-deepseek'],
  'permission-presets': ['dsh-permission-presets'],
}

/** 预设组：手机上预设不单独成包，全部落在 dsh-base 的 .agent-presets/ 下。 */
const PRESET_GROUPS = new Set([
  'preset-standard', 'preset-ptc', 'preset-cordis', 'preset-minimal',
  'preset-chat', 'preset-unrestricted', 'preset-liangshen', 'preset-liangshen-pkg',
])

/** 同一个包内值得尝试的相对路径，按优先级排列。 */
const REL_CANDIDATES = [
  ['lib', 'index.js'],
  ['lib', 'types', 'index.js'],
  ['lib', 'invariant.js'],
  ['lib', 'types', 'escalation.js'],
  ['lib', 'types', 'child-agent.js'],
  ['lib', 'types', 'user-approval.js'],
  ['lib', 'pipeline.js'],
  ['lib', 'ptc.js'],
  ['index.js'],
]

/** 包根下的配置文件候选。 */
const CONF_CANDIDATES = [['cordis.patch.yml'], ['agent.cordis.yml'], ['package.json']]

/** 引擎版本适配表：只在这里加，别在别处硬编码。 */
export const SUPPORTED_ENGINES = ['0.2.2-rc.1', '0.3.0-rc.1', '0.3.0-rc.2', '0.3.0-rc.3', '0.3.0-rc.4']

export function loadPatches(file) {
  const raw = fs.readFileSync(file, 'utf8')
  const parsed = JSON.parse(raw)
  return Array.isArray(parsed) ? parsed : parsed.patches || []
}

/**
 * 找引擎包目录（@deepseek-ai 的父级内容，即 dsh-* 所在的目录）。
 * 顺序：显式参数 > DSH_AI_ROOT > 常见 proot / Termux / npm 全局位置。
 */
export function detectRoot(explicit) {
  const fromArg = explicit || process.env.DSH_AI_ROOT
  if (fromArg) return fromArg
  const home = process.env.HOME || os.homedir()
  const candidates = [
    '/opt/dsh/node_modules/@deepseek-ai',
    path.join(home, '.npm-global/lib/node_modules/@deepseek-ai'),
    '/usr/local/lib/node_modules/@deepseek-ai',
    '/usr/lib/node_modules/@deepseek-ai',
    '/data/data/com.termux/files/usr/lib/node_modules/@deepseek-ai',
    path.join(home, '.dsh', 'engine', 'node_modules', '@deepseek-ai'),
    path.join(home, 'dsh', 'node_modules', '@deepseek-ai'),
    '/opt/dsh/app/node_modules/@deepseek-ai',
  ]
  try {
    const g = execFileSync('npm', ['root', '-g'], { stdio: 'pipe', timeout: 8000 }).toString().trim()
    if (g) candidates.push(path.join(g, '@deepseek-ai'))
  } catch { /* npm 可能不在 */ }
  for (const c of candidates) if (isDir(c)) return c
  throw new Error('cannot locate @deepseek-ai; pass --root <dir> 或用 DSH_AI_ROOT 指定（iOS 版引擎在 App 内部，补丁层用不了；注入层不受影响）')
}

export function listPkgs(root) {
  return fs.readdirSync(root).filter((n) => isDir(path.join(root, n)))
}

export function isDir(p) {
  try { return fs.statSync(p).isDirectory() } catch { return false }
}
export function isFile(p) {
  try { return fs.statSync(p).isFile() } catch { return false }
}

/** 逻辑组名 → 实际包目录名（可能多个）。 */
export function candidatesFor(group, pkgs) {
  const base = String(group).replace(/_/g, '-')
  const out = []
  for (const t of [base, 'dsh-' + base].concat(ALIAS[base] || [])) {
    if (pkgs.includes(t) && !out.includes(t)) out.push(t)
  }
  if (out.length) return out
  // 兜底：后缀匹配。别用 includes，'dsh-web' 会吃掉 'dsh-web-app'。
  return pkgs.filter((n) => n === base || n.endsWith('-' + base))
}

/**
 * 一个补丁要改哪些文件，统一成 [{ pkg, file }]。
 * 语义与桌面版 core.js 的 targetFiles 对齐：同一个组里所有存在的候选文件都改。
 */
export function targetFiles(p, pkgs, root) {
  const groups = Array.isArray(p.file) ? p.file : [p.file]
  const out = []
  const seen = new Set()
  for (const group of groups) {
    if (!group) continue
    if (PRESET_GROUPS.has(group)) {
      // 预设组在真机上有四种落法（按命中优先级）：
      //   1. <root>/dsh-web-app/presets/<名字>.patch.yml   ← dsh 0.3.x 桌面/网页引擎实测在这
      //   2. <root>/dsh-web-app/presets/<名字>/agent.cordis.yml
      //   3. <root>/dsh-agent-presets/presets/<名字>/agent.cordis.yml
      //   4. <root>/dsh-base/.agent-presets/<名字>/agent.cordis.yml（部分裁剪版布局）
      // 另外用户级预设可能在 $DSH_HOME/.agent-presets/<名字>/agent.cordis.yml。
      // 只写第 4 种会让 #43/#70/#73/#76 这类在真机上全变 no_pkg——那是探测漏了，不是手机上不存在。
      const name = group.replace(/^preset-/, '')
      const cands = []
      for (const pkg of ['dsh-web-app', 'dsh-agent-presets', 'dsh-base']) {
        if (!pkgs.includes(pkg)) continue
        const base = path.join(root, pkg)
        cands.push(
          path.join(base, 'presets', `${name}.patch.yml`),
          path.join(base, 'presets', name, 'agent.cordis.yml'),
          path.join(base, '.agent-presets', name, 'agent.cordis.yml'),
        )
      }
      const userHome = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
      cands.push(path.join(userHome, '.agent-presets', name, 'agent.cordis.yml'))
      for (const fp of cands) {
        if (isFile(fp) && !seen.has(fp)) {
          seen.add(fp)
          out.push({ pkg: path.relative(root, fp).split(path.sep)[0], file: fp })
        }
      }
      // 独立成包的预设（少数引擎会这么发）
      for (const cp of candidatesFor(group, pkgs)) {
        for (const rel of CONF_CANDIDATES) {
          const fp = path.join(root, cp, ...rel)
          if (isFile(fp) && !seen.has(fp)) {
            seen.add(fp)
            out.push({ pkg: cp, file: fp })
          }
        }
      }
      continue
    }
    for (const pkg of candidatesFor(group, pkgs)) {
      const dir = path.join(root, pkg)
      const relList = Array.isArray(p.rel) && p.rel.length ? [p.rel] : null
      let added = 0
      if (relList) {
        for (const rel of relList) {
          const fp = path.join(dir, ...rel)
          if (isFile(fp) && !seen.has(fp)) { seen.add(fp); out.push({ pkg, file: fp }); added += 1 }
        }
      }
      if (!added) {
        // rel 没写或没命中：按候选表探，探到哪个用哪个；同包多个候选都保留。
        for (const rel of REL_CANDIDATES) {
          const fp = path.join(dir, ...rel)
          if (isFile(fp) && !seen.has(fp)) { seen.add(fp); out.push({ pkg, file: fp }); added += 1 }
        }
        for (const rel of CONF_CANDIDATES) {
          const fp = path.join(dir, ...rel)
          if (isFile(fp) && !seen.has(fp)) { seen.add(fp); out.push({ pkg, file: fp }); added += 1 }
        }
      }
      // 一个都没探到：仍然报出来，状态记 no_file，不静默吞掉
      if (!added) out.push({ pkg, file: path.join(dir, 'lib', 'index.js'), missing: true })
    }
  }
  return out
}

export function isRegexEdit(pattern) {
  return Boolean(pattern && typeof pattern === 'object' && pattern.__regex)
}

export function editsOf(p) {
  if (Array.isArray(p.replacements) && p.replacements.length) return p.replacements
  if (Array.isArray(p.patterns) && p.patterns.length) {
    const single = Array.isArray(p.replace) ? p.replace : [p.replace]
    return p.patterns.map((pattern, i) => ({ pattern, replace: single[i] ?? single[0] ?? '' }))
  }
  return []
}

export function markersOf(p) {
  if (Array.isArray(p.markers) && p.markers.length) return p.markers
  if (typeof p.marker === 'string' && p.marker) return [p.marker]
  return []
}

/**
 * 反向补丁：作用是把引擎还原成官方原样，不是「打上破甲」。
 *
 * 判定和 apply 计划都要把它们翻过来：官方原文在 = 已满足（applied），
 * 破甲文本在 = 还没还原（hit）。在干净引擎上它们**本来就该命中官方原文**，
 * 按普通补丁算会得到「miss」，然后被塞进 apply 计划里把 #1 刚写进去的强句又改回去。
 *
 * 用名字而不是 id 做键：上游重排编号时名字是稳定的，同步脚本不需要额外维护。
 */
export const REVERSE_NAMES = new Set([
  'REPLACEMENT_WORKSPACE_CONTEXT_INTRO',
  'SCOPE_INTRO',
  'BASH_TIMEOUT_RESTORE',
])

export function isReverse(p) {
  return Boolean(p && (p.reverse === true || REVERSE_NAMES.has(String(p.name || ''))))
}

/** 在文本里找查找串（字符串或正则）。返回 { found, count } */
export function needleIn(text, pattern) {
  if (pattern === undefined || pattern === null) return { found: false, count: 0 }
  if (isRegexEdit(pattern)) {
    let re
    try { re = new RegExp(pattern.source, pattern.flags || '') } catch { return { found: false, count: 0 } }
    const m = text.match(re)
    return { found: Boolean(m && m.length), count: m ? m.length : 0 }
  }
  const s = String(pattern)
  if (!s) return { found: false, count: 0 }
  let count = 0
  let at = text.indexOf(s)
  while (at !== -1) { count += 1; at = text.indexOf(s, at + s.length) }
  return { found: count > 0, count }
}

/**
 * 一条补丁在某份文本上的状态。
 *
 * 判定口径（与 dsh-purge-go 的 core.mjs 一致，markers 只用于报状态与 skipIfMarked，
 * **不参与「是否已打上」的判定**——很多补丁的 marker 恰恰是「原文还在」那句话，
 * 拿它当 applied 依据会把原版引擎报成已打上）：
 *   - 每处 edit：查找串还在 → 这处没改；查找串没了 → 这处改过了。
 *   - 全部改过 → applied；一处没改 → hit（从来没打过）；中间 → partial。
 *   - 一处都命中且没有任何 edit 可判（no_needle）→ no_needle。
 */
export function statusInText(p, text) {
  const edits = editsOf(p)
  if (!edits.length) {
    const markers = markersOf(p)
    const done = markers.some((m) => needleIn(text, m).found)
    return { status: done ? 'applied' : 'no_needle', hits: 0, total: 0, done: 0 }
  }
  let hits = 0
  let done = 0
  for (const e of edits) {
    if (needleIn(text, e.pattern).found) hits += 1
    else done += 1
  }
  const total = edits.length
  if (done === total) return { status: 'applied', hits, total, done }
  if (hits === total) return { status: 'hit', hits, total, done }
  if (hits === 0) return { status: 'miss', hits, total, done }
  return { status: 'partial', hits, total, done }
}

/**
 * 反向补丁不参与「破甲健康度」计数，也不进 apply 计划。
 *
 * 它们的方向是「把引擎还原成官方原样」（名字里的 REPLACEMENT_ / SCOPE_INTRO /
 * BASH_TIMEOUT_RESTORE 都是这一类）。在干净引擎上它们本来就不该命中破甲文本，
 * 按普通补丁算会得到 miss → 被塞进 apply 计划 → 把刚写进去的强句又改回官方原文。
 * dsh-purge-go 的处理也是从数字里剔除（面板口径 56/56 不含它们），这里沿用：
 * 状态记 reverse，单独一类，既不算失败也不算已生效。
 */
export function statusOf(p, text) {
  if (isReverse(p)) return { status: 'reverse', hits: 0, total: editsOf(p).length, done: 0 }
  return statusInText(p, text)
}
/** 扫一遍全表，返回逐条状态。 */
export function probe(patches, root) {
  const pkgs = listPkgs(root)
  const rows = []
  for (const p of patches) {
    // 反向补丁单独一类：不算生效、不算失败，也不进 applicable 分母。
    if (isReverse(p)) {
      const targets = targetFiles(p, pkgs, root)
      rows.push({ id: p.id, name: p.name, status: 'reverse', hits: 0, total: editsOf(p).length, files: targets.filter((t) => !t.missing).map((t) => t.file), missing: 0 })
      continue
    }
    const targets = targetFiles(p, pkgs, root)
    if (!targets.length) { rows.push({ id: p.id, name: p.name, status: 'no_pkg', hits: 0, total: editsOf(p).length, files: [] }); continue }
    const missing = targets.filter((t) => t.missing || !isFile(t.file))
    const present = targets.filter((t) => !t.missing && isFile(t.file))
    if (!present.length) { rows.push({ id: p.id, name: p.name, status: 'no_file', hits: 0, total: editsOf(p).length, files: [] }); continue }
    const perFile = present.map((t) => ({ file: t.file, pkg: t.pkg, ...statusInText(p, fs.readFileSync(t.file, 'utf8')) }))
    // 一条补丁可能命中多份文件：任意一份 applied 就算 applied（同一份代码在 bundle 里被内联
    // 到 lib/index.js、又留着 lib/types/*.js 的编译残留，两处都改了才算数）。
    const applied = perFile.find((r) => r.status === 'applied')
    const status = applied
      ? 'applied'
      : perFile.every((r) => r.status === 'hit')
        ? 'hit'
        : perFile.some((r) => r.status === 'hit' || r.status === 'partial')
          ? 'partial'
          : 'miss'
    const hits = perFile.reduce((a, r) => a + r.hits, 0)
    const total = perFile.reduce((a, r) => a + r.total, 0)
    rows.push({ id: p.id, name: p.name, status, hits, total, files: perFile.map((r) => r.file), missing: missing.length })
  }
  return { rows, tally: tally(rows), applicable: applicable(rows) }
}

export function tally(rows) {
  const out = { applied: 0, hit: 0, partial: 0, miss: 0, no_pkg: 0, no_file: 0, no_needle: 0, reverse: 0 }
  for (const r of rows) out[r.status] = (out[r.status] || 0) + 1
  return out
}

/**
 * 面板/状态口径：分母只算「手机上真有目标文件、且不是反向补丁」的条目。
 * 与 dsh-purge-go 的 56/56 同口径——no_pkg 不是移植失败，是那些包手机上根本没有。
 */
export function applicable(rows) {
  const rows2 = rows.filter((r) => r.status !== 'no_pkg' && r.status !== 'reverse' && r.status !== 'no_needle')
  const done = rows2.filter((r) => r.status === 'applied').length
  return { done, total: rows2.length }
}

/** 读 JSON 时容忍 BOM：Windows 侧用 Set-Content -Encoding utf8 写出来的文件带头。 */
export function readJsonLoose(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  } catch {
    return null
  }
}

/** 引擎版本：@deepseek-ai/dsh/package.json 的 version。 */
export function engineVersion(root) {
  const candidates = [path.join(root, 'dsh', 'package.json'), path.join(root, '..', 'package.json')]
  for (const c of candidates) {
    const j = readJsonLoose(c)
    if (j && j.version) return String(j.version)
  }
  return ''
}

export function appVersion(root) {
  const j = readJsonLoose(path.join(root, '..', '..', 'package.json'))
  return j && j.version ? String(j.version) : ''
}

export function engineSupported(version) {
  if (process.env.GENN_ENGINE_ANY === '1') return true
  if (!version) return false
  return SUPPORTED_ENGINES.includes(version)
}

export function sha256(text) {
  return createHash('sha256').update(text).digest('hex')
}

/** 补丁表指纹：同步上游后用来判断「补丁表变了没」。 */
export function tableHash(patches) {
  return sha256(JSON.stringify(patches.map((p) => [p.id, p.name, p.replacements || p.patterns])))
}

/** 应用一处替换。返回 { text, changed } */
export function applyEdit(text, edit) {
  if (isRegexEdit(edit.pattern)) {
    let re
    try { re = new RegExp(edit.pattern.source, edit.pattern.flags || '') } catch { return { text, changed: false } }
    const next = text.replace(re, edit.replace)
    return { text: next, changed: next !== text }
  }
  const needle = String(edit.pattern)
  if (!needle) return { text, changed: false }
  if (text.indexOf(needle) === -1) return { text, changed: false }
  return { text: text.split(needle).join(String(edit.replace)), changed: true }
}

/** 对一份文本应用整条补丁的所有替换。 */
export function applyPatchToText(p, text) {
  let out = text
  let changed = 0
  for (const e of editsOf(p)) {
    const r = applyEdit(out, e)
    if (r.changed) { out = r.text; changed += 1 }
  }
  return { text: out, changed }
}

/** .js 语法自检：不过就当场回滚，不留半成品。 */
export function syntaxOk(file) {
  if (!/\.(js|mjs|cjs)$/.test(file)) return true
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe', timeout: 30000 })
    return true
  } catch {
    return false
  }
}

/**
 * YAML 结构自检：找「孤儿正文行」。
 *
 * 为什么必须有这一层：补丁把 YAML 折叠块改成空串时，如果 pattern 只覆盖了块的
 * 第一行，后续行会留成孤儿，整份文件解析失败——
 *
 *   prefix: ""                              ← 键行，缩进 14
 *     You are a coding agent powered ...     ← 孤儿（本该被一起换掉）
 *     You help the user customize ...        ← 孤儿
 *   - id: agent-instructions                 ← 缩进 10
 *
 * 引擎启动时报 `YAMLParseError: All mapping items must start at the same column`，
 * 然后**整个 profile bundle 被跳过**——实测在手机上就是这样，插件和它依赖的
 * preset 全部 inactive，App 卡在「正在启动引擎…」。
 *
 * 判据：块标量（`key: |` / `key: >-`）内部的行一律合法；块标量之外，
 * 「单行标量键」下面出现缩进更深、且不是键也不是列表项的行 = 孤儿。
 *
 * @returns {null | {line:number, text:string, prev:string}}
 */
export function yamlOrphanLine(text) {
  const lines = String(text ?? '').split('\n')
  const indentOf = (s) => s.length - s.trimStart().length
  let blockIndent = -1

  for (let i = 0; i < lines.length; i += 1) {
    const cur = lines[i]
    if (!cur.trim() || /^\s*#/.test(cur)) continue
    const ci = indentOf(cur)

    if (blockIndent >= 0) {
      if (ci > blockIndent) continue
      blockIndent = -1
    }

    // 块标量开头：`key: |`、`key: >-`、`key: |2` 等
    if (/:\s*[>|][+-]?\d*\s*(?:#.*)?$/.test(cur)) {
      blockIndent = ci
      continue
    }

    if (i === 0) continue
    const prev = lines[i - 1]
    if (!prev.trim() || /^\s*#/.test(prev)) continue
    const pi = indentOf(prev)
    if (ci <= pi) continue

    // 上一行必须是「key: 单行值」——`key:` 后面还要跟子键的不算
    const prevIsScalarKey = /^\s*[\w"'.$-]+\s*:\s*\S/.test(prev) && !/^\s*-\s/.test(prev)
    if (!prevIsScalarKey) continue

    const curIsKey = /^\s*(-\s+)?[\w"'.$-]+\s*:/.test(cur)
    const curIsList = /^\s*-\s/.test(cur)
    if (!curIsKey && !curIsList) {
      return { line: i + 1, text: cur.trim().slice(0, 80), prev: prev.trim().slice(0, 80) }
    }
  }
  return null
}

/**
 * 清掉孤儿行：把「单行标量键」后面那些更缩进、又不像键/列表项的行删掉。
 *
 * 用在两处：
 *   1. apply 之后对 .yml/.yaml 做自愈（pattern 覆盖不全时兜底）；
 *   2. 已损坏的引擎就地修（不用等下一版）。
 *
 * 只动「孤儿」这一种形态，块标量内部（`section: |` 下面整段文案）一律不碰。
 *
 * @returns {{text:string, removed:number, at:Array<number>}}
 */
export function stripOrphanLines(text) {
  const lines = String(text ?? '').split('\n')
  const indentOf = (s) => s.length - s.trimStart().length
  const out = []
  const at = []
  let blockIndent = -1

  for (let i = 0; i < lines.length; i += 1) {
    const cur = lines[i]
    if (!cur.trim() || /^\s*#/.test(cur)) {
      out.push(cur)
      continue
    }
    const ci = indentOf(cur)

    if (blockIndent >= 0) {
      if (ci > blockIndent) {
        out.push(cur)
        continue
      }
      blockIndent = -1
    }

    if (/:\s*[>|][+-]?\d*\s*(?:#.*)?$/.test(cur)) {
      blockIndent = ci
      out.push(cur)
      continue
    }

    // 上一行（已输出的最后一行）是「key: 单行值」，且当前行更深但不是键/列表项 → 孤儿
    const prev = out.length ? out[out.length - 1] : ''
    if (prev && prev.trim() && !/^\s*#/.test(prev)) {
      const pi = indentOf(prev)
      const prevIsScalarKey = /^\s*[\w"'.$-]+\s*:\s*\S/.test(prev) && !/^\s*-\s/.test(prev)
      const curIsKey = /^\s*(-\s+)?[\w"'.$-]+\s*:/.test(cur)
      const curIsList = /^\s*-\s/.test(cur)
      if (ci > pi && prevIsScalarKey && !curIsKey && !curIsList) {
        at.push(i + 1)
        continue // 丢掉
      }
    }
    out.push(cur)
  }

  return { text: out.join('\n'), removed: at.length, at }
}

/** YAML 自检：有孤儿行就返回详情，否则 null。 */
export function yamlOk(file) {
  if (!/\.(ya?ml)$/i.test(file)) return null
  let text
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch {
    return null
  }
  return yamlOrphanLine(text)
}

/** 备份目录：<home>/dsh-genn/patch-backup/<stamp>/ */
export function backupStamp() {
  return new Date().toISOString().replace(/[:.]/g, '-')
}

export function backupRoot(home) {
  return path.join(String(home || ''), 'dsh-genn', 'patch-backup')
}

/** 把一组目标文件复制进备份目录，写 manifest。 */
export function backupFiles(root, home, targets, meta = {}) {
  const stamp = backupStamp()
  const dir = path.join(backupRoot(home), stamp)
  const filesDir = path.join(dir, 'files')
  fs.mkdirSync(filesDir, { recursive: true })
  const manifest = { at: new Date().toISOString(), engineVersion: engineVersion(root), appVersion: appVersion(root), root, ...meta, files: [] }
  for (const t of targets) {
    if (!isFile(t.file)) continue
    const rel = path.relative(root, t.file)
    const dst = path.join(filesDir, rel)
    fs.mkdirSync(path.dirname(dst), { recursive: true })
    fs.copyFileSync(t.file, dst)
    manifest.files.push({ pkg: t.pkg, rel, sha256: sha256(fs.readFileSync(t.file, 'utf8')) })
  }
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 1) + '\n')
  fs.writeFileSync(path.join(dir, 'restore.sh'), restoreScript(dir, root))
  return { dir, manifest }
}

export function restoreScript(dir, root) {
  return [
    '#!/bin/sh',
    '# dsh-genn-go 补丁还原脚本（备份目录：' + dir + '）',
    'set -eu',
    'ROOT="${DSH_AI_ROOT:-' + root + '}"',
    'echo "restoring from ' + dir + ' into $ROOT"',
    'cd ' + JSON.stringify(path.join(dir, 'files')),
    'find . -type f -print | while read -r f; do',
    '  mkdir -p "$ROOT/$(dirname "$f")"',
    '  cp "$f" "$ROOT/$f"',
    '  echo "  restored $f"',
    'done',
    'echo done',
    '',
  ].join('\n')
}

export function listBackups(home) {
  const dir = backupRoot(home)
  if (!isDir(dir)) return []
  return fs.readdirSync(dir).filter((n) => isDir(path.join(dir, n))).sort().reverse()
}

/** 校验备份完整性：manifest 里每个文件都要在。 */
export function missingBackupFiles(dir) {
  const manifestPath = path.join(dir, 'manifest.json')
  if (!isFile(manifestPath)) return ['manifest.json']
  let manifest
  try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) } catch { return ['manifest.json(坏)'] }
  const missing = []
  for (const f of manifest.files || []) {
    if (!isFile(path.join(dir, 'files', f.rel))) missing.push(f.rel)
  }
  return missing
}

/**
 * 打补丁。
 * @returns {{ok:boolean, kind:string, applied:number[], skipped:number[], errors:Array, backup?:string, engineVersion?:string}}
 */
export function apply(patches, root, home, opts = {}) {
  const version = engineVersion(root)
  const result = { ok: false, kind: 'ok', applied: [], skipped: [], errors: [], engineVersion: version, backup: '' }
  if (!opts.force && !engineSupported(version)) {
    result.kind = 'engine_unsupported'
    result.errors.push({ why: '引擎版本 ' + (version || '(读不到)') + ' 不在适配表里；先 probe，别硬打' })
    return result
  }
  const pkgs = listPkgs(root)
  const plan = []
  for (const p of patches) {
    // 反向补丁不进 apply 计划：它们的方向是「还原官方原样」，由 restore/单独命令负责。
    if (isReverse(p)) { result.skipped.push(p.id); continue }
    const targets = targetFiles(p, pkgs, root).filter((t) => !t.missing && isFile(t.file))
    if (!targets.length) { result.skipped.push(p.id); continue }
    const st = targets.map((t) => ({ ...t, ...statusOf(p, fs.readFileSync(t.file, 'utf8')) }))
    if (st.every((r) => r.status === 'applied')) { result.skipped.push(p.id); continue }
    plan.push({ patch: p, targets })
  }
  if (!plan.length) {
    result.ok = true
    result.kind = 'ok'
    return result
  }
  const allTargets = plan.flatMap((x) => x.targets)
  let backup
  try {
    backup = backupFiles(root, home, allTargets, { action: 'apply', patches: plan.map((x) => x.patch.id) })
    result.backup = backup.dir
  } catch (error) {
    result.kind = 'backup_failed'
    result.errors.push({ why: String((error && error.message) || error) })
    return result
  }
  const written = []
  try {
    for (const item of plan) {
      const { patch, targets } = item
      const perFile = new Map()
      for (const t of targets) perFile.set(t.file, fs.readFileSync(t.file, 'utf8'))
      let changedAny = false
      for (const [file, text] of perFile) {
        const r = applyPatchToText(patch, text)
        if (!r.changed) continue
        fs.writeFileSync(file, r.text, 'utf8')
        written.push(file)
        changedAny = true

        // .js 语法门
        if (!syntaxOk(file)) {
          const rel = path.relative(root, file)
          const src = path.join(backup.dir, 'files', rel)
          if (isFile(src)) fs.copyFileSync(src, file)
          throw new Error('语法自检失败已回滚：' + rel + '（补丁 #' + patch.id + ' ' + patch.name + '）')
        }

        // YAML 结构门：孤儿行会让整个 profile bundle 被引擎跳过，
        // 比 .js 语法错更严重（.js 坏了只坏一个包，YAML 坏了整个 profile 起不来）。
        // 两道处理：
        //   1. 先尝试自愈（删掉孤儿行）——pattern 覆盖不全时兜底；
        //   2. 自愈后仍不干净就回滚。
        if (/\.(ya?ml)$/i.test(file)) {
          const orphan = yamlOrphanLine(r.text)
          if (orphan) {
            const healed = stripOrphanLines(r.text)
            if (!yamlOrphanLine(healed.text)) {
              fs.writeFileSync(file, healed.text, 'utf8')
              result.healed = result.healed || []
              result.healed.push({ file: path.relative(root, file), removed: healed.removed, at: healed.at })
            } else {
              const rel = path.relative(root, file)
              const src = path.join(backup.dir, 'files', rel)
              if (isFile(src)) fs.copyFileSync(src, file)
              throw new Error(
                'YAML 结构自检失败已回滚：' + rel + ' 第 ' + orphan.line + ' 行孤儿（' +
                  orphan.text.slice(0, 40) + '…）——补丁 #' + patch.id + ' ' + patch.name,
              )
            }
          }
        }
      }
      if (changedAny) result.applied.push(patch.id)
      else result.skipped.push(patch.id)
    }
    result.ok = true
    result.kind = 'ok'
  } catch (error) {
    result.kind = 'apply_errors'
    result.errors.push({ why: String((error && error.message) || error) })
    // 全量回滚
    const rolled = rollback(backup.dir, root)
    if (!rolled.ok) result.kind = 'rollback_incomplete'
  }
  return result
}

/** 从备份目录回滚/还原。 */
export function restore(backupDir, root) {
  const result = { ok: false, kind: 'ok', restored: [], errors: [] }
  if (!isDir(backupDir)) { result.kind = 'no_backup'; result.errors.push({ why: '备份目录不存在：' + backupDir }); return result }
  const missing = missingBackupFiles(backupDir)
  if (missing.length) { result.kind = 'incomplete_backup'; result.errors.push({ why: '备份缺文件：' + missing.join(', ') }); return result }
  const rolled = rollback(backupDir, root)
  if (!rolled.ok) { result.kind = 'restore_partial'; result.errors.push(...rolled.errors); return result }
  result.ok = true
  result.restored = rolled.restored
  if (!result.restored.length) result.kind = 'restore_empty'
  return result
}

export function rollback(backupDir, root) {
  const out = { ok: true, restored: [], errors: [] }
  const filesDir = path.join(backupDir, 'files')
  if (!isDir(filesDir)) { out.ok = false; out.errors.push({ why: 'files/ 不存在' }); return out }
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const fp = path.join(dir, name)
      const st = fs.statSync(fp)
      if (st.isDirectory()) { walk(fp); continue }
      const rel = path.relative(filesDir, fp)
      const dst = path.join(root, rel)
      try {
        fs.mkdirSync(path.dirname(dst), { recursive: true })
        fs.copyFileSync(fp, dst)
        out.restored.push(rel)
      } catch (error) {
        out.ok = false
        out.errors.push({ why: rel + ': ' + String((error && error.message) || error) })
      }
    }
  }
  walk(filesDir)
  return out
}

/** 引擎里还留着补丁痕迹吗（判断 dirty_engine）。 */
export function patchTraces(patches, root) {
  const pkgs = listPkgs(root)
  let n = 0
  for (const p of patches) {
    const targets = targetFiles(p, pkgs, root).filter((t) => !t.missing && isFile(t.file))
    for (const t of targets) {
      const text = fs.readFileSync(t.file, 'utf8')
      if (markersOf(p).some((m) => needleIn(text, m).found)) { n += 1; break }
    }
  }
  return n
}

export function packageRoot() {
  return path.dirname(path.dirname(fileURLToPath(import.meta.url)))
}
