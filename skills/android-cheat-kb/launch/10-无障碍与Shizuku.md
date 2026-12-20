# 10 启动形态：无障碍与 Shizuku（免 root 路线）

> **适用版本**：AccessibilityService API 26+；Shizuku 13.x；Android 8.0–16　**时效**：现行　**核对日期**：2026-12-05
> **前置条件**：用户手动授权无障碍；或安装 Shizuku 并授权

## 原理

免 root 的两条"合法提权"通道：

- **无障碍服务**：系统把 UI 事件（节点树、点击、滚动）推给你，可以代替手指操作，但**看不到游戏画面内容**（游戏用 SurfaceView/GL，无障碍树是空的）。
- **Shizuku**：通过 ADB 或 root 启动一个 `app_process` 服务，把 `shell` 权限借给普通 app，可调 `pm`、`am`、`settings` 等系统命令，甚至 `input`。

## 1. 无障碍能做什么

| 能力 | 说明 |
|---|---|
| 点击/滑动 | `dispatchGesture`（API 24+） |
| 读 UI 树 | 普通 app 有效，游戏无效 |
| 监听窗口 | 知道当前前台包名与 Activity |
| 截屏 | `takeScreenshot`（API 30+，需授权） |

```java
// 手势点击
GestureDescription.Builder b = new GestureDescription.Builder();
Path p = new Path(); p.moveTo(x, y);
b.addStroke(new GestureDescription.StrokeDescription(p, 0, 50));
dispatchGesture(b.build(), null, null);
```

| 局限 | 说明 |
|---|---|
| 游戏内无效 | GL/Surface 内容不在无障碍树里 |
| 延迟 | 50–200ms，射击类不可用 |
| 可检测 | 检测无障碍服务开启（`AccessibilityManager.getEnabledAccessibilityServiceList`） |

适用：**挂机、日常任务、卡牌/自走棋操作**，不适用于 FPS。

## 2. Shizuku 路线

```java
// 授权后通过 Shizuku 执行 shell 命令
Shizuku.addRequestPermissionResultListener(...);
String out = Shizuku.newProcess(new String[]{"sh", "-c", "input tap 500 800"}, null, null);
```

| 用途 | 命令 |
|---|---|
| 点击 | `input tap x y` |
| 滑动 | `input swipe x1 y1 x2 y2 dur` |
| 启动 app | `am start -n pkg/Activity` |
| 改设置 | `settings put ...` |
| 截屏 | `screencap -p /sdcard/a.png` |
| 读进程 | `ps -A` |

Shizuku 的本质是**借 shell 权限**，所以能做 `input`（普通 app 无 `INJECT_EVENTS`），但**读不到别的进程内存**（shell 无 `CAP_SYS_PTRACE`）。

## 3. 组合方案

```text
无障碍（操作） + Shizuku（系统命令） + 截屏（视觉识别）
= 免 root 的"视觉 + 操作"闭环
```

| 环节 | 工具 |
|---|---|
| 看 | `takeScreenshot` / `screencap` |
| 想 | 本地 CV（模板匹配、颜色阈值、轻量模型） |
| 做 | `dispatchGesture` / `input tap` |

这条路线本质是**外部视觉外挂**（[core/07](../core/07-绘制-ESP与内置菜单.md) 的反向），零注入、零内存读取，对抗强度天然高，代价是精度与延迟。

## 4. 检测面

| 痕迹 | 检测 | 收敛 |
|---|---|---|
| 无障碍开启 | `AccessibilityManager` 查询 | 无法隐藏（系统级） |
| 截屏权限 | `MediaProjection` 状态 | 部分游戏检测录屏 |
| Shizuku 进程 | `ps` 里有 `shizuku_server` | 无法隐藏 |
| 操作节奏 | 固定间隔点击 | 随机化 |
| 触摸来源 | `input` 注入的事件源 | 无解，属固有特征 |

结论：免 root 路线**检测面天然大**，只适合弱对抗或非竞技场景。

## 5. 与 root 路线的取舍

| 维度 | 免 root | root |
|---|---|---|
| 门槛 | 低（用户装完即用） | 高（解锁 BL） |
| 能力 | 只能"看屏幕 + 点屏幕" | 读写内存、hook、绘制 |
| 隐蔽 | 差 | 好（配合隐藏） |
| 适用 | 挂机、卡牌、日常 | 竞技、FPS、高对抗 |

## 验收

- 无障碍服务授权后能稳定点击（成功率 > 98%）；
- Shizuku 授权后 `input` 命令生效；
- 截屏 + 识别 + 点击闭环延迟 < 500ms；
- 目标 app 运行 1 小时无被踢。

## 关联

- 输入原理 → [core/06](../core/06-输入注入-内核触摸与uinput.md)
- 视觉方案 → [features/A-信息类](../features/A-信息类.md)
- 免 root 分发 → [launch/06](06-直装-改so改APK.md)
