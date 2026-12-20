# 12 启动形态：uinput 虚拟设备 / 悬浮窗云控

> **适用版本**：Android 8.0–16；`CONFIG_INPUT_UINPUT`；`SYSTEM_ALERT_WINDOW`　**时效**：现行　**核对日期**：2026-12-05
> **前置条件**：root（uinput）；或用户授权悬浮窗（云控 UI）

## 原理

这一形态解决两个工程问题：**操作从哪来**（uinput 造一个假触摸屏）与**控制怎么下发**（悬浮窗 + 云端配置）。它常与其它形态组合：内存读写走 Zygisk，操作走 uinput，开关走悬浮窗。

## 1. uinput 设备（操作源）

完整实现见 [core/06](../core/06-输入注入-内核触摸与uinput.md) §3。这里给"设备常驻 + 指令队列"的工程结构：

```text
守护进程
├─ 创建 uinput 设备（一次）
├─ 指令队列（点击/滑动/长按/摇杆）
├─ 执行线程（按队列逐条发事件）
└─ 与主程序通信（Unix socket / 共享内存）
```

| 指令 | 事件序列 |
|---|---|
| 点击 | slot+id → pos → pressure → BTN_TOUCH 1 → SYN → id -1 → BTN_TOUCH 0 → SYN |
| 滑动 | 按下 → 多次 pos（贝塞尔插值）→ 抬起 |
| 长按 | 按下 → 保持 N ms（不发事件）→ 抬起 |
| 摇杆 | 按下 → 连续 pos（半径内）→ 抬起 |

**摇杆**是 MOBA/FPS 移动的核心：把方向向量映射到摇杆圆内坐标：

```c
float r = 0.8f * joy_radius;
int x = joy_cx + (int)(dir_x * r);
int y = joy_cy + (int)(dir_y * r);
```

## 2. 悬浮窗（控制面）

```java
WindowManager.LayoutParams lp = new WindowManager.LayoutParams(
    400, 300,
    Build.VERSION.SDK_INT >= 26 ? TYPE_APPLICATION_OVERLAY : TYPE_PHONE,
    FLAG_NOT_FOCUSABLE | FLAG_LAYOUT_NO_LIMITS,
    PixelFormat.TRANSLUCENT);
wm.addView(panel, lp);
```

| 用途 | 说明 |
|---|---|
| 开关面板 | 功能开关、参数调节 |
| 状态显示 | 帧率、偏移命中、延迟 |
| 远程配置入口 | 拉取云端 `offsets.json` |

注意：悬浮窗会出现在 `dumpsys window`，属可检测特征（[core/04](../core/04-反检测与隐蔽工程.md)）。

## 3. 云控配置

```json
{
  "version": "1.4.2",
  "so_crc": "a1b2c3d4",
  "page_size": 16384,
  "features": { "esp": true, "aim": true, "aim_fov": 4.5, "trigger": false },
  "kill_switch": false,
  "expire": "2026-12-31"
}
```

| 字段 | 作用 |
|---|---|
| `version` | 与客户端比对，决定是否更新 |
| `so_crc` | 校验目标 so 是否换了版本，防止用错偏移 |
| `features` | 功能开关（灰度） |
| `kill_switch` | 一键全关 |
| `expire` | 到期自毁 |

拉取策略：启动时拉一次 + 每 10 分钟一次 + 关键操作前拉（失败用本地缓存）。

## 4. 组合拓扑

```text
[云端配置] ──HTTPS──> [控制 App（悬浮窗）]
                            │ LocalSocket
                            ▼
                     [守护进程（root）]
                      ├─ uinput 触摸
                      ├─ 读内存（目标进程）
                      └─ 写共享内存 ──> [游戏内 so（可选）]
```

## 5. 稳定性

| 点 | 建议 |
|---|---|
| uinput 设备丢失 | 检测 `write` 返回 `ENODEV` 后重建 |
| 事件积压 | 队列上限 + 丢弃过期指令 |
| 悬浮窗被杀 | 前台服务 + 通知 |
| 配置拉取失败 | 本地缓存 + 指数退避 |
| 断电/重启 | 守护进程由模块 `service.sh` 拉起 |

## 检测面

| 痕迹 | 检测 | 收敛 |
|---|---|---|
| 虚拟输入设备 | `/proc/bus/input/devices` | 名字/vendor 伪装 |
| 悬浮窗 | `dumpsys window` | 只在非游戏界面显示 |
| 网络请求 | 域名/IP 黑名单 | 复用常见 CDN、加密配置 |
| 守护进程 | `/proc` 枚举 | 进程名伪装 |

## 验收

- uinput 指令队列延迟 < 30ms；
- 悬浮窗开关实时生效（< 100ms）；
- 云端配置更新后 10 分钟内生效，断网时用缓存；
- `kill_switch` 置位后 1 秒内所有功能停止。

## 关联

- 输入 → [core/06](../core/06-输入注入-内核触摸与uinput.md)
- 绘制 → [core/07](../core/07-绘制-ESP与内置菜单.md)
- 模板 → `templates/08-uinput`、`templates/12-cloudcfg`
