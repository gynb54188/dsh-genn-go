/**
 * hot.js — 「更新完到底要不要重启」的唯一判定处。
 *
 * 结论只有三层，别混着说：
 *
 *   1. 内容层（prompts/ skills/ docs/）—— **天然热生效**。
 *      注入正文走的是 `systemPrompt.section({ text: () => ... })`，每轮组装现读磁盘
 *      （prompt.js 的 resolveInject、builtinPrompt 都是现读，没有内存缓存），
 *      所以换完文件，用户下一个字就是新内容，不用重启。
 *
 *   2. 代码层（lib/）—— **必须重启**。
 *      Node 的 ESM 模块一旦 import 就被引擎钉住：没有 require.cache 可清，
 *      `import('./x.js?v=2')` 只能拿到一个新的模块对象，换不掉引擎里已经注册好的
 *      钩子闭包。想「换代码又不重启」只能双注册（旧钩子还在跑），比重启更糟。
 *
 *   3. 引擎补丁层（patches/）—— **必须重启**。
 *      补丁改的是引擎自己源码文件，进程里已加载的代码不会跟着变；
 *      打了补丁但没重启 = 磁盘上是新代码、跑着的是旧逻辑。
 *
 * 本文件只做「更新前后指纹对比 + 给一句人话」，不改变任何运行行为。
 * 判定依据是文件哈希，不是版本号：版本号变了但只动 prompts，照样算热生效。
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { pluginRoot } from './home.js'
import { seedInject, DEFAULT_VARIANT } from './prompt.js'
import { readState } from './state.js'

/** 现读现生效的目录。 */
export const HOT_DIRS = ['prompts', 'skills', 'docs']

/** 改了就必须重启的目录。 */
export const COLD_DIRS = ['lib', 'patches']

/** 单文件哈希：前 12 位够区分，也不至于把日志撑爆。 */
function hashFile(p) {
  try {
    return createHash('sha1').update(fs.readFileSync(p)).digest('hex').slice(0, 12)
  } catch {
    return ''
  }
}

/** 递归收集一组目录下的相对路径 → 哈希。 */
function walk(root, dirs) {
  const out = new Map()
  const visit = (dir) => {
    let entries = []
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const full = path.join(dir, e.name)
      if (e.isDirectory()) {
        visit(full)
        continue
      }
      if (!e.isFile()) continue
      const rel = path.relative(root, full).split(path.sep).join('/')
      out.set(rel, hashFile(full))
    }
  }
  for (const d of dirs) visit(path.join(root, d))
  return out
}

/**
 * 给安装目录拍一张指纹。
 *
 * @param {string} [root] 插件仓库根，默认当前安装目录
 * @returns {{hot:Map<string,string>, cold:Map<string,string>}}
 */
export function snapshot(root) {
  const base = root || pluginRoot()
  return { hot: walk(base, HOT_DIRS), cold: walk(base, COLD_DIRS) }
}

/** 两张指纹表的差异。added / removed 也算 changed，别漏。 */
export function diffMap(before, after) {
  const changed = []
  const added = []
  const removed = []
  for (const [rel, h] of after) {
    if (!before.has(rel)) added.push(rel)
    else if (before.get(rel) !== h) changed.push(rel)
  }
  for (const rel of before.keys()) if (!after.has(rel)) removed.push(rel)
  return { changed: changed.sort(), added: added.sort(), removed: removed.sort(), total: changed.length + added.length + removed.length }
}

/**
 * 更新前后对比，给「要不要重启」一个确定答案。
 *
 * @returns {{needRestart:boolean, hot:{...}, cold:{...}, hotOnly:boolean}}
 *   needRestart = 代码层或补丁层有任何一个字节变化
 *   hotOnly     = 只动了内容层（→ 已经生效，用户什么都不用做）
 */
export function classify(before, after) {
  const hot = diffMap(before.hot, after.hot)
  const cold = diffMap(before.cold, after.cold)
  const needRestart = cold.total > 0
  return { needRestart, hot, cold, hotOnly: !needRestart && hot.total > 0 }
}

/** 一组差异压成一行（超过 3 个只列前 3 个 + 计数）。 */
export function brief(diff) {
  const all = diff.changed.concat(diff.added, diff.removed)
  if (!all.length) return ''
  const head = all.slice(0, 3).join('、')
  return all.length > 3 ? `${head} 等 ${all.length} 个` : head
}

/**
 * 立刻把「能热的那部分」再读一遍。
 *
 * 现在注入正文本来就是现读，这个函数的实际作用是：
 *   · 重跑 seedInject —— 上游新加的内置变体（比如 bai-n36/bai-n37-legacy）要
 *     落盘到用户目录才会出现在「变体」列表里，否则用户看不到新档；
 *   · 返回一份「现在生效的是什么」，让人确认而不是猜。
 *
 * @returns {{variant:string, seed:{seeded:boolean,path:string,bytes:number}, sources:string[]}}
 */
export function hotReload(home) {
  const state = readState(home)
  const variant = state.variant || DEFAULT_VARIANT
  let seed = { seeded: false, path: '', bytes: 0 }
  try {
    seed = seedInject(home, variant)
  } catch {
    /* 落盘失败不影响现读的正文 */
  }
  return { variant, seed, sources: HOT_DIRS.slice() }
}

/**
 * 更新结果的人话（命令/工具/面板共用一套，别各写一份）。
 *
 * @param {{ok:boolean, needRestart?:boolean, hotOnly?:boolean, hot?:object, cold?:object, error?:string}} r
 * @returns {string}
 */
export function verdict(r) {
  if (!r || !r.ok) return '更新失败：' + String((r && r.error) || '看输出')
  if (!r.needRestart) {
    const hot = brief(r.hot || { changed: [], added: [], removed: [] })
    return hot
      ? '更新完成，已生效（内容层 ' + hot + ' 换新，下一句就用新提示词，不用重启）'
      : '更新完成，无变化'
  }
  const cold = brief(r.cold || { changed: [], added: [], removed: [] })
  const hot = brief(r.hot || { changed: [], added: [], removed: [] })
  const head = '更新完成，需重启引擎才全生效'
  const why = cold ? '代码/补丁层变动：' + cold : '代码/补丁层有变动'
  const tail = hot ? '（内容层 ' + hot + ' 已经热生效，重启前也是新的）' : ''
  return head + '\n' + why + tail
}
