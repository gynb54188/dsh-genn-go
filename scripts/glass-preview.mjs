/**
 * glass-preview.mjs — 生成液态玻璃面板的独立 HTML 预览，浏览器直接打开。
 *
 * 用途：手机上看不到 client bundle 的渲染效果时，先用这个确认质感；
 * 也可以当设计对照——改 glass.js 的 tokens 后重新生成。
 *
 * 用法：
 *   node scripts/glass-preview.mjs [输出路径]
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { glassCss, GLASS_TOKENS, REFLECT_STYLES } from '../lib/glass.js'

const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const out = process.argv[2] || path.join(REPO, 'glass-preview.html')

const css = glassCss('genng')

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>无限N代 · 液态玻璃预览</title>
<style>
:root{color-scheme:light dark;}
*{box-sizing:border-box;}
body{
  margin:0;min-height:100vh;padding:20px 16px 40px;
  font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;
  color:#1b1d22;
  background:
    radial-gradient(1200px 600px at 12% -8%, #cfe3ff 0%, transparent 55%),
    radial-gradient(900px 500px at 88% 6%, #ffd9e8 0%, transparent 52%),
    radial-gradient(800px 600px at 50% 108%, #d6f5e6 0%, transparent 58%),
    linear-gradient(180deg,#f4f7fc 0%,#eaf0fa 100%);
  background-attachment:fixed;
}
@media (prefers-color-scheme:dark){
  body{color:#eef1f7;background:
    radial-gradient(1200px 600px at 12% -8%, #1c3a63 0%, transparent 55%),
    radial-gradient(900px 500px at 88% 6%, #4a2340 0%, transparent 52%),
    radial-gradient(800px 600px at 50% 108%, #123c33 0%, transparent 58%),
    linear-gradient(180deg,#0d1017 0%,#131722 100%);
  background-attachment:fixed;}
}
h1{font-size:22px;font-weight:650;margin:0 0 4px;letter-spacing:-.01em;}
.sub{opacity:.62;font-size:13px;margin-bottom:18px;}
${css}
.genng-card{padding:16px;margin-bottom:14px;}
.genng-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:7px 0;font-size:14px;}
.genng-k{opacity:.62;flex:none;}
.genng-v{text-align:right;word-break:break-all;}
.genng-title{font-size:15px;font-weight:600;margin:2px 0 10px;}
.genng-chip{
  display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:999px;
  font-size:13px;background:rgba(255,255,255,.5);border:1px solid rgba(255,255,255,.5);
  box-shadow:inset 0 1px 0 rgba(255,255,255,.7);
}
@media (prefers-color-scheme:dark){.genng-chip{background:rgba(255,255,255,.09);border-color:rgba(255,255,255,.13);}}
.genng-btn{
  padding:8px 14px;border-radius:12px;font-size:13px;cursor:pointer;color:inherit;
  background:rgba(255,255,255,.56);border:1px solid rgba(255,255,255,.62);
  box-shadow:0 2px 8px rgba(16,18,24,.10),inset 0 1px 0 rgba(255,255,255,.8);
  transition:transform .16s ease,box-shadow .16s ease;
}
.genng-btn:active{transform:scale(.97);}
.genng-btn.primary{background:linear-gradient(180deg,rgba(76,141,255,.9),rgba(52,112,238,.94));color:#fff;border-color:rgba(255,255,255,.28);}
@media (prefers-color-scheme:dark){.genng-btn{background:rgba(255,255,255,.10);border-color:rgba(255,255,255,.14);box-shadow:inset 0 1px 0 rgba(255,255,255,.18);}}
.genng-seg{display:flex;gap:8px;flex-wrap:wrap;}
.genng-seg .genng-btn[aria-pressed="true"]{background:linear-gradient(180deg,rgba(76,141,255,.9),rgba(52,112,238,.94));color:#fff;}
</style>
</head>
<body>
<h1>无限N代</h1>
<div class="sub">液态玻璃预览 · 拖动滑块与开关试试手感</div>

<div class="genng-glass genng-card" data-reflect="specular">
  <div class="genng-title">状态</div>
  <div class="genng-row"><span class="genng-k">插件版本</span><span class="genng-v">3.0.14</span></div>
  <div class="genng-row"><span class="genng-k">当前策略</span><span class="genng-v">N3.6 白 无限</span></div>
  <div class="genng-row"><span class="genng-k">补丁</span><span class="genng-v">67/68</span></div>
  <div class="genng-row"><span class="genng-k">内置技能</span><span class="genng-v">35 个</span></div>
  <div class="genng-row" style="padding-top:12px;gap:8px;flex-wrap:wrap;justify-content:flex-start">
    <button class="genng-btn primary">一键开启</button>
    <button class="genng-btn">开关注入</button>
    <button class="genng-btn">还原补丁</button>
  </div>
</div>

<div class="genng-glass genng-card" data-reflect="specular">
  <div class="genng-title">反光风格</div>
  <div class="genng-seg" id="reflect">
    ${REFLECT_STYLES.map((s, i) => `<button class="genng-btn" data-id="${s.id}" aria-pressed="${i === 0}" title="${s.hint}">${s.label}</button>`).join('')}
  </div>
</div>

<div class="genng-glass genng-card" data-reflect="specular">
  <div class="genng-title">玻璃质感</div>
  <div class="genng-row"><span class="genng-k">模糊</span><input class="genng-slider" id="blur" type="range" min="0" max="40" value="22"></div>
  <div class="genng-row"><span class="genng-k">饱和</span><input class="genng-slider" id="sat" type="range" min="100" max="260" value="180"></div>
  <div class="genng-row"><span class="genng-k">圆角</span><input class="genng-slider" id="radius" type="range" min="0" max="32" value="${GLASS_TOKENS.radius}"></div>
  <div class="genng-row"><span class="genng-k">技能开关</span>
    <label class="genng-switch"><input type="checkbox" checked><span></span></label>
  </div>
</div>

<div class="genng-glass genng-card" data-reflect="specular">
  <div class="genng-title">策略档位</div>
  <div class="genng-seg">
    <span class="genng-chip">● N3.6</span>
    <span class="genng-chip">准则</span>
    <span class="genng-chip">N3</span>
    <span class="genng-chip">规范</span>
    <span class="genng-chip">高强</span>
  </div>
</div>

<script>
(function(){
  var cards = document.querySelectorAll('.genng-glass');
  document.getElementById('reflect').addEventListener('click', function(e){
    var b = e.target.closest('[data-id]');
    if(!b) return;
    this.querySelectorAll('[data-id]').forEach(function(x){ x.setAttribute('aria-pressed', String(x === b)); });
    cards.forEach(function(c){ c.setAttribute('data-reflect', b.dataset.id); });
  });
  function bind(id, apply){
    var el = document.getElementById(id);
    el.addEventListener('input', function(){ apply(el.value); });
    apply(el.value);
  }
  bind('blur', function(v){ cards.forEach(function(c){ c.style.backdropFilter = 'blur('+v+'px) saturate('+document.getElementById('sat').value+'%)'; c.style.webkitBackdropFilter = c.style.backdropFilter; }); });
  bind('sat', function(v){ cards.forEach(function(c){ c.style.backdropFilter = 'blur('+document.getElementById('blur').value+'px) saturate('+v+'%)'; c.style.webkitBackdropFilter = c.style.backdropFilter; }); });
  bind('radius', function(v){ cards.forEach(function(c){ c.style.borderRadius = v+'px'; }); });
})();
</script>
</body>
</html>
`

fs.writeFileSync(out, html, 'utf8')
console.log('已生成：' + out)
console.log('大小：' + (Buffer.byteLength(html) / 1024).toFixed(1) + ' KB')
console.log('用浏览器打开即可预览（手机也能开）')
