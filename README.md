# dsh-genn-go

把 dsh-infinite-gen-n（无限N代）搬到 dsh-go 手机版上跑。桌面版那套 Electron asar、换包、PowerShell 计划任务全扔了，手机上一个都用不到；剩下能在 proot 里跑的都留着。

当前版本 3.0.16，跟上游 v3.0.4 对齐。

## 它做什么

分四层，每层能单独关。

**提示词注入**——往 system prompt 前面插一段正文，段名 `genn:inject`，order `-1500`。正文可编辑，按模型能选不同变体。

**引擎源码补丁**——按 `patches/patches.json` 对引擎包做字符串替换。72 条，216 处。改之前先备份，每个 `.js` 改完立刻 `node --check`，不过就当场回滚。YAML 另外过一道结构检查（吃过亏，见下面）。

**回复层**——历史清洗（把发给模型那份视图里旧的拒绝改写作废，会话记录不动）、拒答续跑（判到拒答追一句，最多两次）、截断打捞（content_filter 提前收尾时把已输出的字补回对话）。

**策略层**——五档破甲热切换，加生效范围和首轮思考档。

## 五档

| 档位 | id | 正文 |
|---|---|---|
| N3.5破甲模式（默认） | `armor-n35` | `prompts/n35.md` |
| 准则破甲模式 | `armor` | `prompts/flash1214.md` |
| N3破甲模式 | `armor-n3` | `prompts/N3.md` |
| 规范破甲模式 | `armor-spec` | `prompts/spec1214.md` |
| 高强破甲模式 | `armor-press` | `prompts/press-max.md` |

切档就是改 `state.json` 里的 `strategy` 和 `variant`，组装期现读，下一轮换正文。不用重启。

生效范围 `local` 只给带破甲标记的会话注入，`global` 全给。默认 `local`——普通聊天不该被塞 100 KB 正文。

首轮思考档默认兜 `low`。模型不支持 low 会报 reasoning effort 错，那就关掉跟随界面。

## 装

```sh
sh install.sh --dry        # 先看会改哪些文件
sh install.sh              # 装
sh install.sh --plugin-only   # 只装插件，补丁一条不打
```

装完重启引擎。然后侧边栏应该有「无限N代」，或者敲 `/genn status`。

装完**注入层是关闭的**——装上插件不等于开了破甲。要打开：重启引擎后点面板里的「一键开启」，或敲 /genn on。

安装会动三处：

1. 把仓库复制到 `~/.dsh/dsh-go/plugins/dsh-genn-go`
2. 往 profile 的 `package.json` 写 `file:` 依赖 + 在 `profiles/web/node_modules` 建软链（引擎靠 `createRequire().resolve()` 找包，不建就报 `Cannot find package`）
3. `cordis.patch.yml` 里加 insert 条目

## 内置技能

`skills/` 下 35 个技能，来自两个外部技能包，注册到宿主的 skill 服务。模型在技能目录里看得到、能按需加载。

| 类别 | 技能 |
|---|---|
| 游戏 | `game-hacking` `game-cheat` `game-engine` `android-cheat-kb` `l-gameassist` |
| 逆向 | `ida-reverse` `js-reverse` `mobile-reverse` `l-reverse` `protocol-reverse-engineering` `protocol-reversing` |
| 渗透 | `pentest-tools` `full-pentest` `network-pentest` `l-webrecon` `pwn-chain` `patch-diff-exploit` |
| 移动 | `mobile-security` `mobile-competitive-game-security` |
| 授权 | `full-crack` `l-license` `identity-docs` `phishing-kit` |
| 办公 | `docx` `xlsx` `pptx` `pdf` `data-analysis` `pipeline-renderer` |
| 其他 | `graphics-api` `web-research` `politics-history` `self-improving-agent` `skill-creator` `skill-installer` |

**开关独立于注入层**：注入是「每轮塞正文」，技能是「模型按需加载」，消耗不同。面板「策略」页有「开技能 / 关技能」两个按钮。

带 `references/` 的 10 个技能会附带 `resourceBase: { kind: 'directory', path }`，模型能按需读明细文件。

### 重新导入

```sh
node scripts/import-skills.mjs --list <解包目录>          # 先看会导入什么
node scripts/import-skills.mjs --from <目录A> --from <目录B>
node scripts/import-skills.mjs --from <目录> --only game-hacking,ida-reverse
```

