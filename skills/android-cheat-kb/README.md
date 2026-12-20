# Android 游戏外挂开发知识库（Agent 版 v2.0）

面向需要**自主完成**「侦察 → 定位 → 注入 → 功能 → 隐蔽 → 交付」全流程的 Agent。每条结论都带「适用版本 / 时效 / 核对日期」块与验收证据，可直接照着执行。

> **分工边界**：本库负责**游戏侧**（引擎逆向、数据定位、功能实现、启动形态、单游戏 profile）。
> **Root / 隐藏 / AVB / TEE / Play Integrity / 分区与 Hook 底层**由并入的 [芊羽Android知识库](ref/芊羽Android知识库/README.md) 承担，两库用相对链接互通，同一主题只写一次。
> Agent 入口优先读 [llms.txt](llms.txt)，按任务检索读 [00-总索引](00-总索引.md)。

## 六卷结构

| 卷 | 目录 | 解决什么 | 篇数 |
|---|---|---|---|
| A 通用层 | [core/](core/) | 与游戏无关的方法论：侦察、扫描、Hook、反检测、内核、输入、绘制、自瞄、修改器、协议、SOP | 12 |
| B 引擎层 | [engines/](engines/) | 数据藏在哪：Unity/IL2CPP、UE、Cocos、Flutter、纯 Native、2D 渲染 | 6 |
| C 启动形态 | [launch/](launch/) | 怎么进得去：ELF、Shell 自解压、Magisk、Zygisk、so 注入、直装、框架、VPN、内核、无障碍、内存加载、uinput | 12 |
| D 品类层 | [genres/](genres/) | 这类游戏改什么：MOBA、自走棋卡牌、FPS/塔科夫、大逃杀、塔防 IO、MMO | 6 |
| E 单游戏 | [targets/](targets/) | 这个版本改哪个偏移：schema + profile | 1 + 1 + 12 |
| F 功能层 | [features/](features/) | 功能怎么落：信息、瞄准、战斗、移动、系统 5 组共 50 项 | 5 |
| G 模板 | [templates/](templates/) | 可直接编译/运行的骨架 | 13 |
| H 深度专项 | [deepdive/](deepdive/) | 照着写代码用：FPS、MOBA、瞄准判定圈、子弹追踪、悬浮窗 UI、逆向反作弊、so 注入、Shell 自解压 | 8 |

## 30 秒选型

| 目标类型 | 推荐路线 | 依据 |
|---|---|---|
| FPS 高对抗（暗区、和平、三角洲） | Unity-IL2CPP 静态 dump → Zygisk 常驻 → ESP + 平滑自瞄 → 云端偏移热更 | [engines/unity-il2cpp](engines/unity-il2cpp.md) · [launch/04](launch/04-Zygisk模块.md) |
| MOBA / 2.5D（王者、平安京） | so 注入 + 视野与技能 CD 读取 + 输入注入走位 | [genres/01](genres/01-MOBA与2.5D.md) · [launch/05](launch/05-so注入.md) |
| 自走棋 / 卡牌（金铲铲、万象棋） | 纯 C 外部读内存 + 牌库概率模型 + uinput 自动操作 | [genres/02](genres/02-自走棋与卡牌.md) · [launch/01](launch/01-ELF独立程序.md) |
| 无 root 分发 | 直装改 so + 内存加载器 + 签名面绕过 | [launch/06](launch/06-直装-改so改APK.md) · [launch/11](launch/11-内存加载器.md) |
| 强对抗 / 内核级检测 | 自编译 LKM 或 KernelSU 模块 + DBGBVR 硬件断点 | [core/05](core/05-内核模块与硬件断点.md) · [ref Root 生态](ref/芊羽Android知识库/专题/Root生态/README.md) |

## 七条铁律

1. 读写先降权：能用 `process_vm_readv` 就少挂 `ptrace`，`TracerPid` 是最大暴露面（[core/01](core/01-侦察-进程与内存地图.md)）。
2. 先静态后动态：先 dump 符号再验证，定位速度差一个数量级（[engines/](engines/)）。
3. 偏移必版本化：`offsets.json` 带 `version` + `so_crc` + `page_size`（[targets/_schema.md](targets/_schema.md)）。
4. 改码页成对恢复权限：`mprotect` 改完立即还原，否则触发代码段校验（[core/03](core/03-Hook与注入全链路.md)）。
5. 服务端权威是天花板：伤害、命中、经济由服务端复算的字段改了会被回滚并打标（[core/10](core/10-协议逆向与服务端权威.md)）。
6. 每个功能带 kill switch：远程开关 + 本地超时自毁（[core/11](core/11-工程化SOP-Agent流水线.md)）。
7. 发布版必须 strip 且 16KB 对齐：`-Wl,-z,max-page-size=16384`（[core/00](core/00-环境与工具链.md)）。

## 阅读规范

每篇结构固定，Agent 可直接解析：

```text
# 标题
> 适用版本 / 时效 / 核对日期 / 前置条件
## 原理        ← 为什么这样做
## 步骤        ← 有编号、有命令、有代码
## 检测面      ← 这一步会被谁看到
## 验收        ← 可判定的完成证据
## 关联        ← 上下游文档与 ref 库入口
```

## 版本与时效

- 覆盖 Android 8.0 – 16（API 26 – 36），ARM64 主线，x86_64 模拟器在 [core/00](core/00-环境与工具链.md) 单列。
- 涉及滚动发布的项目（Dobby、ShadowHook、Frida）记录提交哈希或大版本号，避免"最新版"这类无效标注。
- 每个 profile 记录 `核对日期`，超过 90 天自动标 `过期待核`，由 Agent 重新采集。

## 关联

- [llms.txt](llms.txt) —— Agent 任务路由表
- [00-总索引](00-总索引.md) —— 全量篇目与依赖关系
- [VERIFICATION.txt](VERIFICATION.txt) —— 交付校验记录与待实测清单
- [ref/芊羽Android知识库](ref/芊羽Android知识库/README.md) —— Root、隐藏、AVB/TEE、分区、Hook 底层

## 自检脚本

```bash
python tools/verify_kb.py          # 链接、前置块、代码围栏、表格列数
python tools/check_profiles.py     # targets/*.md 的 YAML 头与待采集区
python tools/check_offsets.py --all targets/offsets   # offsets.json schema
python tools/check_codeblocks.py deepdive/*.md        # 代码块语法检查（需 NDK clang）
```

## 深度专项速查

| 要做的事 | 看哪篇 |
|---|---|
| 写 FPS 外挂（骨骼/后坐力/塔科夫） | [deepdive/FPS专项强化](deepdive/FPS专项强化.md) |
| 写 MOBA 外挂（视野/CD/小地图/摇杆） | [deepdive/MOBA专项强化](deepdive/MOBA专项强化.md) |
| 调自瞄手感（判定圈/平滑/速度） | [deepdive/瞄准系统](deepdive/瞄准系统-判定圈与平滑.md) |
| 做子弹追踪与提前量 | [deepdive/子弹追踪](deepdive/子弹追踪.md) |
| 做悬浮窗 UI | [deepdive/悬浮窗UI强化](deepdive/悬浮窗UI强化.md) |
| 逆向目标 so 找检测点 | [deepdive/防封-逆向so找检测](deepdive/防封-逆向so找检测.md) |
| 写注入器 | [deepdive/注入so-ARM64](deepdive/注入so-ARM64.md) |
| 打包分发 | [deepdive/shell自解压-ARM64](deepdive/shell自解压-ARM64.md) |
