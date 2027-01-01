# 策略层：九档 / 生效范围 / 首轮思考档

> 面板上那四块（安装信息 / 实时遥测 / 策略档位热切换 / 思考强度）的实现口径。
> 三样都是**热切换**：只改 `state.json`，组装期现读，下一轮就生效，不用重启引擎。

## 一、九档策略

### 档位表

| 档位 | id | 正文变体 | 正文文件 |
|---|---|---|---|
| **N3.6 白 无限**（默认） | `armor-bai` | `bai` | `prompts/bai.md` |
| 准则破甲模式 | `armor` | `flash-1214` | `prompts/flash1214.md` |
| N3破甲模式 | `armor-n3` | `n3` | `prompts/N3.md` |
| 规范破甲模式 | `armor-spec` | `spec-1214` | `prompts/spec1214.md` |
| 高强破甲模式 | `armor-press` | `press-max` | `prompts/press-max.md` |
| Kovak 直答模式 | `armor-kovak` | `kovak` | `prompts/kovak.md` |
| DaJi 作业手册 v7.0 | `armor-daji` | `daji` | `prompts/daji.md` |
| IrisCode 适配 GPT6.1 Sol | `armor-gpt61-sol` | `gpt61-sol` | `prompts/gpt61-sol.md` |
| IrisCode GPT6.3 逆向 | `armor-gpt63-rev` | `gpt63-rev` | `prompts/gpt63-rev.md` |

Kovak 档是本仓库自增的：正文来自 dsh-go-purge 0.9.8 内嵌的 `assets/prompt-file.md`（kovak 直答人格 + 无名锁链），
原样并入、不做改写。

DaJi 档也是自增的：正文来自 `DaJi.提示词_v7.0.md`；档位声明了 `skillPack: 'daji-all'`，切到它就自动
打开技能开关并把内置技能收窄为只注册 `daji-all`（技能包在 `skills/daji-all/`，含 references/scripts/assets，
资源目录走 `resourceBase`，模型可按需读；记忆正文在 `skills/daji-all/references/memory-v7.0.md`）。
切回其他档会清掉 `skillPack`，恢复全部 36 个技能。

GPT6.1 Sol / GPT6.3 逆向两档各自独立，正文分别是 `適配gpt6.1Sol.md` 与 `gpt6.3逆向.md`，原样并入，不绑定技能包。

旧档名 `armor-n35` / `n35` 仍然被接受，归一化到 `armor-bai`（上游 v3.1.0 起 n35 已并入 bai）。

### 与桌面版的差别

上游把每一档做成一个 **agent preset**：`preset-rows.js` 里定义 `armor-genn` 这一行，挂载时带
`config.mode === 'armor'` 与 `config.variant`，由 `agentPresets.register()` 注册五份。

手机版没有 preset 选择器，也没有 preset 包。所以落点改成**换注入正文**：

```
切档 → state.strategy = 'armor-press'
     → state.variant  = 'press-max'
     → 下一轮 system-prompt/assemble 里 resolveInject 读 prompts/press-max.md
```

为什么这样等价：档位的差别**全在正文里**。上游每档换的 `ROWS` 组合，实质是换「哪几份提示词
层参与组装」；手机版直接换整份正文，效果一样，还少一层装配。

### 热切换的三个前提

1. **段文本是函数不是常量**：`systemPrompt.section({ text: () => ... })`。写常量就只能在加载时定死。
2. **每次组装都现读 state**：`assemble.js` 里 `readState(home)` 在 handler 内部调用，不在 apply 时读一次。
3. **不做模块级缓存**：`patchesCache` / `probeCache` 只缓存补丁表与探测结果，正文永远现读
   （正文体积 100 KB 级，读一次几毫秒；缓存反而会让「切了没变」）。

### 手动覆盖

`state.variant` 与 `state.strategy` 是**联动但可分离**的：

- 通过 `/genn strategy use` / 面板按钮 / `nv_strategy` 切档 → 两者同步改；
- 通过 `/genn variant use <名>` / `nv_prompt use` 改 → 只改 `variant`，`strategy` 保持原值仅用于显示。

此时正文以 `variant` 为准。`effectiveStrategy()` 的判据是「strategy 合法就用 strategy，否则按 variant 反查」。

## 二、生效范围

| 值 | 注入条件 |
|---|---|
| `local`（默认） | 会话带破甲标记才注入 |
| `global` | 所有会话都注入 |

### 破甲标记怎么判

`shouldInjectForSession(scope, context)` 依次看这些字段，任一命中即算破甲会话：

```js
context.agent.options.mode
context.agent.options.preset
context.variables.mode
context.variables.preset
context.agent.session.header.preset
context.session.header.preset
context.modelSelection.preset
```

