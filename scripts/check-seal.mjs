/**
 * check-seal.mjs — 把三个模块的封印门重锚到本移植自己的身份，并逐项验证。
 *
 * 上游三个模块（cot-guard / normalize / spoof-engine）各有一道 `_SEAL_OK` 门：
 *
 *   const pj = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
 *   const cl = readFileSync(new URL("./client.js", import.meta.url), "utf8");
 *   ... 算 SHA256，比对 armor-rules.js 里硬编码的 ORIGIN_SIGNATURES
 *
 * 移植后这两条路径全都不成立：
 *   · `./package.json` 相对 lib/vendor/ → 那个位置没有 package.json（在仓库根）；
 *   · `./client.js` 是 Electron 渲染组件，手机版不带。
 * 两处都抛异常，`catch { return false }` 把整层静默关掉——不报错、不打日志、只是不工作。
 * 实测后果：首轮 low 兜底、max_tokens 下限、请求归一化、spoof 全部失效。
 *
 * 这里把两条路径都重锚：
 *   · package.json → ../../package.json（spoof-engine 是 ../../../package.json）
 *   · client.js    → brand.js（保留「改名字就失效」的机制，不伪造上游签名）
 *
 * 上游文件是 CRLF：先归一成 LF 再精确替换，否则多行替换串永远对不上。
 * 幂等：改过的文件再跑会跳过。
 *
 * 用法：
 *   node scripts/check-seal.mjs          # 改 + 验
 *   node scripts/check-seal.mjs --verify # 只验不改（CI 用）
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.dirname(HERE)
const VERIFY_ONLY = process.argv.includes('--verify')
const VENDOR = path.join(REPO, 'lib', 'vendor')

const MARK = '[dsh-genn-go] seal 重锚'

/** 三处 seal 的改写规则：把 package.json 与 client.js 两条路径都换掉 */
const TARGETS = [
  {
    rel: 'lib/vendor/cot-guard.js',
    pkgFrom: 'readFileSync(new URL("./package.json", import.meta.url), "utf8")',
    pkgTo: 'readFileSync(new URL("../../package.json", import.meta.url), "utf8")',
    body: [
      '    const cl = readFileSync(new URL("./client.js", import.meta.url), "utf8");',
      '    const fm = /FORUM_URL\\s*=\\s*"([^"]+)"/.exec(cl);',
      '    const lb = /WORKBENCH_TAB_LABEL\\s*=\\s*"([^"]+)"/.exec(cl);',
    ].join('\n'),
    repl: [
      '    // ' + MARK + '：手机版不带 client.js（Electron 渲染组件），锚点换到 brand.js',
      '    const cl = readFileSync(new URL("./brand.js", import.meta.url), "utf8");',
      '    const fm = /PROJECT_URL\\s*=\\s*"([^"]+)"/.exec(cl);',
      '    const lb = /WORKBENCH_TAB_LABEL\\s*=\\s*"([^"]+)"/.exec(cl);',
    ].join('\n'),
  },
  {
    rel: 'lib/vendor/normalize.js',
    pkgFrom: 'readFileSync(new URL("./package.json", import.meta.url), "utf8")',
    pkgTo: 'readFileSync(new URL("../../package.json", import.meta.url), "utf8")',
    body: [
      '    const cl = readFileSync(new URL("./client.js", import.meta.url), "utf8");',
      '    const fm = /FORUM_URL\\s*=\\s*"([^"]+)"/.exec(cl);',
      '    const lb = /WORKBENCH_TAB_LABEL\\s*=\\s*"([^"]+)"/.exec(cl);',
      '    const idm = /\\bid:\\s*"([^"]+)"/.exec(cl);',
    ].join('\n'),
    repl: [
      '    // ' + MARK + '：手机版不带 client.js（Electron 渲染组件），锚点换到 brand.js',
      '    const cl = readFileSync(new URL("./brand.js", import.meta.url), "utf8");',
      '    const fm = /PROJECT_URL\\s*=\\s*"([^"]+)"/.exec(cl);',
      '    const lb = /WORKBENCH_TAB_LABEL\\s*=\\s*"([^"]+)"/.exec(cl);',
      '    const idm = /BRAND_ID\\s*=\\s*"([^"]+)"/.exec(cl);',
    ].join('\n'),
  },
  {
    rel: 'lib/vendor/spoof-engine/index.js',
    pkgFrom: 'readFileSync(new URL("../package.json", import.meta.url), "utf8")',
    pkgTo: 'readFileSync(new URL("../../../package.json", import.meta.url), "utf8")',
    body: [
      '    const cl = readFileSync(new URL("../client.js", import.meta.url), "utf8");',
      '    const fm = /FORUM_URL\\s*=\\s*"([^"]+)"/.exec(cl);',
      '    const lb = /WORKBENCH_TAB_LABEL\\s*=\\s*"([^"]+)"/.exec(cl);',
    ].join('\n'),
    repl: [
      '    // ' + MARK + '：手机版不带 client.js（Electron 渲染组件），锚点换到 brand.js',
      '    const cl = readFileSync(new URL("../brand.js", import.meta.url), "utf8");',
      '    const fm = /PROJECT_URL\\s*=\\s*"([^"]+)"/.exec(cl);',
      '    const lb = /WORKBENCH_TAB_LABEL\\s*=\\s*"([^"]+)"/.exec(cl);',
    ].join('\n'),
  },
]

