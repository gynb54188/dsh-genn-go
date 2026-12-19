/**
 * panel-preview.mjs — 把面板真实渲染结果打到终端，用来对照截图核对。
 *
 * 用法：
 *   node scripts/panel-preview.mjs            # 状态页
 *   node scripts/panel-preview.mjs --patches  # 补丁页
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { snapshot } from '../lib/view.js'

const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
const s = snapshot(home, {})
const showPatches = process.argv.includes('--patches')

const blocks = showPatches ? s.patchBlocks('zh') : s.statusBlocks('zh')

function render(blocks, indent = '') {
  const out = []
  for (const b of blocks) {
    if (!b || typeof b !== 'object') continue
    if (b.type === 'text') {
      out.push(indent + '│ ' + String(b.text).split('\n').join('\n' + indent + '│ '))
      continue
    }
    if (b.type === 'kv') {
      const w = Math.max(...b.rows.map((r) => String(r[0]).length))
      for (const [k, v] of b.rows) out.push(indent + '│ ' + String(k).padEnd(w + 2) + v)
      continue
    }
    if (b.type === 'buttons') {
      const chips = b.buttons.map((x) => (x.active ? '[' + x.label + ']' : '(' + x.label + ')'))
      out.push(indent + '│ ' + chips.join('  '))
      continue
    }
    if (b.type === 'collapse') {
      out.push(indent + '│ ▸ ' + b.title)
      out.push(...render(b.blocks || [], indent + '│   '))
      continue
    }
    out.push(indent + '│ <' + b.type + '>')
  }
  return out
}

console.log('┌─ dsh-genn-go 面板预览（' + (showPatches ? '补丁页' : '状态页') + '）')
console.log(render(blocks, '').join('\n'))
console.log('└─ 数据源：' + home)
console.log('\n策略：' + s.strategy + ' · 范围：' + s.state.scope + ' · 首轮 low：' + (s.state.lowDefault ? '开' : '关'))
console.log('遥测：' + JSON.stringify(s.tele, null, 0))