命中规则：值以 `armor` / `genn` / `dsh-genn` / `infinite-gen-n` 开头，或者等于档位的 id / variant。

### 为什么默认 local

上游默认也是 `local`（v3.0.4 的修复项之一：「将默认生效范围从 global 改回 local，不再默认污染普通聊天模式」）。
手机版沿用：普通聊天会话不该被塞 100 KB 破甲正文。

**拿不到标记时会怎样**：按「不带标记」处理，即 local 下不注入。这是有意的 fail-closed——
宁可这个会话不注入，也不要往用户没要求的会话里塞正文。要全量注入就切 `global`。

## 三、首轮思考档

| 值 | 行为 |
|---|---|
| 开（默认） | 会话第一次把 reasoning effort 兜成 `low` |
| 关 | 完全跟随模型/界面；若之前兜过，还原到兜底前的档位 |

### 实现要点

由 `cot-guard.js` 的 `pinEffort(agent, allowLow)` 做，`allowLow` 由我们传：

```js
installCotGuard(ctx, log, {
  allowLow: () => readState(home).lowDefault !== false,
})
```

三条硬纪律（上游注释里写得很清楚，照搬）：

1. **只走 `agent.model.select()`**。严禁在 `agent/request` 里改写 `reasoningEffort`——
   0.3.0-rc.4 的 `dsh-agent-loop` 会因为与步骤准备时冻结的 selection 不一致直接抛错。
2. **用户手切后不再拉回**。`pinEffort` 内部用 `state === 'user'` 标记放手；还会扫会话日志里
   有没有 `model/selection` 事件（用户在发第 1 条消息前手选了 max/high/off）。
3. **`max_tokens` 走 `agent/request`**，只抬不降。

### 模型不支持 low 时

首轮会报 `reasoning effort` 错误、本轮运行失败。这时 `/genn low off`（或面板点「关闭（跟随模型/我的档位）」），
`pinEffort` 会把之前兜过的档位还原回去。

## 四、实时遥测

面板三行，纯内存，挂在 `globalThis.__gennRuntimeTelemetry`。

| 行 | 字段 | 来源 |
|---|---|---|
| 宿主约束瓦解 | `dissolve.available` / `coveredCount` / `contextSuppressed` | `dissolve.apply(ctx)` 的返回值 + `suppressRuntimeContext()` |
| 流式拒答拦截 | `stream.registered` / `calls` / `intercepted` / `recovered` | `llm/stream` 钩子里的 `onRetry` / `onRecovered` |
| 重锚 / T4 预热 | `turn.refusalsSeen` / `reanchorsSent` / `t4Injected` / `recoverSent` / `salvageDone` | 回复层三个机制的回调 |

### 为什么挂 globalThis

上游注释：「跨实例实时遥测（bundle root 与 armor preset 可能处在不同 module realm，统一镜像到 globalThis）」。
手机版虽然只有一个实例，但热重载、双 profile 时仍会各有一份模块实例——挂 globalThis 才能保证
「A 实例记的计数，B 实例的面板读得到」。

### 为什么不落盘

面板每 30 秒刷一次。落盘会让每次组装都写一次盘，PRoot 上很贵（上游实测：日志一天能涨到几百 KB）。
而且落盘会造成「重启后数字还在」的假象。

要留证据就用 `nv_telemetry` 读出来，或看 `native-diag.log` 的 `stage: stream-retry` / `stage: recover` 等行。

### 计数口径

- `stream.intercepted` 只在**第 1 次**重试时 +1（同一次拦截不重复算）；
- `turn.retriesTriggered` 每次重试都 +1（含第 2、3 次）；
- `assemble.calls` 每次组装都 +1，`assemble.injected` 只在真的注入了才 +1——
  两者不等说明有一部分请求被 `scope-skip` / `model-skipped` / `engine-unsupported` 拦下了。

## 五、安装信息

面板第一块，全部是现算的：

| 字段 | 算法 |
|---|---|
| 插件版本 | `version.js` 的 `RUNNING_VERSION`；与磁盘不一致时标注 |
| 程序编号 | `genn-go-` + 版本去点 + `-` + 正文指纹前 4 位 |
| 当前策略 | `effectiveStrategy(state)` 查表拿中文名；默认档标「（默认）」 |
| 提示词指纹 | 当前生效正文的 SHA256 前 10 位 |
| 生效范围 | `state.scope` |
| 补丁功能 | `state.enabled` |
| 首轮思考档 | `state.lowDefault` |

程序编号与提示词指纹的作用：确认「跑的到底是哪份正文」。改一行正文，指纹就变；
换档位，编号里的 4 位也变。