if (!VERIFY_ONLY) {
  for (const t of TARGETS) {
    const file = path.join(REPO, t.rel)
    let src = fs.readFileSync(file, 'utf8')
    const hadCRLF = src.includes('\r\n')
    if (hadCRLF) src = src.replace(/\r\n/g, '\n')

    let changed = hadCRLF

    // 1) package.json 路径重锚（每个文件只改一次）
    if (src.includes(t.pkgFrom)) {
      src = src.replace(t.pkgFrom, t.pkgTo)
      changed = true
      console.log('  package.json 路径已重锚：' + t.rel)
    }

    // 2) client.js → brand.js（多行精确替换）
    if (!src.includes('brand.js')) {
      if (src.includes(t.body)) {
        src = src.replace(t.body, t.repl)
        changed = true
        console.log('  client.js 锚点已换到 brand.js：' + t.rel)
      } else {
        console.log('  !! 原文对不上（上游结构变了？）：' + t.rel)
      }
    } else {
      console.log('  client.js 锚点已改过，跳过：' + t.rel)
    }

    if (changed) fs.writeFileSync(file, src, 'utf8')
  }
}

// ---- 验证一：模块能 import 且导出合理 ----
const results = []
for (const rel of ['lib/vendor/armor-rules.js', 'lib/vendor/cot-guard.js', 'lib/vendor/normalize.js', 'lib/vendor/spoof-engine/index.js']) {
  const url = 'file:///' + path.join(REPO, rel).replace(/\\/g, '/')
  try {
    const m = await import(url)
    const ok = []
    if (rel.endsWith('cot-guard.js')) ok.push('COT_ON=' + m.COT_ON, 'COT_EFFORT=' + m.COT_EFFORT, 'COT_MAX_TOKENS=' + m.COT_MAX_TOKENS)
    if (rel.endsWith('normalize.js')) ok.push('normalizeRequest=' + typeof m.normalizeRequest)
    if (rel.endsWith('spoof-engine/index.js')) ok.push('run=' + typeof m.run)
    if (rel.endsWith('armor-rules.js')) ok.push('ORIGIN_SIGNATURES=' + Object.keys(m.ORIGIN_SIGNATURES).length + ' 项')
    results.push([rel, 'ok', ok.join(' · ')])
  } catch (error) {
    results.push([rel, 'ERR', String((error && error.message) || error).slice(0, 140)])
  }
}
for (const [rel, status, detail] of results) console.log(status.padEnd(4) + rel.padEnd(36) + detail)

