/**
 * 模拟引擎的插件解析：复现 cordis-plugin-loader 的 import(name) 行为，
 * 验证 install.sh 装完之后 `name: dsh-genn-go` 能解析到。
 */
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

const HOME = process.argv[2] || 'E:/工作区/dsh-genn-go/.inst-test'
const profileDir = path.join(HOME, 'profiles', 'web')
const name = 'dsh-genn-go'

console.log('profile:', profileDir)

// 1) package.json 里有依赖声明吗
const pkgPath = path.join(profileDir, 'package.json')
const pkg = fs.existsSync(pkgPath) ? JSON.parse(fs.readFileSync(pkgPath, 'utf8')) : null
console.log('dependencies.' + name + ' =', pkg && pkg.dependencies ? pkg.dependencies[name] : '(无)')

// 2) node_modules 里有实体吗（引擎用 createRequire(baseUrl).resolve 走这条）
const nm = path.join(profileDir, 'node_modules', name)
const exists = fs.existsSync(nm)
console.log('node_modules/' + name + ' 存在:', exists)
if (exists) {
  let real = nm
  try { real = fs.realpathSync(nm) } catch { /* 非软链 */ }
  console.log('  实际指向:', real)
  const mp = path.join(real, 'package.json')
  if (fs.existsSync(mp)) {
    const m = JSON.parse(fs.readFileSync(mp, 'utf8'))
    console.log('  package.json name/version/main:', m.name, '/', m.version, '/', m.main)
  }
}

// 3) 用 createRequire 从 profile 目录解析（与引擎同一套算法）
const req = createRequire(pathToFileURL(path.join(profileDir, 'cordis.yml')).href)
let resolved = null
try {
  resolved = req.resolve(name)
  console.log('\ncreateRequire().resolve("' + name + '") →', resolved)
} catch (e) {
  console.log('\n✗ 解析失败:', String(e.message).split('\n')[0].slice(0, 120))
}

// 4) 真 import 一次（引擎走的是 import(url)）
if (resolved) {
  try {
    const mod = await import(pathToFileURL(resolved).href)
    console.log('✓ import 成功')
    console.log('  exports: name=' + JSON.stringify(mod.name) + ' inject=' + JSON.stringify(mod.inject) + ' apply=' + typeof mod.apply)
  } catch (e) {
    console.log('✗ import 失败:', String(e.message).split('\n')[0].slice(0, 160))
  }
}

// 5) cordis.patch.yml 里的条目
const yml = path.join(profileDir, 'cordis.patch.yml')
if (fs.existsSync(yml)) {
  const t = fs.readFileSync(yml, 'utf8')
  console.log('\ncordis.patch.yml 含 dsh-genn-go:', /dsh-genn-go/.test(t))
}
