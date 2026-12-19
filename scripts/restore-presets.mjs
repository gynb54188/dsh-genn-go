/**
 * restore-presets.mjs — 把被补丁改坏的 preset YAML 从 .bak 恢复。
 *
 * 什么时候用：补丁把折叠块（`prefix: >-` + 缩进正文）只替换了首行，
 * 后续行成了孤儿，YAML 报 `All mapping items must start at the same column`，
 * 引擎启动时跳过整个 profile bundle。
 *
 * 用法：
 *   node scripts/restore-presets.mjs --root <@deepseek-ai 目录>
 *   node scripts/restore-presets.mjs --root ... --dry
 */
import fs from 'node:fs'
import path from 'node:path'

const argv = process.argv.slice(2)
const flag = (n) => {
  const i = argv.indexOf('--' + n)
  return i >= 0 ? argv[i + 1] : undefined
}
const DRY = argv.includes('--dry')
const ROOT = flag('root') || process.env.DSH_AI_ROOT || ''
if (!ROOT) {
  process.stderr.write('要给 --root（@deepseek-ai 目录）或设 DSH_AI_ROOT\n')
  process.exit(2)
}

const PRESETS = path.join(ROOT, 'dsh-web-app', 'presets')
if (!fs.existsSync(PRESETS)) {
  process.stderr.write('找不到 presets 目录：' + PRESETS + '\n')
  process.exit(2)
}

/**
 * 极简 YAML 结构自检：找「孤儿正文行」。
 *
 * 真正的坏法长这样（补丁把 `prefix: >-` 换成 `prefix: ""`，正文行留着）：
 *
 *   - id: persona
 *     name: '@deepseek-ai/dsh-persona'
 *     config:
 *       prefix: ""                              ← 键行，缩进 14
 *         You are a coding agent powered ...     ← 孤儿行，缩进 16
 *         You help the user customize ...        ← 孤儿行
 *   - id: agent-instructions                     ← 缩进 10
 *
 * 判据要点：**块标量（`key: |` / `key: >-`）内部的行一律合法**，哪怕缩进更深、
 * 内容像正文。所以要先跟踪「当前是否处在块标量里」——块标量的结束条件是
 * 出现缩进 <= 键行缩进的非空行。漏掉这一条会把 `section: |` 下面整段
 * plan-mode 文案全误判成孤儿（实测踩过）。
 *
 * 返回第一处命中的 {line, text}，没有就返回 null。
 */
function looksBroken(text) {
  const lines = text.split('\n')
  const indentOf = (s) => s.length - s.trimStart().length
  let blockIndent = -1 // >=0 表示正处在块标量内，值是键行的缩进

  for (let i = 0; i < lines.length; i += 1) {
    const cur = lines[i]
    if (!cur.trim() || /^\s*#/.test(cur)) continue
    const ci = indentOf(cur)

    if (blockIndent >= 0) {
      // 块标量内：缩进比键行深就是正文，继续
      if (ci > blockIndent) continue
      // 退到 <= 键行缩进 → 块标量结束，这一行要按普通行重新判
      blockIndent = -1
    }

    // 这一行是不是块标量的开头（`key: |`、`key: >-`、`key: |2` 等）
    if (/:\s*[>|][+-]?\d*\s*(?:#.*)?$/.test(cur)) {
      blockIndent = ci
      continue
    }

    if (i === 0) continue
    const prev = lines[i - 1]
    if (!prev.trim() || /^\s*#/.test(prev)) continue
    const pi = indentOf(prev)
    if (ci <= pi) continue

    // 上一行必须是「key: 值」形态（不是 `key:` 后面还要跟子键，也不是列表项开头）
    const prevIsScalarKey = /^\s*[\w"'-]+\s*:\s*\S/.test(prev) && !/^\s*-\s/.test(prev)
    if (!prevIsScalarKey) continue

    // 当前行不是新的键，也不是列表项 → 孤儿
    const curIsKey = /^\s*(-\s+)?[\w"'-]+\s*:/.test(cur)
    const curIsList = /^\s*-\s/.test(cur)
    if (!curIsKey && !curIsList) {
      return { line: i + 1, prev: prev.trim(), cur: cur.trim() }
    }
  }
  return null
}

const out = []
let restored = 0
for (const name of fs.readdirSync(PRESETS)) {
  if (!name.endsWith('.patch.yml')) continue
  const file = path.join(PRESETS, name)
  const bak = file + '.infinite-gen-n.bak'
  const text = fs.readFileSync(file, 'utf8')
  const broken = looksBroken(text)
  if (!broken) {
    out.push('  ok    ' + name)
    continue
  }
  if (!fs.existsSync(bak)) {
    out.push('  ✗     ' + name + ' 坏了但没备份（L' + broken.line + '）')
    continue
  }
  out.push('  ✗     ' + name + ' 坏在 L' + broken.line + '：' + broken.cur.slice(0, 60))
  if (!DRY) {
    fs.copyFileSync(bak, file)
    restored += 1
    out.push('        已从 .bak 恢复')
  }
}

process.stdout.write('presets 目录：' + PRESETS + '\n' + out.join('\n') + '\n')
process.stdout.write(DRY ? '\n--dry：没有改动\n' : '\n恢复 ' + restored + ' 个文件\n')