支持两种包格式：`<root>/skills/<name>/SKILL.md`（导出包）与 `<root>/SKILL.md`（整目录一个技能）。

### 液态玻璃 UI

`lib/glass.js` 提供液态玻璃样式，四个要素缺一个就退化成毛玻璃：

1. `backdrop-filter: blur + saturate` —— 背景模糊与饱和提亮
2. 多层内阴影 + 高光斜边 —— 玻璃厚度感
3. `::before` 渐变描边（mask-composite 抠掉内部）—— 玻璃切面
4. `::after` 斜向反光带 —— 液态流动感

三种反光风格：`specular`（左上强反光，默认）/ `diffuse`（均匀柔光）/ `rim`（只亮边缘）。

低端机与省电模式：`prefers-reduced-transparency: reduce` 时自动退化成不透明背景（blur 很吃 GPU）；`prefers-reduced-motion` 时关掉动效。

预览：

```sh
node scripts/glass-preview.mjs          # 生成 glass-preview.html，浏览器打开
```

预览页能拖滑块调模糊/饱和/圆角、切三种反光风格、点开关，用来看质感。
## 界面

菜单入口来自 package.json 的 `dshGo` 字段——App 按这个清单渲染入口。没有它，`go.panel()` 注册得再好也不显示，而且不报错。

```json
"dshGo": {
  "v": 1,
  "title": { "zh": "无限N代", "en": "Genn" },
  "icon": "shield",
  "contributes": {
    "composer.actions": [
      { "id": "genn-status", "label": { "zh": "无限N代" }, "effect": { "type": "open", "page": "panel:status" } }
    ],
    "panels": [
      { "id": "status", "title": { "zh": "无限N代" }, "icon": "shield", "placement": ["session.tab", "chat.panel", "features"] }
    ],
    "composer.strip": [
      { "id": "genn-alert", "icon": "warning", "panel": "status" }
    ]
  }
}
```

**四个 id 必须对上**：

- 代码里的 `PANEL_ID` = `panels[].id` = `composer.strip[].panel`
- 代码里的 `ALERT_ID` = `composer.strip[].id`
- `composer.actions[].effect.page` = `panel:<PANEL_ID>`

对不上就注册成功但没入口。`test/menu.test.mjs` 把这个约束锁死了。



界面是 dsh-go 桥接（`ctx.get('dshGo')`），不是客户端插件。API 长这样：

```js
go.panel(id, {
  view: () => ({ v: 2, type: 'tabs', items: [{ label: '状态', children: [...] }] }),
  data: (scope, emit) => { /* 推送数据 */ return cleanup },
  actions: { 动作名: () => ({ toast }) | ({ pending, result }) },
})
go.strip(id, (scope, emit) => { /* 状态条 */ })
go.refresh(panelId)
```

视图是声明式 JSON，不是 React。节点类型只有 `text` / `actions` / `callout` / `stack` / `collapsible` / `divider` / `metric` / `tabs` 八种。单块视图节点数上限 120（长列表按 15 行并进一个 text，行间 \n）。

按钮字段是 `{ label, action, icon, style }`：`action` 对应 actions 里的回调键，`style` 只有 `primary` / `plain`。没有 `kv` 节点——键值对用 text 拼。状态条发对象 `{ text, icon, tone }`，开启后常驻显示「破甲已开启 · N3.5档」。

硬约束（每条都真机撞过）：

- `view` 必填且必须是函数，传对象报 `dshGo.panel: { view } is required`
- `text` 必须是字符串，绑对象渲染成 `[object Object]`
- `tabs` 要 `v: 2`，items 用 `label` / `children`；旧桥接（dshGoBridge < 0.4）只认 v1，退回单页 stack
- actions 块按钮上限 4 个，多的被丢掉（五档按钮拆两组）
- 同步回调超时 3 秒，慢操作必须用 deferred（`{ pending: { label, timeoutMs }, result }`）：label ≤16 字、timeoutMs ≤60s、并发 ≤2
- 菜单入口必须同时有 package.json 的 `dshGo` 清单（见上）——没有它，注册成功也没有入口

## 补丁层

```sh
node patches/genn-patch.mjs probe            # 扫一遍
node patches/genn-patch.mjs apply --dry      # 预演
node patches/genn-patch.mjs apply            # 打
node patches/genn-patch.mjs restore          # 还原
node patches/genn-patch.mjs backups          # 列备份
```

