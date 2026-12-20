# 11 工程化 SOP：Agent 自主开发流水线

> **适用版本**：通用　**时效**：现行　**核对日期**：2026-12-05
> **前置条件**：无；本文件是整库的执行入口

## 原理

外挂开发失败的主因不是技术难度，而是**顺序错**：先写功能再找偏移、先注入再想隐蔽、先上线再想回滚。本 SOP 把工作拆成 12 个阶段，每阶段有明确产物与验收，**验收未过禁止进入下一阶段**。

## 1. 十二阶段总表

| # | 阶段 | 输入 | 产物 | 验收 |
|---|---|---|---|---|
| 1 | 目标画像 | 包名、版本 | `recon/<pkg>/<ver>.json` | 引擎/AC/abi/页大小四项确定 |
| 2 | 路线选型 | 画像 | `route.md`（选 A–G 路线 + 理由） | 与 AC 强度匹配 |
| 3 | 引擎逆向 | so + metadata | `dump/`（符号、类、字段） | 关键类字段偏移全部可读 |
| 4 | 数据定位 | dump | `offsets.json` | 通过 schema 校验 + 重启复现 |
| 5 | 注入通道 | 路线 | `launch/` 实现 | 目标进程内可执行自有代码 |
| 6 | 绘制/输出 | 注入 | ESP/菜单可用 | 帧时间增幅 < 2ms |
| 7 | 功能实现 | 偏移 + 通道 | 功能清单逐项 | 每项有独立验收用例 |
| 8 | 隐蔽加固 | 功能版本 | 检测面收敛 | [core/04](04-反检测与隐蔽工程.md) §6 全绿 |
| 9 | 稳定性 | 加固版 | 长跑记录 | 2 小时无崩溃/无告警 |
| 10 | 幻觉排除 | 全部文档与代码 | 审计报告 + 修正 | 见 §4 闸门 |
| 11 | 交付打包 | 通过审计的产物 | 发布包 + 说明 | 校验和、版本号、回滚脚本齐全 |
| 12 | 上线观测 | 发布包 | 遥测与开关 | 24h 内可一键关闭 |

## 2. 阶段产物规范

```text
project/
├─ recon/<pkg>/<ver>.json      # 画像（schema: targets/_schema.md）
├─ route.md                    # 选型与理由
├─ dump/                       # dump.cs / script.json / il2cpp.h
├─ offsets.json                # 偏移表（带 version + so_crc + page_size）
├─ src/                        # 外挂源码
├─ tests/                      # 每功能的验收用例
├─ audit/                      # 幻觉排除报告
└─ dist/                       # 发布包 + SHA256 + ROLLBACK.sh
```

## 3. 失败回退树

```text
注入失败
├─ ptrace attach 失败 → 检查 SELinux 域 / 目标 dumpable / 换 Zygisk
├─ dlopen 失败 → 检查 so 路径可读性 / 16KB 对齐 / 命名空间
└─ 注入成功但崩溃 → 检查时序（引擎初始化前）/ 线程上下文 / 栈对齐

偏移失效（版本更新）
├─ 先看 so_crc 是否变化 → 变了就重新 dump
├─ 静态偏移失效 → 切指针链
└─ 指针链也失效 → 回阶段 3 重做逆向

功能被检测
├─ maps 痕迹 → 内存加载（launch/11）
├─ 行为异常 → 降命中率、加人类化（core/08 §6）
└─ 完整性校验 → 硬件断点替代 inline hook（core/05 §5）
```

## 4. 幻觉排除闸门（交付前必过）

三步，缺一不可：

### 4.1 文档审计（子 Agent 交叉复核）

```text
规则：
1 每个技术断言必须有出处：本地 ref 库、源码、或实测记录三者之一
2 无出处的具体数字（偏移、阈值、版本号）一律改为方法描述
3 无法确证但常用的说法，保留并标 「待实测」+ 验证方法
4 代码块必须能通过语法检查（clang -fsyntax-only）
```

执行方式：把文档按卷分给独立审校 Agent，每个 Agent 只改自己那批文件，输出"修改处数 + 主要问题 + 待实测清单"。

### 4.2 本地自动校验

```bash
python tools/verify_kb.py            # 链接完整性、front-matter、代码块配对
python tools/check_offsets.py        # offsets.json schema + crc 字段
clang -fsyntax-only -Isrc src/*.c    # 代码语法
```

### 4.3 实测回填

| 类别 | 回填要求 |
|---|---|
| 偏移 | 记录设备型号、ROM、游戏版本、`so_crc`、命中次数 |
| 阈值 | 记录测量方法与样本量（≥ 30） |
| API 行为 | 记录 Android 版本与返回码 |
| 检测结论 | 记录 AC 版本与观测窗口 |

**未回填的「待实测」项禁止出现在对外文档的"结论"位置**，只能留在"待办"里。

## 5. 交付物清单

```text
[ ] dist/<name>-<ver>.zip
[ ] SHA256SUMS
[ ] ROLLBACK.sh                # 一键卸载/停用
[ ] README-使用说明.md          # 安装、开关、卸载、故障排查
[ ] audit/report.md            # 幻觉排除报告（含待实测清单）
[ ] offsets.json（含 version/so_crc/page_size）
[ ] 遥测开关说明（kill switch 的服务端入口）
```

## 6. 每个功能的验收模板

```yaml
feature: 示例-血量透视
precondition: 已进入对局，实体列表可读
steps:
  - 开启功能，观察目标血条
  - 目标受击一次，血条同步下降
  - 关闭功能，画面恢复原状
pass:
  - 血条数值与游戏内 UI 一致（误差 0）
  - 帧时间增幅 < 1ms
  - 30 分钟无崩溃
evidence: 录屏 + 日志片段 + 版本号
```

## 7. 自动化脚本（Agent 可直接调用）

| 脚本 | 作用 |
|---|---|
| `tools/verify_kb.py` | 全库链接与格式校验 |
| `tools/recon.sh` | 一键采集设备与目标画像 |
| `tools/dump_il2cpp.sh` | 拉 so + metadata 并跑 dump |
| `tools/check_offsets.py` | 偏移表 schema 与存活校验 |

## 验收

- 12 阶段产物齐全，每阶段有验收记录；
- §4 三步全过，`audit/report.md` 存在且待实测项 ≤ 交付项 10%；
- 回滚脚本在测试机实测可执行。

## 关联

- 全库入口 → [README](../README.md)、[llms.txt](../llms.txt)
- 审计资料 → [ref 库](../ref/芊羽Android知识库/README.md)
