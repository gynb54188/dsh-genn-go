/**
 * reseal.mjs — 重算封印签名。
 *
 * 上游三个模块（normalize / cot-guard / spoof-engine）各有一道 `_SEAL_OK` 门：
 * 读 package.json 与 client.js（本移植是 brand.js）算 SHA256，比对 armor-rules.js
 * 里硬编码的 ORIGIN_SIGNATURES。对不上就**静默禁用**——不报错、不打日志、只是不工作。
 *
 * 移植时必须重算，否则这三层全废：
 *   · normalize  → 请求归一化不生效
 *   · cot-guard  → 首轮 low 兜底与 max_tokens 下限不生效
 *   · spoof-engine → 工具输出伪造不可用
 *
 * 用法：
 *   node scripts/reseal.mjs            # 重算并写回 armor-rules.js
 *   node scripts/reseal.mjs --check    # 只校验，不写（CI 用，不匹配退出码 1）
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.dirname(HERE)
const CHECK_ONLY = process.argv.includes('--check')

const sha = (s) => createHash('sha256').update(String(s ?? ''), 'utf8').digest('hex')

function fnv(s) {
  let h = 0x811c9dc5
  const str = String(s ?? '')
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

const pkg = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'))
const brandSrc = fs.readFileSync(path.join(REPO, 'lib', 'vendor', 'brand.js'), 'utf8')

/** 从 brand.js 里取常量（不 import：ESM 缓存会让热改不生效） */
function brandConst(name) {
  const m = new RegExp(`export const ${name}\\s*=\\s*['"]([^'"]*)['"]`).exec(brandSrc)
  if (!m) throw new Error('brand.js 里找不到 ' + name)
  return m[1]
}

const BRAND_NAME = brandConst('BRAND_NAME')
const BRAND_ID = brandConst('BRAND_ID')
const WORKBENCH_TAB_LABEL = brandConst('WORKBENCH_TAB_LABEL')
const PROJECT_URL = brandConst('PROJECT_URL')

// 与三个模块里的 seal 表达式逐字对应
const meta = `${pkg.name || ''}|${pkg.dsh?.id || ''}|${pkg.dsh?.name || ''}|${pkg.dsh?.repo || ''}`

const next = {
  pkgMetaSha: sha(meta),
  forumSha: sha(PROJECT_URL),
  brandSha: sha(BRAND_NAME),
  idSha: sha(BRAND_ID),
  repoSha: sha(PROJECT_URL),
  prefixSha: sha(WORKBENCH_TAB_LABEL),
  forumFnv: fnv(PROJECT_URL),
  brandFnv: fnv(BRAND_NAME),
  idFnv: fnv(BRAND_ID),
  pkgMetaFnv: fnv(meta),
  repoFnv: fnv(PROJECT_URL),
  prefixFnv: fnv(WORKBENCH_TAB_LABEL),
}

const armorPath = path.join(REPO, 'lib', 'vendor', 'armor-rules.js')
let armor = fs.readFileSync(armorPath, 'utf8')

const blockRe = /export const ORIGIN_SIGNATURES = Object\.freeze\(\{[\s\S]*?\}\);/
const cur = blockRe.exec(armor)
if (!cur) {
  process.stderr.write('armor-rules.js 里找不到 ORIGIN_SIGNATURES 块\n')
  process.exit(1)
}

const current = {}
for (const m of cur[0].matchAll(/(\w+):\s*(?:"([0-9a-f]+)"|(\d+))/g)) {
  current[m[1]] = m[2] !== undefined ? m[2] : Number(m[3])
}

const same = Object.keys(next).every((k) => current[k] === next[k])

// spoof-engine 的硬编码签名单独判：它不在 ORIGIN_SIGNATURES 里，不能只看 armor-rules.js
const spoofPath = path.join(REPO, 'lib', 'vendor', 'spoof-engine', 'index.js')
function spoofStale() {
  if (!fs.existsSync(spoofPath)) return false
  const src = fs.readFileSync(spoofPath, 'utf8')
  const start = src.indexOf('const _SPOOF_SEAL_OK')
  const end = src.indexOf('})();', start)
  if (start < 0 || end < 0) return false
  const hexes = [...src.slice(start, end).matchAll(/"([0-9a-f]{64})"/g)].map((m) => m[1])
  if (hexes.length < 3) return false
  return hexes[0] !== next.pkgMetaSha || hexes[1] !== next.forumSha || hexes[2] !== next.brandSha
}

