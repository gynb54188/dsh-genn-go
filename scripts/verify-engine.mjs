// 先看真实引擎：给 dsh-genn-go 一个可跑的验收脚本
//
// 用法：
//   node scripts/verify-engine.mjs                 // 自动探测引擎根
//   node scripts/verify-engine.mjs --root DIR      // 指定 @deepseek-ai 目录
//   node scripts/verify-engine.mjs --json          // 机器可读
//
// 它只读，不改任何文件：probe 全表 + 引擎版本 + 适配状态 + 分组统计。
// 想真打补丁用 patches/genn-patch.mjs apply（会先备份）。
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as core from '../patches/lib/core.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.dirname(HERE)
const argv = process.argv.slice(2)
const has = (n) => argv.includes('--' + n)
const flag = (n) => {
  const i = argv.indexOf('--' + n)
  return i >= 0 ? argv[i + 1] : undefined
}

let root
try {
  root = core.detectRoot(flag('root'))
} catch (error) {
  process.stderr.write('找不到引擎根：' + String((error && error.message) || error) + '\n')
  process.stderr.write('用 --root 指定，或设 DSH_AI_ROOT。\n')
  process.exit(1)
}

const patches = core.loadPatches(path.join(REPO, 'patches', 'patches.json'))
const version = core.engineVersion(root)
const supported = core.engineSupported(version)
const { rows, tally, applicable } = core.probe(patches, root)

if (has('json')) {
  process.stdout.write(JSON.stringify({ root, version, supported, tally, applicable, tableHash: core.tableHash(patches), rows }, null, 1) + '\n')
  process.exit(0)
}

const out = []
out.push('引擎包：' + root)
out.push('引擎版本：' + (version || '(读不到)') + (supported ? '  ✅ 已适配' : '  ⚠️ 不在适配表'))
out.push('补丁表指纹：' + core.tableHash(patches).slice(0, 16))
out.push('补丁条数：' + patches.length)
out.push('生效：' + applicable.done + '/' + applicable.total + '（分母不含 no_pkg 与反向补丁）')
out.push('')
out.push('状态分布：' + Object.entries(tally).filter(([, v]) => v).map(([k, v]) => k + ' ' + v).join(' · '))
out.push('')

const byStatus = new Map()
for (const r of rows) {
  if (!byStatus.has(r.status)) byStatus.set(r.status, [])
  byStatus.get(r.status).push(r)
}
for (const [status, list] of [...byStatus].sort()) {
  if (status === 'no_pkg') {
    out.push(status + '（' + list.length + ' 条，目标包手机上不存在，正常）：')
    out.push('  ' + list.map((r) => '#' + r.id).join(' '))
    continue
  }
  out.push(status + '（' + list.length + ' 条）：')
  for (const r of list) {
    out.push('  #' + String(r.id).padStart(2) + '  ' + r.name + (r.total ? '  (' + r.hits + '/' + r.total + ')' : ''))
    for (const f of (r.files || []).slice(0, 3)) out.push('        ' + f)
    if ((r.files || []).length > 3) out.push('        …还有 ' + (r.files.length - 3) + ' 个文件')
  }
  out.push('')
}

out.push('结论：')
if (!supported) {
  out.push('  引擎版本不在适配表。注入层不受影响；补丁层 apply 会被拒（一个字节都不动）。')
} else if (applicable.done === 0) {
  out.push('  一条补丁都没打上。跑 node patches/genn-patch.mjs apply --dry 看会改哪些文件。')
} else if (applicable.done < applicable.total) {
  out.push('  有 ' + (applicable.total - applicable.done) + ' 条没生效。看上面的 partial / miss 明细。')
} else {
  out.push('  全部生效（' + applicable.done + '/' + applicable.total + '）。')
}

process.stdout.write(out.join('\n') + '\n')