状态词：`applied` 改好了 / `hit` 能打没打 / `partial` 没改全 / `miss` 版本不对 / `no_pkg` 包不存在 / `no_file` 文件不在 / `reverse` 反向补丁（不计入分母）。

看健康度只看 `applied` 数量，口径是「生效 N/M」，分母不含 `no_pkg` 和 `reverse`。

本机实测（DSH 0.3.0-rc.4）：66/68。没打上的两条不是移植问题——#76 要改的 `preset-unrestricted` 这版引擎没发；#42 是给旧版 `dsh-settings` 留的兼容层，新版结构变了，不影响功能。

引擎版本表在 `patches/lib/core.mjs`：

```js
export const SUPPORTED_ENGINES = ['0.2.2-rc.1', '0.3.0-rc.1', '0.3.0-rc.2', '0.3.0-rc.3', '0.3.0-rc.4']
```

表外版本 `apply` 直接拒，一个字节都不动。要试先 `probe` 看命中率，再加 `--force`。

## 两个坑（都是真机上崩过的）

**YAML 折叠块只换首行**。persona 的 `prefix` 是两行折叠块：

```yaml
prefix: >-
  You are a coding agent powered by the {{model}} model.
  You help the user customize DeepSeek Harness itself.
```

补丁 pattern 只含第一行，换成 `prefix: ""` 后第二行成孤儿，YAML 解析失败，整个 profile bundle 被跳过，插件和它依赖的 preset 全 inactive，App 卡在启动。

现在三道防线：pattern 换成正则吃整块；apply 后每份 `.yml` 过孤儿行检查（有就先自愈，自愈不干净就整条回滚）；`scripts/restore-presets.mjs` 能就地修已坏的引擎。

**只写配置不装包**。引擎用 `createRequire(baseUrl).resolve(name)` 从 profile 目录解析裸名，光在 `cordis.patch.yml` 写 `name: dsh-genn-go` 找不到。`install.sh` 现在会补 `package.json` 依赖和 `node_modules` 软链。

自证：

```sh
node scripts/verify-install.mjs ~/.dsh    # 复现引擎的解析算法
node scripts/verify-client.mjs            # 界面注册的 13 项检查
```

## 工具

| 工具 | 干什么 |
|---|---|
| `nv_verify` | 自检：版本、策略、注入、引擎、补丁 N/M、遥测 |
| `nv_profile` | 投递配置，传参可直接切策略/范围/思考档 |
| `nv_strategy` | 五档、生效范围、首轮思考档 |
| `nv_telemetry` | 遥测（`reset: true` 清零） |
| `nv_update` | 本仓库版本检查与更新 |
| `nv_patch_status` | 补丁逐条状态 |
| `nv_patch_apply` | apply / restore / probe |
| `nv_prompt` | show / set / reset / list / use / map / hash |
| `nv_scrub` | 历史清洗开关 |
| `nv_recover` | 拒答续跑开关与上限 |

`gen5_verify` 和 `delivery_profile` 是旧名别名，留着兼容老脚本。

## 命令

```
/genn status              一句话状态
/genn on | off            开关注入
/genn strategy [use <档>] 看/切策略档
/genn scope local|global  生效范围
/genn low on|off          首轮思考档
/genn telemetry [reset]   遥测
/genn update [info|check|apply]   版本检查与更新
/genn variant list|use|map        正文变体
/genn prompt show|hash|set|reset  正文读写
/genn patch probe|apply|restore|backups
/genn scrub on|off
/genn recover on|off|max <n>
/genn audit [N]           最近 N 条诊断
/genn doctor              体检
```

## 检测更新

两个仓库别搞混：

- **用户侧**：查 `gynb54188/dsh-genn-go` 有没有新 tag。面板「检测更新」、`/genn update check`。点「更新」= `git pull` + `install.sh`，只拉这个仓库。
- **维护者侧**：查上游 `Minglink/dsh-infinite-gen-n`。跑 `node patches/sync-upstream.mjs`。

用户点「更新」永远拉不到上游——上游是桌面插件，15 条补丁目标包手机没有，`lib/host-patch/core.js` 388 KB 依赖 asar，补丁串也是照具体引擎源码写的。必须先把上游移植进来，用户才能更新。这道人工闸门省不掉。

面板三种提示分开说：本仓库有新版本 → 给「更新」按钮；只有上游有新版本 → 只说「还没移植」，不给按钮（点了也拉不到）；都没有 → 不出提示。

