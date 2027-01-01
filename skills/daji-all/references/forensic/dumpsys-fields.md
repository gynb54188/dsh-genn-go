# dumpsys 与 /proc 字段口径

## dumpsys 通用用法

```sh
adb shell dumpsys -l                  # 列出所有可查服务名
adb shell dumpsys {{service}} | head -50
adb shell dumpsys activity | grep -iE '{{keyword}}'
```

`-l` 输出即合法 service 名清单，不在清单里的名字一定失败。

## activity

```sh
adb shell dumpsys activity activities
```

| 字段 | 含义 | 判据 |
|---|---|---|
| `mResumedActivity` | 当前 resumed 的 activity | 与屏幕前台一致 |
| `mFocusedApp` | 输入焦点应用 | 弹窗场景看这里 |
| `Task{... #N type=standard A=...}` | 任务栈 | `A=` 后为 uid |
| `hist #N: ActivityRecord{...}` | 历史栈条目 | 从新到旧 |

```sh
adb shell dumpsys activity processes
```

| 字段 | 含义 |
|---|---|
| `PID #{{pid}}: ProcessRecord{... {{pid}}:{{pkg}}/u{{uid}}a{{appid}}}` | 进程登记 |
| `adj={{n}}` | 优先级，越小越重要（前台 0-100） |
| `state={{s}}` | TOP / CACHED / SERVICE |
| `lastPss={{n}}` | 上次采样 PSS |

`adj` 落点：0=前台，100=可见，200=可感知，900=缓存。

## package

```sh
adb shell dumpsys package {{pkg}}
```

| 字段 | 含义 |
|---|---|
| `versionName=` / `versionCode=` | 版本 |
| `userId={{uid}}` | uid |
| `firstInstallTime=` / `lastUpdateTime=` | 安装时间 |
| `codePath=` | APK 路径 |
| `dataDir=` | 数据目录 |
| `granted=true` 行 | 已授予的运行时权限 |
| `flags=[ ... ]` | 应用标志（DEBUGGABLE、SYSTEM 等） |

## meminfo

```sh
adb shell dumpsys meminfo {{pkg}}
adb shell dumpsys meminfo {{pid}} -d    # 更细（含对象计数）
```

| 字段 | 含义 |
|---|---|
| `Java Heap` | managed heap（ART） |
| `Native Heap` | native malloc 总和 |
| `Code` | 可执行映射 |
| `Stack` | 线程栈 |
| `Graphics` | GPU 缓冲 |
| `TOTAL PSS` / `TOTAL RSS` | 汇总 |

判据：连续 3 次采样间隔 30s，`TOTAL PSS` 增量 > 3MB 且不回落在 0 附近 → 判定增长。

## battery / netstats

```sh
adb shell dumpsys battery
# 关键: level, status(2=charging,3=discharging), temperature(单位 0.1℃), voltage(单位 mV)

adb shell dumpsys netstats | grep -A10 {{uid}}
# 关键: 每个 network 的 rxBytes / txBytes
```

`temperature` 是 0.1℃ 单位：值 355 表示 35.5℃。

## /proc 关键文件

| 路径 | 内容 | 判据 |
|---|---|---|
| `/proc/{{pid}}/status` | Name/Pid/PPid/Uid/Gid/State/TracerPid/VmRSS | Uid 首列 = 应用 uid |
| `/proc/{{pid}}/cmdline` | 启动命令行（null 分隔） | `tr '\0' ' '` 后可读 |
| `/proc/{{pid}}/cwd` | 工作目录（symlink） | `ls -l` 看指向 |
| `/proc/{{pid}}/fd/` | 打开的 fd（symlink 集合） | 数出 socket/file 数 |
| `/proc/{{pid}}/maps` | 内存映射 | 每行 `起止 perms offset dev inode path` |
| `/proc/{{pid}}/smaps` | 映射明细含 Pss | 每映射一个块 |
| `/proc/{{pid}}/task/` | 线程目录 | 子目录名即 tid |
| `/proc/{{pid}}/task/{{tid}}/comm` | 线程名 | 检测线程名特征 |
| `/proc/net/tcp` | TCP 表 | 地址为 little-endian 十六进制 |

### /proc/net/tcp 解码

```
sl  local_address rem_address   st ...
 0: 0100007F:1F90 00000000:0000 0A ...
```

- 地址字段为 8 位十六进制，按字节反转：`0100007F` → `7F.00.00.01` → `127.0.0.1`
- 端口为 4 位十六进制：`1F90` → 8080
- 状态：`0A` = LISTEN，`01` = ESTABLISHED，`06` = TIME_WAIT

```sh
adb shell "cat /proc/net/tcp /proc/net/tcp6"
```

## maps 行解析

```
7a1b2c0000-7a1b2d0000 r-xp 00001000 fd:01 1234  /data/app/.../lib/arm64/libtarget.so
```

| 列 | 含义 |
|---|---|
| `7a1b2c0000-7a1b2d0000` | 虚拟地址起止（十六进制） |
| `r-xp` | 权限 + p=private / s=shared |
| `00001000` | 文件内偏移 |
| `fd:01` | 设备号 |
| `1234` | inode |
| 末列 | 路径（匿名映射为空） |

模块基址 = 该 so 所有映射中最小的起始地址（通常是 `r--p` 那一段）。

## 失败分支

| 现象 | 成因 | 处置 |
|---|---|---|
| `dumpsys {{x}}` 返回空 | service 名错误 | `dumpsys -l` 核对 |
| `Permission Denial` | 非 root 查他人包 | 用 root；或改 `cmd` 子命令 |
| `/proc/{{pid}}` 不存在 | 进程已退出 | 用 `pidof` 复核 |
| `smaps` 读空 | 内核 `CONFIG_PROC_PAGE_MONITOR` 关闭 | 退化用 `maps` + `status` |
