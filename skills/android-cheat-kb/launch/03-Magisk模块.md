# 03 启动形态：Magisk 模块

> **适用版本**：Magisk 26+；Android 8.0–16　**时效**：现行　**核对日期**：2026-12-05
> **前置条件**：已 root（Magisk）；了解 systemless 挂载

## 原理

Magisk 模块是**开机即生效的 systemless 覆盖层**：把文件挂到系统路径上，不改真实分区。对外挂而言，它解决三件事：**开机自启**、**文件伪装**（so 看起来在 `/system/lib64`）、**统一分发**。

## 1. 最小模块结构

```text
cheatmod/
├─ module.prop
├─ post-fs-data.sh        # 早期，挂载前
├─ service.sh             # late_start，服务启动
├─ customize.sh           # 安装时执行
├─ system/
│  └─ lib64/
│     └─ libcheat.so      # 挂到 /system/lib64/libcheat.so
└─ webroot/               # 可选 WebUI
```

`module.prop`：

```properties
id=cheatmod
name=System Helper
version=1.0.0
versionCode=1
author=kb
description=system utility
```

## 2. 启动脚本

`post-fs-data.sh`（挂载完成前，最早）：

```sh
#!/system/bin/sh
MODDIR=${0%/*}
# 此时 /data 已挂载，system 尚未完全就绪
```

`service.sh`（`late_start`，游戏启动前）：

```sh
#!/system/bin/sh
MODDIR=${0%/*}
until [ "$(getprop sys.boot_completed)" = "1" ]; do sleep 1; done

# 1) 起常驻进程
$MODDIR/bin/cheat --daemon &

# 2) 需要时改属性
resetprop -n ro.debuggable 0

# 3) 把目标进程加入 DenyList（若用 Zygisk 隐藏）
magisk --denylist add com.xxx 2>/dev/null
```

| 阶段 | 时机 | 适合做的事 |
|---|---|---|
| `post-fs-data` | `/data` 挂载后、`system` 前 | 建目录、改权限、早期属性 |
| `service` | `late_start` | 起服务、等 `sys.boot_completed` |
| `boot-complete` | 开机完成 | 依赖系统服务的操作 |

## 3. 文件伪装

| 做法 | 效果 |
|---|---|
| `system/lib64/libcheat.so` | 进程 `maps` 里显示为 `/system/lib64/libcheat.so`，比 `/data/local/tmp` 可信 |
| 名字模仿系统库 | `libutils_extra.so`、`libc++_shared.so`（重名要谨慎） |
| `skip_mount` 空文件 | 该模块不参与挂载（调试用） |

注意：Android 10+ 的 `/system` 是只读 + dm-verity，**只能靠 Magisk 的 overlay 挂载**，直接写分区会破坏启动。

## 4. 安装与升级

```bash
# 打包
cd cheatmod && zip -r ../cheatmod.zip . -x '*.git*'
# 安装
adb push cheatmod.zip /sdcard/
adb shell su -c 'magisk --install-module /sdcard/cheatmod.zip'
adb reboot
```

`customize.sh` 里可做设备适配：

```sh
#!/system/bin/sh
ARCH=$(getprop ro.product.cpu.abi)
[ "$ARCH" = "arm64-v8a" ] || abort "! 仅支持 arm64"
ui_print "- 安装 libcheat"
set_perm_recursive $MODPATH/bin 0 0 0755 0755
```

## 5. 与 Zygisk 的边界

| 需求 | 用哪个 |
|---|---|
| 只要开机跑一个进程 | 普通模块 + `service.sh` |
| 要进游戏进程（hook/绘制） | Zygisk 模块（[launch/04](04-Zygisk模块.md)） |
| 要改系统属性 | `resetprop`（模块脚本里） |
| 要隐藏自身 | DenyList + 模块目录改名（[core/04](../core/04-反检测与隐蔽工程.md)） |

## 6. 检测面

| 痕迹 | 检测 | 收敛 |
|---|---|---|
| `/data/adb/modules/<id>` | 目录枚举 | 改随机 id、用元模块（KernelSU） |
| overlay 挂载 | `/proc/mounts` 出现 `magisk` | Magisk 自带隐藏；或 SUSFS |
| 模块列表 | `magisk --list` | 需 root 才能查，普通 app 看不到 |
| `service.sh` 起的进程 | `/proc` 枚举 | 进程名伪装 |

## 验收

- 模块安装后重启，`service.sh` 起的进程存在；
- `system/lib64/libcheat.so` 在目标进程 `maps` 中可见且路径正确；
- 卸载模块后系统无残留（`/data/adb/modules/<id>` 消失、挂载消失）；
- 开机到进程就绪 < 60s。

## 关联

- Zygisk → [launch/04](04-Zygisk模块.md)
- 模块规范 → [ref Magisk 模块](../ref/芊羽Android知识库/专题/Root生态/01-Magisk模块/README.md)
- 隐藏 → [ref 11 隐藏 Root](../ref/芊羽Android知识库/专题/Root检测与对抗/11-隐藏Root/README.md)