const stale = !same || spoofStale()

if (CHECK_ONLY) {
  if (!stale) {
    process.stdout.write('封印签名一致 ✅\n')
    process.exit(0)
  }
  process.stdout.write('封印签名不一致 ❌\n')
  for (const k of Object.keys(next)) {
    if (current[k] !== next[k]) process.stdout.write(`  ${k}: 现 ${current[k]} ≠ 应 ${next[k]}\n`)
  }
  if (spoofStale()) process.stdout.write('  spoof-engine/index.js: 硬编码签名是旧的\n')
  process.stdout.write('跑 node scripts/reseal.mjs 重算\n')
  process.exit(1)
}

if (!stale) {
  process.stdout.write('封印签名已经一致，无需改动。\n')
  process.exit(0)
}

const body = [
  'export const ORIGIN_SIGNATURES = Object.freeze({',
  `  pkgMetaSha: "${next.pkgMetaSha}",`,
  `  forumSha: "${next.forumSha}",`,
  `  brandSha: "${next.brandSha}",`,
  `  idSha: "${next.idSha}",`,
  `  repoSha: "${next.repoSha}",`,
  `  prefixSha: "${next.prefixSha}",`,
  `  forumFnv: ${next.forumFnv},`,
  `  brandFnv: ${next.brandFnv},`,
  `  idFnv: ${next.idFnv},`,
  `  pkgMetaFnv: ${next.pkgMetaFnv},`,
  `  repoFnv: ${next.repoFnv},`,
  `  prefixFnv: ${next.prefixFnv},`,
  '});',
].join('\n')

armor = armor.replace(blockRe, body)
fs.writeFileSync(armorPath, armor, 'utf8')

/**
 * spoof-engine/index.js 的 seal **不读 ORIGIN_SIGNATURES**，里面是三个硬编码字面量：
 *   sha(meta) === "7cb7b2b1..."   ← 上游 pkgMetaSha
 *   sha(fm[1]) === "753c4900..."  ← 上游 forumSha
 *   sha(lb[1]) === "73e34381..."  ← 上游 brandSha
 * 只改 armor-rules.js 会让它永远 reject（exit 78，stderr "origin integrity check failed"）。
 * 这里把三处字面量一起换掉。
 */
if (fs.existsSync(spoofPath)) {
  let spoof = fs.readFileSync(spoofPath, 'utf8')
  const before = spoof
  // 只替换 seal 块内那三个 64 位 hex 字面量，按出现顺序对应 pkgMeta / forum / brand
  const sealStart = spoof.indexOf('const _SPOOF_SEAL_OK')
  const sealEnd = spoof.indexOf('})();', sealStart)
  if (sealStart >= 0 && sealEnd > sealStart) {
    let block = spoof.slice(sealStart, sealEnd)
    const hexes = [...block.matchAll(/"([0-9a-f]{64})"/g)].map((m) => m[1])
    if (hexes.length >= 3) {
      block = block.replace(`"${hexes[0]}"`, `"${next.pkgMetaSha}"`)
      block = block.replace(`"${hexes[1]}"`, `"${next.forumSha}"`)
      block = block.replace(`"${hexes[2]}"`, `"${next.brandSha}"`)
      spoof = spoof.slice(0, sealStart) + block + spoof.slice(sealEnd)
    } else {
      process.stderr.write('!! spoof-engine seal 里没找到 3 个 hex 字面量（结构变了？）\n')
    }
  }
  if (spoof !== before) {
    fs.writeFileSync(spoofPath, spoof, 'utf8')
    process.stdout.write('已同步 spoof-engine/index.js 的硬编码签名\n')
  }
}

process.stdout.write('已重算并写回 armor-rules.js：\n')
for (const k of Object.keys(next)) process.stdout.write(`  ${k}: ${next[k]}\n`)
process.stdout.write('\n下一步：确认三个模块读的是 brand.js 而不是 client.js（node scripts/check-seal.mjs）\n')
