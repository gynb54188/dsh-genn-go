/**
 * import-skills.mjs — 把外部 skill 包（skills-export / android-cheat-kb）导入成本插件的内置技能库。
 *
 * 输入是两种格式：
 *   A. 导出包：<root>/skills/<name>/SKILL.md   （frontmatter: name + description）
 *   B. 知识库：<root>/SKILL.md                 （整目录就是一个技能，带 references/ 子目录）
 *
 * 输出：
 *   skills/<name>/SKILL.md        正文（去掉 frontmatter，前面补一行来源）
 *   skills/<name>/...             原样拷贝的附属文件（references/ scripts/ tools/ 等）
 *   skills/manifest.json          技能清单（name / description / whenToUse / dir / files / bytes）
 *
 * 为什么落成目录而不是塞进一个 JS 常量：
 *   带 references 的技能要能用 `resourceBase: { kind:'directory', path }` 让模型按需读取，
 *   目录结构必须原样保留。
 *
 * 用法：
 *   node scripts/import-skills.mjs --from <解包目录> [--from <另一个>] [--only a,b,c] [--dry]
 *   node scripts/import-skills.mjs --list <解包目录>        # 只看会导入什么
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const OUT_ROOT = path.join(REPO, 'skills')

/** 解析 SKILL.md 的 YAML frontmatter（只取 name / description / version，够用）。 */
function parseFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text)
  if (!m) return { meta: {}, body: text }
  const raw = m[1]
  const body = text.slice(m[0].length)
  const meta = {}

  // description 可能是 `|` 折叠块，也可能是单行
  const lines = raw.split(/\r?\n/)
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line)
    if (!kv) {
      i += 1
      continue
    }
    const key = kv[1]
    const rest = kv[2].trim()
    if (rest === '|' || rest === '>' || rest === '|-') {
      // 折叠块：往下收集缩进行
      const buf = []
      i += 1
      while (i < lines.length && (/^\s+\S/.test(lines[i]) || lines[i].trim() === '')) {
        buf.push(lines[i].replace(/^\s{2}/, ''))
        i += 1
      }
      meta[key] = buf.join(rest.startsWith('>') ? ' ' : '\n').trim()
      continue
    }
    meta[key] = rest.replace(/^["']|["']$/g, '')
    i += 1
  }
  return { meta, body }
}

/**
 * 从 description 里抽一句 whenToUse。
 *
 * 导出包的 description 往往是一大段（含关键词列表），原样当 whenToUse 太长。
 * 取第一句，超过 120 字就截断。
 */
function deriveWhenToUse(description) {
  const first = String(description || '')
    .split(/[。\n]|\.\s/)
    .map((s) => s.trim())
    .filter(Boolean)[0] || ''
  return first.length > 120 ? first.slice(0, 117) + '…' : first
}

/** 目录体积统计。 */
function statDir(dir) {
  let files = 0
  let bytes = 0
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else {
        files += 1
        try {
          bytes += fs.statSync(p).size
        } catch {
          /* ignore */
        }
      }
    }
  }
  walk(dir)
  return { files, bytes }
}

/** 递归拷贝，跳过 .git 与明显无关的目录。 */
function copyDir(src, dst, skip = new Set(['.git', 'node_modules', '__pycache__', '.claude-plugin'])) {
  fs.mkdirSync(dst, { recursive: true })
  let copied = 0
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (skip.has(e.name)) continue
    const s = path.join(src, e.name)
    const d = path.join(dst, e.name)
    if (e.isDirectory()) copied += copyDir(s, d, skip)
    else {
      fs.copyFileSync(s, d)
      copied += 1
    }
  }
  return copied
}

/** 探测一个解包目录里有哪些技能。 */
export function discover(root) {
  const found = []
  const nested = path.join(root, 'skills')
  const base = fs.existsSync(nested) && fs.statSync(nested).isDirectory() ? nested : root

  // 格式 A/B：<base>/<name>/SKILL.md
  for (const e of fs.readdirSync(base, { withFileTypes: true })) {
    if (!e.isDirectory()) continue
    const md = path.join(base, e.name, 'SKILL.md')
    if (fs.existsSync(md)) found.push({ name: e.name, dir: path.join(base, e.name), md })
  }
  // 格式 B 的根自身也是一个技能：名字优先取 frontmatter 的 name，
  // 其次取目录名。解包目录常是 a / b 这种临时名，直接用会得到无意义的技能名。
  const rootMd = path.join(root, 'SKILL.md')
  if (fs.existsSync(rootMd)) {
    const { meta } = parseFrontmatter(fs.readFileSync(rootMd, 'utf8'))
    const name = String(meta.name || '').trim() || path.basename(root)
    if (!found.some((f) => f.dir === root)) found.push({ name, dir: root, md: rootMd })
  }
  return found
}

