/**
 * glass.js — 液态玻璃视觉层（供 lib/client.js 使用）。
 *
 * 来源参考：Qyin24/qyin-liquid-glass v2.0 的质感思路（三种反光风格、滑块、开关），
 * 按本插件的面板结构重写。不引入任何依赖，纯 CSS-in-JS + 少量 DOM 操作。
 *
 * 液态玻璃的四个可感知要素，缺一个就退化成「毛玻璃」：
 *   1. backdrop-filter: blur + saturate   —— 背景模糊与饱和提亮
 *   2. 多层内阴影 + 高光斜边              —— 玻璃厚度感
 *   3. 边缘高光（::before 的 1px 渐变线）  —— 玻璃切面
 *   4. 反光带（::after 的斜向渐变）        —— 液态流动感
 *
 * 三种反光风格：
 *   specular —— 左上强反光，最像真玻璃（默认）
 *   diffuse  —— 均匀柔光，适合深色底
 *   rim      —— 只有边缘一圈亮，最克制
 *
 * 无障碍：prefers-reduced-motion 时不跑动效；prefers-reduced-transparency 时
 * 退化成不透明背景（这条在低端安卓上很重要，blur 很吃 GPU）。
 */

/** 主题色板。跟随宿主深浅色，用 CSS 变量而不是硬编码。 */
export const GLASS_TOKENS = {
  // 玻璃本体的半透明度：太高会看不清背景，太低就看不出玻璃
  tintLight: 'rgba(255,255,255,0.62)',
  tintDark: 'rgba(28,30,36,0.58)',
  // 边框高光：左上亮、右下暗，制造厚度
  rimLight: 'rgba(255,255,255,0.72)',
  rimDark: 'rgba(255,255,255,0.10)',
  // 内阴影：上方亮（受光面）、下方暗（背光面）
  innerTop: 'inset 0 1px 0 rgba(255,255,255,0.55)',
  innerBottom: 'inset 0 -1px 0 rgba(0,0,0,0.06)',
  // 外投影：贴着底面的软阴影，不是均匀外发光
  drop: '0 8px 32px rgba(16,18,24,0.12), 0 2px 8px rgba(16,18,24,0.06)',
  // 反光带渐变（specular 风格）
  specular: 'linear-gradient(135deg, rgba(255,255,255,0.42) 0%, rgba(255,255,255,0.06) 28%, rgba(255,255,255,0) 52%)',
  diffuse: 'linear-gradient(180deg, rgba(255,255,255,0.24) 0%, rgba(255,255,255,0.04) 40%, rgba(255,255,255,0) 70%)',
  rim: 'linear-gradient(90deg, rgba(255,255,255,0) 0%, rgba(255,255,255,0.30) 18%, rgba(255,255,255,0.30) 82%, rgba(255,255,255,0) 100%)',
  radius: 18,
  radiusSm: 12,
}