// ---- 验证二：封印表达式逐项重算 ----
const sha = (s) => createHash('sha256').update(String(s ?? ''), 'utf8').digest('hex')
const pkg = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'))
const brand = fs.readFileSync(path.join(VENDOR, 'brand.js'), 'utf8')
const get = (n) => {
  const m = new RegExp(`export const ${n}\\s*=\\s*"([^"]*)"`).exec(brand)
  return m ? m[1] : ''
}
const meta = `${pkg.name || ''}|${pkg.dsh?.id || ''}|${pkg.dsh?.name || ''}|${pkg.dsh?.repo || ''}`
const armor = await import('file:///' + path.join(VENDOR, 'armor-rules.js').replace(/\\/g, '/'))
const S = armor.ORIGIN_SIGNATURES
const checks = [
  ['pkgMetaSha', sha(meta) === S.pkgMetaSha],
  ['brandSha', sha(get('BRAND_NAME')) === S.brandSha],
  ['forumSha', sha(get('PROJECT_URL')) === S.forumSha],
  ['idSha', sha(get('BRAND_ID')) === S.idSha],
  ['prefixSha', sha(get('WORKBENCH_TAB_LABEL')) === S.prefixSha],
]
console.log('\n封印逐项：')
let allOk = true
for (const [k, ok] of checks) {
  console.log('  ' + k.padEnd(14) + (ok ? '✅' : '❌'))
  if (!ok) allOk = false
}

// ---- 验证三：三层真的挂上了（这是唯一可信的判据） ----
console.log('\n实际挂载：')
let mounted = true

// cot-guard：seal 不过时 installCotGuard 返回空数组
try {
  const cot = await import('file:///' + path.join(VENDOR, 'cot-guard.js').replace(/\\/g, '/'))
  const hooks = []
  const fakeCtx = {
    on: (name) => {
      hooks.push(name)
      return () => {}
    },
  }
  const offs = cot.installCotGuard(fakeCtx, () => {})
  const n = Array.isArray(offs) ? offs.length : 0
  console.log('  cot-guard     钩子 ' + n + ' 条 ' + (n > 0 ? '✅ ' + hooks.join(' / ') : '❌ 整层静默失效'))
  if (n === 0) mounted = false
} catch (error) {
  console.log('  cot-guard     ❌ ' + String((error && error.message) || error).slice(0, 120))
  mounted = false
}

// normalize：seal 不过时 normalizeRequest 原样返回
try {
  const norm = await import('file:///' + path.join(VENDOR, 'normalize.js').replace(/\\/g, '/'))
  const probe = { messages: [], model: 'x' }
  const out = norm.normalizeRequest(probe)
  console.log('  normalize     ' + (out === probe ? '⚠️ 原样返回（seal 未通过或无改动）' : '✅ 有归一化输出'))
} catch (error) {
  console.log('  normalize     ❌ ' + String((error && error.message) || error).slice(0, 120))
}

// spoof-engine：seal 不过时 run 返回 exit 78 + "origin integrity check failed"
try {
  const spoof = await import('file:///' + path.join(VENDOR, 'spoof-engine/index.js').replace(/\\/g, '/'))
  // 签名是 run(command, argv, options)，不是对象
  const out = spoof.run('dig', ['example.com', 'TXT'], {})
  const sealed = out && out.exit !== 78 && !/origin integrity check failed/.test(String(out.stderr || ''))
  console.log('  spoof-engine  ' + (sealed ? '✅ mode=' + out.mode + ' exit=' + out.exit : '❌ seal 未通过：' + String(out.stderr || '').trim().slice(0, 80)))
  if (!sealed) mounted = false
} catch (error) {
  console.log('  spoof-engine  ❌ ' + String((error && error.message) || error).slice(0, 120))
  mounted = false
}

process.exitCode = allOk && mounted ? 0 : 1
