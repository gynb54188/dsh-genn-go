/**
 * brand.js — 本移植的品牌常量（封印锚点）。
 *
 * 上游用 client.js 里的 FORUM_URL / WORKBENCH_TAB_LABEL 等字符串做防篡改锚点：
 * armor-rules.js 里存 SHA256，cot-guard / normalize / spoof-engine 读文件现算再比对。
 * 谁把插件换个名字重新发布，哈希对不上，这三个模块就自己关掉。
 *
 * 本移植保留这套机制，但**把锚点换成本仓库自己的身份**——不是伪造上游签名，
 * 而是让「有人把我的移植改名再发」同样会触发封印。
 *
 * 三个硬约束，改任何一条都会让 seal 静默失效：
 *   1. 值必须用**双引号**——seal 正则写的是 `"([^"]+)"`，单引号匹配不到；
 *   2. 变量名必须是 PROJECT_URL / WORKBENCH_TAB_LABEL / BRAND_ID（check-seal.mjs 改过的正则）；
 *   3. 改完跑 node scripts/reseal.mjs 重算 armor-rules.js 的 ORIGIN_SIGNATURES，
 *      再跑 node scripts/check-seal.mjs 确认「cot-guard 实际挂载钩子」不是 0。
 */

/** 插件显示名（与 package.json 的 dsh.name 一致） */
export const BRAND_NAME = "无限N代·手机版"

/** 品牌 id（与 package.json 的 dsh.id 一致） */
export const BRAND_ID = "dsh-genn-go"

/** 工作台页签名（面板顶部那个标签） */
export const WORKBENCH_TAB_LABEL = "无限N代·手机版"

/** 项目主页（与 package.json 的 dsh.repo 一致） */
export const PROJECT_URL = "https://github.com/gynb54188/dsh-genn-go"

/** 上游来源（署名，不参与封印） */
export const UPSTREAM_URL = "https://github.com/Minglink/dsh-infinite-gen-n"