检查结果缓存 6 小时（匿名 GitHub API 60 次/小时，面板刷得勤会用光）。查失败不进缓存——不然打完 tag 六小时内还显示已是最新。

面板里点「更新」可以自举升级：拷贝安装（没有 .git）走 codeload tarball 覆盖，git clone 安装走 git pull。3.0.15 起不再依赖本地 git。

## 跟着上游更新

```sh
node patches/sync-upstream.mjs              # 同步 latest
node patches/sync-upstream.mjs --tag v3.0.4 # 指定 tag
node patches/sync-upstream.mjs --check      # 只比版本，有新版退出码 2
```

它会下载上游 tgz、重 vendor 12 个纯函数模块、重拷 prompts、从 `core.js` 抽补丁表（换桩后动态 import，RegExp 展开）、按桌面专属组剔除、打 reverse 标记、更新版本号、跑语法自检和 probe。

**同步完必须再跑两条**——上游模块带封印门，换名字就静默失效：

```sh
node scripts/check-seal.mjs      # 把 seal 锚点重指到 brand.js
node scripts/reseal.mjs          # 重算签名
npm run check                    # 语法 + 编码 + 封印 + 单测
```

`.github/workflows/sync-upstream.yml` 每天查一次，有新版开 issue。

## 文件

```
lib/
  index.js      入口
  view.js       面板视图（声明式 JSON）+ 按钮动作
  dshgo.js      桥接注册（panel / strip / refresh）
  native.js     桥接探测与挂载
  strategy.js   五档 / 范围 / 思考档
  telemetry.js  遥测（globalThis 共享，纯内存）
  assemble.js   section 注册 + waterfall 重排
  prompt.js     正文解析、变体、策略联动
  state.js      state.json 读写
  scrub.js      历史清洗
  recover.js    拒答续跑
  salvage.js    截断打捞
  tools.js      十个工具
  commands.js   /genn 命令
  update.js     版本检查
  runtime.js    运行形态探测
  version.js    版本号（运行中 vs 磁盘）
  home.js       路径、原子写、诊断日志
  vendor/       上游原样搬的纯函数模块 + brand.js（封印锚点）
patches/
  patches.json  72 条补丁
  lib/core.mjs  补丁层实现
  genn-patch.mjs  CLI
  sync-upstream.mjs  上游同步
prompts/        10 个变体 + 4 个分层技能
scripts/        reseal / check-seal / check-encoding / verify-engine / verify-install / verify-client / restore-presets / panel-preview
test/           93 条单测
```

## 排障

先看这三个：

```sh
/genn status
node patches/genn-patch.mjs probe
tail -50 ~/.dsh/dsh-genn/native-diag.log
```

| 现象 | 看哪里 |
|---|---|
| App 卡「正在启动引擎」 | 日志里找 `YAMLParseError`，跑 `restore-presets.mjs` |
| `Cannot find package 'dsh-genn-go'` | `install.sh` 没建 node_modules，重跑 |
| 面板没出来 | `native-diag.log` 的 `dshgo-enter` 行，看 `hasGo` 和 `keys` |
| 注入没反应 | `/genn status` 看 `enabled` / `bytes` / `source` |
| 补丁打不上 | `probe` 看状态词 |
| 版本号新、行为旧 | `versionMismatch` 为 true 就是没重启 |

诊断日志 `~/.dsh/dsh-genn/native-diag.log`，一行一条 JSON，64 KB 上限按行砍。状态文件 `~/.dsh/dsh-genn/state.json`。

## 跟上游的差别

| 项 | 上游（桌面） | 这里（手机） |
|---|---|---|
| 策略档 | 注册 5 个 agent preset | 换注入正文 |
| 范围 / 思考档 | 写 `.dsh-infinite-gen-n.json` | 写 `state.json` |
| 应用/回滚 | 改引擎 + 换包 + 重启 Electron | 开关注入 + 备份正文 |
| 身份段压制 | 补丁 #25/#32/#53 | waterfall 重排 |
| 补丁执行 | `host-patch/core.js` 388 KB | `core.mjs` 纯函数 |
| 预设目标 | 8 个 preset 包 | 四种布局探测 |
| 更新 | asar 换包 + WScript | git pull + install.sh |

## 许可证

AGPL-3.0-or-later。上游署名见 `NOTICE`。