/**
 * 导入一个技能目录到 skills/<name>。
 * 返回 manifest 条目。
 */
export function importOne(src, name, { dry = false } = {}) {
  const mdPath = path.join(src, 'SKILL.md')
  const text = fs.readFileSync(mdPath, 'utf8')
  const { meta, body } = parseFrontmatter(text)
  const description = String(meta.description || '').trim()
  if (!description) throw new Error('缺 description：' + mdPath)

  const outDir = path.join(OUT_ROOT, name)
  const stats = statDir(src)

  if (!dry) {
    fs.rmSync(outDir, { recursive: true, force: true })
    fs.mkdirSync(outDir, { recursive: true })
    // 拷附属文件（SKILL.md 单独写，避免把 frontmatter 带进去）
    for (const e of fs.readdirSync(src, { withFileTypes: true })) {
      if (e.name === 'SKILL.md' || e.name === '.git' || e.name === 'node_modules' || e.name === '__pycache__') continue
      const s = path.join(src, e.name)
      const d = path.join(outDir, e.name)
      if (e.isDirectory()) copyDir(s, d)
      else fs.copyFileSync(s, d)
    }
    // SKILL.md：正文 + 来源说明
    const header = [
      '<!-- 由 scripts/import-skills.mjs 从外部技能包导入，勿手改（改了下一次导入会被覆盖） -->',
      '',
      '# ' + (meta.name || name),
      '',
    ].join('\n')
    fs.writeFileSync(path.join(outDir, 'SKILL.md'), header + body.trim() + '\n', 'utf8')
  }

  return {
    name,
    description,
    whenToUse: deriveWhenToUse(description),
    dir: 'skills/' + name,
    files: stats.files,
    bytes: stats.bytes,
    hasReferences: fs.existsSync(path.join(src, 'references')),
  }
}

/** 命令行入口。 */
function main() {
  const argv = process.argv.slice(2)
  const froms = []
  let only = null
  let dry = false
  let listOnly = false
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    if (a === '--from') froms.push(argv[++i])
    else if (a === '--only') only = new Set(String(argv[++i]).split(',').map((s) => s.trim()).filter(Boolean))
    else if (a === '--dry') dry = true
    else if (a === '--list') {
      listOnly = true
      froms.push(argv[++i])
    }
  }
  if (!froms.length) {
    console.error('用法：node scripts/import-skills.mjs --from <目录> [--from <目录>] [--only a,b] [--dry|--list]')
    process.exit(2)
  }

  const all = []
  for (const root of froms) {
    if (!fs.existsSync(root)) {
      console.error('目录不存在：' + root)
      continue
    }
    for (const item of discover(root)) {
      if (only && !only.has(item.name)) continue
      all.push(item)
    }
  }

  if (listOnly) {
    console.log('发现 ' + all.length + ' 个技能：\n')
    for (const s of all) {
      const st = statDir(s.dir)
      console.log('  ' + s.name.padEnd(34) + String(st.files).padStart(4) + ' 文件  ' + (st.bytes / 1024).toFixed(0).padStart(5) + ' KB')
    }
    return
  }

  if (!dry) fs.mkdirSync(OUT_ROOT, { recursive: true })
  const manifest = []
  for (const item of all) {
    try {
      const entry = importOne(item.dir, item.name, { dry })
      manifest.push(entry)
      console.log('  ✓ ' + entry.name.padEnd(34) + entry.files + ' 文件  ' + (entry.bytes / 1024).toFixed(0) + ' KB' + (entry.hasReferences ? '  [有 references]' : ''))
    } catch (error) {
      console.log('  ✗ ' + item.name + '：' + String((error && error.message) || error))
    }
  }

  if (!dry) {
    const out = {
      version: 1,
      generatedAt: new Date().toISOString(),
      sources: froms,
      count: manifest.length,
      skills: manifest,
    }
    fs.writeFileSync(path.join(OUT_ROOT, 'manifest.json'), JSON.stringify(out, null, 2) + '\n', 'utf8')
    const totalBytes = manifest.reduce((n, s) => n + s.bytes, 0)
    console.log('\n导入 ' + manifest.length + ' 个技能，' + (totalBytes / 1024 / 1024).toFixed(2) + ' MB')
    console.log('清单：skills/manifest.json')
  } else {
    console.log('\n[dry] 共 ' + manifest.length + ' 个，未写盘')
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main()
}
