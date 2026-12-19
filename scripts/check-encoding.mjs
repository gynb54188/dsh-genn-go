/**
 * check-encoding.mjs — 扫全仓库的编码事故。
 *
 * 为什么需要：PowerShell 的 Get-Content/Set-Content 在中文环境下会把 UTF-8 无 BOM
 * 文件按 GBK 解释再写回，注释和中文正则整段变乱码（实测踩过：stream-guard 里
 * 中文拒绝词全坏，scrub 直接失效，而且不报任何错）。
 *
 * 判据只认两类硬信号：
 *   1. U+FFFD 替换字符——解码失败的铁证；
 *   2. GBK 误解 UTF-8 产生的**罕见字**：锛 銆 鈥 鐨 勬 鍜 鎴 鏄 瀹 鐞 鍚 鏃 鍙 瀵 鎬 绋 缂。
 *      这些字在正常中文里基本不出现，出现就是编码坏了。
 *      不能拿「的/是/不/中」这类常用字当判据——它们本来就在正常文本里。
 *
 * 用法：
 *   node scripts/check-encoding.mjs          # 只扫，有问题退出码 1
 *   node scripts/check-encoding.mjs --quiet  # 只报问题文件
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.dirname(HERE)
const QUIET = process.argv.includes('--quiet')

const SKIP_DIRS = new Set(['.sync', 'node_modules', '.git', 'test/fixtures'])
const EXTS = /\.(js|mjs|cjs|json|md|txt|yml|yaml|sh|ps1)$/

/** GBK 误解 UTF-8 才会出现的罕见字 */
const MOJIBAKE_CHARS = '锛銆鈥鐨勬鍜鎴鏄瀹鐞鍚鏃鍙瀵鎬绋缂鍦鎵鐢'
const MOJIBAKE_RE = new RegExp('[' + MOJIBAKE_CHARS + ']')

function walk(dir, base = '') {
  const out = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? base + '/' + e.name : e.name
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name) || SKIP_DIRS.has(rel)) continue
      out.push(...walk(path.join(dir, e.name), rel))
      continue
    }
    if (!EXTS.test(e.name)) continue
    out.push(rel)
  }
  return out
}

const files = walk(REPO)
const problems = []

for (const rel of files) {
  const full = path.join(REPO, rel)
  const buf = fs.readFileSync(full)
  const text = buf.toString('utf8')

  if (text.includes('\uFFFD')) {
    const at = text.indexOf('\uFFFD')
    problems.push({ rel, kind: '替换字符', line: text.slice(0, at).split('\n').length })
    continue
  }

  const lines = text.split('\n')
  const hits = []
  for (let i = 0; i < lines.length; i += 1) {
    if (MOJIBAKE_RE.test(lines[i])) hits.push(i + 1)
  }
  // 1~2 行可能是注释里引用了「GBK 误解」这几个字本身，不判；3 行以上才算坏
  if (hits.length >= 3) {
    problems.push({ rel, kind: 'GBK 误解', lines: hits.slice(0, 6), count: hits.length })
    continue
  }

  // 第二种坏法：编辑工具把 CRLF 文件按行合并写回，整段变成一行。
  // 判据要同时满足三条，才能既抓住坏文件又不误伤正常长行：
  //   1. 行数很少（< 20）——正常代码/文档不会这么少；
  //   2. 总长够大（> 2000 字符）；
  //   3. 平均行长很大（> 600）——说明内容全挤在少数几行里。
  // 单独用「单行超长」会误伤：prompts/N1.md 里本来就有 979 字符的列表行、
  // patches.json 里本来就有 4272 字符的字符串常量。
  const avgLen = text.length / Math.max(1, lines.length)
  if (lines.length < 20 && text.length > 2000 && avgLen > 600 && /[\u4e00-\u9fff]/.test(text)) {
    problems.push({ rel, kind: '行被合并', line: 1, length: lines.length, avg: Math.round(avgLen) })
  }
}

if (problems.length) {
  for (const p of problems) {
    if (p.kind === '替换字符') process.stdout.write('替换字符   ' + p.rel + ' (L' + p.line + ')\n')
    else if (p.kind === '行被合并') process.stdout.write('行被合并   ' + p.rel + '（' + p.length + ' 行，平均每行 ' + p.avg + ' 字符）\n')
    else process.stdout.write('GBK 误解   ' + p.rel + '  ' + p.count + ' 行（' + (p.lines || []).join(',') + '）\n')
  }
  process.stdout.write('\n共 ' + problems.length + ' 个文件有问题，' + files.length + ' 个文件扫过\n')
  process.exitCode = 1
} else if (!QUIET) {
  process.stdout.write('编码检查通过：' + files.length + ' 个文件，无乱码、无替换字符、无合并行\n')
}
