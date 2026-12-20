# 内核级隐藏与 SUSFS

<!-- freshness -->

> **适用版本**：SUSFS 1.5.1-gki-android14-5.15 / KernelSU v3.3.1　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：1.4.2 系列为旧内核分支，命令名可能不同

## 为什么需要内核层

用户态方案（DenyList、命名空间、属性伪装）有三个绕不过的缺口：

| 缺口 | 原因 |
| --- | --- |
| `stat` 与 `readdir` 的差异 | 用户态只能改视图，不能改系统调用的返回逻辑 |
| 全局属性与 `cmdline` | `ro.boot.*` 源自内核命令行，用户态改不了源头 |
| 进程表 | `/proc` 由内核生成，用户态无法真正删除条目 |

内核层方案直接在系统调用路径上做过滤，因此能同时覆盖这三类。

## SUSFS 提供的能力

SUSFS 是一套内核补丁，配合 KernelSU（或兼容实现）使用。核心功能：

| 功能 | 作用 | 对应判据 |
| --- | --- | --- |
| `sus_path` | 对非授权进程隐藏指定路径 | 文件存在性、`stat`、`readdir` |
| `sus_mount` | 隐藏指定挂载点 | `mountinfo` |
| `sus_kstat` | 伪造 `stat` 返回的大小、时间、inode | 时序与元数据比对 |
| `hide_sus_mnts_for_non_su_procs` | 对非 su 进程隐藏所有 sus 挂载 | 挂载表整体 |
| `spoof_uname` | 伪造内核版本字符串 | `uname` 与 `os.version` |
| `spoof_cmdline` | 伪造 `/proc/cmdline` | 属性来源比对 |
| `open_redirect` | 把对某路径的打开重定向到另一文件 | 内容比对 |

最后一项用途特殊：可以让检测方读到一份「干净」的 `build.prop`，而实际运行用的是另一份。

## 前置条件

| 条件 | 说明 |
| --- | --- |
| 内核源码 | 需要目标机型的内核源码与可编译环境 |
| KernelSU 集成 | SUSFS 需与 KernelSU 的钩子配合 |
| KMI 匹配 | 自定义内核需与设备的 GKI 接口版本一致 |
| 解锁 bootloader | 刷入自定义 boot 镜像 |

这意味着它不是「装个模块」级别的操作。零售设备上通常只有两条路：机型有现成的自定义内核，或自己编译。

## 配置

用户态工具通常名为 `ksu_susfs`，参数随版本变化，先看帮助：

```sh
adb shell 'su -c "ksu_susfs show_version"'
adb shell 'su -c "ksu_susfs show_help"'
```

典型配置脚本（放在模块的 `post-fs-data.sh` 或 `service.sh`）：

```sh
#!/system/bin/sh
SUSFS=/data/adb/ksu/bin/ksu_susfs

# 隐藏框架目录
$SUSFS add_sus_path /data/adb/ksu
$SUSFS add_sus_path /data/adb/modules
$SUSFS add_sus_path /data/adb/magisk
$SUSFS add_sus_path /data/adb/lspd

# 隐藏 su 与相关二进制
$SUSFS add_sus_path /system/bin/su
$SUSFS add_sus_path /system/xbin/su
$SUSFS add_sus_path /debug_ramdisk

# 对非 su 进程隐藏 sus 挂载
$SUSFS hide_sus_mnts_for_non_su_procs enable

# 伪造内核信息
$SUSFS spoof_uname "6.1.75-android14-11-g[哈希]"
$SUSFS spoof_cmdline

# 伪造 stat 元数据（时间戳与大小）
$SUSFS set_sus_kstat /system/bin/su
```

`spoof_uname` 的字符串必须与目标机型的官方内核版本格式一致。写错格式比不写更容易被识别——检测方会拿 `uname -r` 与 `Build` 里的内核信息比对。

## 验证

```sh
# 普通进程视角
adb shell 'ls -la /data/adb/ksu 2>&1'
adb shell 'stat /system/bin/su 2>&1'
adb shell 'grep -c adb /proc/self/mountinfo'

# Root 进程视角（应仍可见）
adb shell 'su -c "ls /data/adb/ksu"'
```

期望：普通进程全部「不存在」，Root 进程正常。

```sh
adb shell 'uname -r'
adb shell 'cat /proc/cmdline'
```

与同型号零售机对比，字符串应一致。

## 与用户态方案的取舍

| 维度 | 用户态（DenyList／Shamiko） | 内核态（SUSFS） |
| --- | --- | --- |
| 部署成本 | 装模块即可 | 需编译或刷内核 |
| 覆盖判据 | 文件、挂载 | 文件、挂载、`stat`、`uname`、`cmdline` |
| 对 OTA 的影响 | 无 | 每次 OTA 需重新适配内核 |
| 故障恢复 | 删模块 | 需重刷 boot 镜像 |
| 与安全补丁的兼容 | 好 | 内核版本升级后需重新打补丁 |

内核方案更彻底，但维护成本高一个量级。日常使用建议用户态方案打底，内核方案用于「必须过强检测」的场景。

## 常见故障

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 开机卡在 logo | 内核与设备不匹配 | 进 fastboot 刷回原 boot |
| 功能生效但重启失效 | 配置脚本未持久化 | 检查脚本是否在 `post-fs-data.d` 下可执行 |
| `ksu_susfs` 报错找不到 | 工具路径随版本变化 | `find / -name "ksu_susfs"` 定位 |
| 隐藏后应用崩溃 | 隐藏了它依赖的路径 | 从列表移除该路径 |
| `uname` 伪造后部分应用异常 | 内核版本与实际能力不符 | 用与机型一致的字符串 |

第二条最常见：脚本放在 `/data/adb/modules/<id>/` 下需要可执行权限，且 `post-fs-data.sh` 在 `post-fs-data` 阶段执行，此时 `/data` 已挂载但部分服务未就绪。

## 边界

SUSFS 覆盖本地文件与内核视图，但**不改变**：

- 包列表（`PackageManagerService` 是用户态服务）
- 远程证明（证明链由 KeyMint 硬件产生）
- 应用使用统计

因此它必须与 [应用列表隐藏与HMA](06-应用列表隐藏与HMA.md)、[完整性修复与Keybox配置](05-完整性修复与Keybox配置.md) 配合。

## 记录格式

| 项 | 值 |
| --- | --- |
| 内核版本 | `[uname -r 原始值]` |
| SUSFS 版本 | `[ksu_susfs show_version]` |
| KernelSU 版本 | `[版本号]` |
| 隐藏路径数 | `[数量]` |
| 复测结果 | 普通进程 `ls`／`stat`／`mountinfo` 三项均空 |

[SUSFS 内核补丁](https://gitlab.com/simonpunk/susfs4ksu) · [KernelSU 官方文档](https://kernelsu.org/zh_CN/guide/what-is-kernelsu.html) · [下一篇：Hook框架自身隐藏](08-Hook框架自身隐藏.md)
