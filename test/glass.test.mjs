import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { glassCss, GLASS_TOKENS, REFLECT_STYLES, normalizeReflect, injectGlassStyle } from '../lib/glass.js'

const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

test('glassCss 产出包含液态玻璃的四个要素', () => {
  const css = glassCss('genng')
  // 1. 背景模糊与饱和
  assert.match(css, /backdrop-filter:\s*blur\(/, '缺 backdrop-filter blur')
  assert.match(css, /saturate\(/, '缺 saturate')
  // 2. 内阴影 + 高光斜边
  assert.match(css, /inset 0 1px 0/, '缺内阴影')
  // 3. 边缘高光（::before 渐变描边）
  assert.match(css, /::before/, '缺边缘高光伪元素')
  assert.match(css, /mask-composite/, '缺描边遮罩（否则会盖住内容）')
  // 4. 反光带
  assert.match(css, /::after/, '缺反光带伪元素')
})

test('三种反光风格都有对应规则', () => {
  const css = glassCss()
  for (const s of REFLECT_STYLES) {
    assert.match(css, new RegExp('data-reflect="' + s.id + '"'), '缺反光风格规则：' + s.id)
  }
  assert.equal(REFLECT_STYLES.length, 3)
})

test('无障碍降级规则在位', () => {
  const css = glassCss()
  // 低端机 / 省电：blur 很吃 GPU，必须能退化成不透明
  assert.match(css, /prefers-reduced-transparency:\s*reduce/, '缺减少透明度的降级')
  assert.match(css, /prefers-reduced-motion:\s*reduce/, '缺减少动效的降级')
})

test('深色模式有独立配色', () => {
  const css = glassCss()
  assert.match(css, /prefers-color-scheme:\s*dark/, '缺深色模式')
})

test('滑块与开关样式都在', () => {
  const css = glassCss()
  assert.match(css, /-webkit-slider-thumb/, '缺滑块拇指')
  assert.match(css, /-webkit-slider-runnable-track/, '缺滑块轨道')
  assert.match(css, /-moz-range-thumb/, '缺 Firefox 滑块')
  assert.match(css, /-switch/, '缺开关样式')
  assert.match(css, /input:checked \+ span/, '缺开关选中态')
})

test('normalizeReflect 对非法值回落到默认', () => {
  assert.equal(normalizeReflect('specular'), 'specular')
  assert.equal(normalizeReflect('diffuse'), 'diffuse')
  assert.equal(normalizeReflect('rim'), 'rim')
  assert.equal(normalizeReflect('xxx'), 'specular', '非法值应回落 specular')
  assert.equal(normalizeReflect(''), 'specular')
  assert.equal(normalizeReflect(null), 'specular')
})

test('injectGlassStyle 只注入一次', () => {
  let appended = 0
  const store = new Map()
  const doc = {
    getElementById: (id) => store.get(id) || null,
    createElement: () => ({ id: '', textContent: '' }),
    head: {
      appendChild(el) {
        appended += 1
        store.set(el.id, el)
      },
    },
  }
  assert.equal(injectGlassStyle(doc), true, '首次应注入')
  assert.equal(injectGlassStyle(doc), false, '重复调用应跳过')
  assert.equal(appended, 1)
})

test('injectGlassStyle 对残缺 doc 安全返回 false', () => {
  assert.equal(injectGlassStyle(null), false)
  assert.equal(injectGlassStyle({}), false)
  assert.equal(injectGlassStyle({ getElementById: () => null }), false)
})

test('CSS 里的颜色变量不是硬编码到看不清的极端值', () => {
  // 玻璃本体必须有透明度：不透明就退化成普通卡片
  assert.match(GLASS_TOKENS.tintLight, /rgba\(/, '浅色玻璃必须是 rgba')
  assert.match(GLASS_TOKENS.tintDark, /rgba\(/, '深色玻璃必须是 rgba')
  const alpha = Number(/rgba\([^)]*,\s*([\d.]+)\)/.exec(GLASS_TOKENS.tintLight)[1])
  assert.ok(alpha > 0.3 && alpha < 0.9, '浅色玻璃透明度应在 0.3~0.9，实际 ' + alpha)
})

test('face.js 暴露 glassCss 给客户端', () => {
  const src = fs.readFileSync(path.join(REPO, 'lib', 'face.js'), 'utf8')
  assert.match(src, /glassCss/, 'face 应暴露 glassCss')
  assert.match(src, /import \{ glassCss \}/, 'face 应 import glass.js')
})

test('glass-preview.mjs 能生成完整预览页', () => {
  const src = fs.readFileSync(path.join(REPO, 'scripts', 'glass-preview.mjs'), 'utf8')
  assert.match(src, /glassCss/, '预览脚本应复用 glass.js')
  assert.match(src, /genng-glass/, '预览页应使用玻璃类')
  assert.match(src, /REFLECT_STYLES/, '预览页应能切换反光风格')
})