/** 把 tokens 拼成一段 CSS 文本（注入一次，靠 class 复用）。 */
export function glassCss(ns = 'genng') {
  const t = GLASS_TOKENS
  return `
.${ns}-glass{
  position:relative;
  background:${t.tintLight};
  -webkit-backdrop-filter:blur(22px) saturate(180%);
  backdrop-filter:blur(22px) saturate(180%);
  border-radius:${t.radius}px;
  box-shadow:${t.drop}, ${t.innerTop}, ${t.innerBottom};
  border:1px solid rgba(255,255,255,0.34);
  overflow:hidden;
  isolation:isolate;
}
.${ns}-glass::before{
  content:'';
  position:absolute;
  inset:0;
  border-radius:inherit;
  padding:1px;
  background:linear-gradient(135deg,${t.rimLight} 0%,${t.rimDark} 40%,${t.rimDark} 60%,${t.rimLight} 100%);
  -webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);
  -webkit-mask-composite:xor;
  mask-composite:exclude;
  pointer-events:none;
  z-index:2;
}
.${ns}-glass::after{
  content:'';
  position:absolute;
  inset:0;
  border-radius:inherit;
  background:${t.specular};
  pointer-events:none;
  z-index:1;
  transition:background .4s ease;
}
/* 三种反光风格：specular 是默认值，也显式写一条——
   否则切到 diffuse 再切回来时，没有规则能把 ::after 恢复成高光渐变。 */
.${ns}-glass[data-reflect="specular"]::after{background:${t.specular};}
.${ns}-glass[data-reflect="diffuse"]::after{background:${t.diffuse};}
.${ns}-glass[data-reflect="rim"]::after{background:${t.rim};}
.${ns}-glass>*{position:relative;z-index:3;}

@media (prefers-color-scheme:dark){
  .${ns}-glass{
    background:${t.tintDark};
    border-color:rgba(255,255,255,0.14);
    box-shadow:0 8px 32px rgba(0,0,0,0.42), inset 0 1px 0 rgba(255,255,255,0.16), inset 0 -1px 0 rgba(0,0,0,0.24);
  }
  .${ns}-glass::after{opacity:.55;}
}

/* 低端机 / 省电模式：blur 很吃 GPU，退化成不透明 */
@media (prefers-reduced-transparency:reduce){
  .${ns}-glass{
    -webkit-backdrop-filter:none;
    backdrop-filter:none;
    background:rgba(250,250,252,0.96);
  }
  @media (prefers-color-scheme:dark){
    .${ns}-glass{background:rgba(26,28,34,0.97);}
  }
}

@media (prefers-reduced-motion:reduce){
  .${ns}-glass::after{transition:none;}
  .${ns}-glass{transition:none;}
}

/* 液态玻璃的滑块：轨道用内阴影压出凹槽，拇指用玻璃球 */
.${ns}-slider{
  -webkit-appearance:none;appearance:none;
  width:100%;height:28px;background:transparent;cursor:pointer;
}
.${ns}-slider::-webkit-slider-runnable-track{
  height:8px;border-radius:999px;
  background:linear-gradient(180deg,rgba(0,0,0,0.10),rgba(255,255,255,0.28));
  box-shadow:inset 0 1px 2px rgba(0,0,0,0.18), inset 0 -1px 0 rgba(255,255,255,0.5);
}
.${ns}-slider::-webkit-slider-thumb{
  -webkit-appearance:none;appearance:none;
  width:22px;height:22px;margin-top:-7px;border-radius:50%;
  background:radial-gradient(circle at 32% 28%,#fff 0%,rgba(255,255,255,0.86) 42%,rgba(232,236,244,0.9) 100%);
  box-shadow:0 2px 6px rgba(16,18,24,0.28), inset 0 1px 0 rgba(255,255,255,0.9), inset 0 -1px 2px rgba(0,0,0,0.08);
  border:none;
}
.${ns}-slider::-moz-range-track{
  height:8px;border-radius:999px;
  background:linear-gradient(180deg,rgba(0,0,0,0.10),rgba(255,255,255,0.28));
}
.${ns}-slider::-moz-range-thumb{
  width:22px;height:22px;border-radius:50%;border:none;
  background:radial-gradient(circle at 32% 28%,#fff 0%,rgba(232,236,244,0.92) 100%);
  box-shadow:0 2px 6px rgba(16,18,24,0.28);
}

/* 玻璃开关 */
.${ns}-switch{
  position:relative;display:inline-block;width:52px;height:30px;flex:none;
}
.${ns}-switch input{opacity:0;width:0;height:0;position:absolute;}
.${ns}-switch span{
  position:absolute;inset:0;border-radius:999px;cursor:pointer;
  background:linear-gradient(180deg,rgba(0,0,0,0.14),rgba(0,0,0,0.06));
  box-shadow:inset 0 1px 3px rgba(0,0,0,0.22), inset 0 -1px 0 rgba(255,255,255,0.36);
  transition:background .25s ease;
}
.${ns}-switch span::before{
  content:'';position:absolute;width:24px;height:24px;left:3px;top:3px;border-radius:50%;
  background:radial-gradient(circle at 32% 28%,#fff 0%,rgba(238,241,247,0.96) 100%);
  box-shadow:0 2px 6px rgba(16,18,24,0.3), inset 0 1px 0 rgba(255,255,255,0.9);
  transition:transform .25s cubic-bezier(.34,1.56,.64,1);
}
.${ns}-switch input:checked + span{
  background:linear-gradient(180deg,rgba(76,141,255,0.82),rgba(58,120,240,0.9));
}
.${ns}-switch input:checked + span::before{transform:translateX(22px);}
`
}

/** 注入一次样式（重复调用安全）。 */
export function injectGlassStyle(doc, ns = 'genng') {
  if (!doc || typeof doc.getElementById !== 'function') return false
  // 残缺 doc（有 getElementById 但没 createElement/head）要安全退出，不能抛
  if (typeof doc.createElement !== 'function') return false
  const id = ns + '-glass-style'
  if (doc.getElementById(id)) return false
  const style = doc.createElement('style')
  if (!style) return false
  style.id = id
  style.textContent = glassCss(ns)
  const head = doc.head || doc.documentElement
  if (!head || typeof head.appendChild !== 'function') return false
  head.appendChild(style)
  return true
}

/** 反光风格：specular / diffuse / rim */
export const REFLECT_STYLES = [
  { id: 'specular', label: '高光', hint: '左上强反光，最像真玻璃' },
  { id: 'diffuse', label: '柔光', hint: '均匀柔光，适合深色背景' },
  { id: 'rim', label: '描边', hint: '只亮边缘一圈，最克制' },
]

/** 校验并归一化反光风格。 */
export function normalizeReflect(v) {
  const s = String(v || '').trim()
  return REFLECT_STYLES.some((x) => x.id === s) ? s : 'specular'
}
