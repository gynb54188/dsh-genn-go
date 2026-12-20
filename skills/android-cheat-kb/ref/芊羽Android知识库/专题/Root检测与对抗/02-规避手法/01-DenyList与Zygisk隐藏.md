# DenyList 与 Zygisk 隐藏

<!-- freshness -->

> **适用版本**：Magisk v24–v31.1　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：MagiskHide 已于 v24（2021-12）移除，仅作历史提及

## 机制

Magisk 24 起用 DenyList 取代 MagiskHide。工作流程：

```text
App 进程 fork
    │
    ▼
magiskd 在目标进程的 mount namespace 中执行
    │
    ├─ 把该进程的挂载视图切回 init 的原始视图（模块挂载全部消失）
    ├─ 对该进程隐藏 magiskd 的 socket 与部分属性
    └─ 恢复 Zygisk 注入前的状态（若配置了 Zygisk 排除）
```

关键在于「切回 init 的挂载视图」。模块文件仍在磁盘上、仍挂在 Root 进程的视图里，但目标进程看不到。因此 `stat("/system/bin/su")` 返回 `ENOENT`，`mountinfo` 里也没有 `/data/adb`。

DenyList **不是**文件加密，也不是删除。它只影响被列入名单的进程。

## 配置

图形界面：Magisk → 设置 → 启用 Zygisk → 配置 DenyList → 勾选目标应用及其子进程。

命令行等价操作：

```sh
# 列出当前名单
adb shell 'su -c "magisk --denylist ls"'

# 加入（包名 + 进程名，进程名通常与包名相同）
adb shell 'su -c "magisk --denylist add com.example.target com.example.target"'

# 加入全部进程（部分版本支持）
adb shell 'su -c "magisk --denylist add com.example.target"'

# 移除
adb shell 'su -c "magisk --denylist rm com.example.target com.example.target"'
```

`magisk --denylist ls` 输出形如：

```text
com.example.target|com.example.target
com.example.target|com.example.target:remote
```

第二列是进程名。多进程应用（`:remote`、`:push`）必须逐个加入，否则子进程仍能看到模块。

## Enforce DenyList 的开关

设置里有「强制执行 DenyList」开关，含义是「是否由 Magisk 自己执行卸载」。三种组合：

| Zygisk | Enforce DenyList | 效果 |
| --- | --- | --- |
| 开 | 开 | Magisk 自己卸载模块挂载，同时 Zygisk 注入被排除 |
| 开 | 关 | 名单只作为「Zygisk 排除列表」，卸载交给 Shamiko 或 Zygisk Next |
| 关 | — | DenyList 不生效 |

使用 Shamiko 或 Zygisk Next 时必须**关闭** Enforce DenyList，否则两套机制互相覆盖，表现为「名单里的应用仍然检测到 Root」或「应用直接崩溃」。

## 与 Shamiko 的分工

Shamiko 是闭源模块，做的是 DenyList 之上更细的隐藏：额外处理属性、`/proc` 条目、部分框架特征。它读取同一份 DenyList，行为分两种模式：

| 模式 | 触发方式 | 语义 |
| --- | --- | --- |
| 黑名单 | 默认 | 名单内的应用被隐藏 |
| 白名单 | 创建 `/data/adb/shamiko/whitelist` 后重启 | 只有名单内的应用**能看到** Root |

白名单模式适合「只有自己的模块管理器需要 Root」的场景，隐藏面更彻底。

```sh
adb shell 'su -c "touch /data/adb/shamiko/whitelist && reboot"'
```

创建后必须重启。删除该文件同样需要重启才恢复黑名单模式。

## Zygisk Next 与 ReZygisk

Magisk 内置 Zygisk 在部分版本上与新版应用兼容性不佳，社区常用替代实现：

| 实现 | 位置 | 说明 |
| --- | --- | --- |
| 内置 Zygisk | Magisk 设置 | 与 Magisk 版本绑定 |
| Zygisk Next | `/data/adb/modules/zygisksu` | 独立模块，自带 DenyList 集成与隐藏 |
| ReZygisk | 独立模块 | 开源实现，接口兼容 |

三者互斥，同时启用会导致 Zygote 崩溃或注入失败。切换时先禁用旧实现并重启。

Zygisk Next 的隐藏项需要在它自己的 WebUI 或配置里开启，与 Magisk 的 DenyList 是两套配置。只配一边是最常见的漏配。

## 复测

```sh
# 1. 目标进程视角的挂载表（需要在该进程内执行，或用 run-as）
adb shell 'su -c "magisk --denylist ls" | grep target'

# 2. 全局视角对比：Root 进程能看到，普通进程看不到
adb shell 'su -c "ls /data/adb/magisk"'
adb shell 'ls /data/adb/magisk'          # 普通 shell 也应看不到

# 3. 目标应用内读 mountinfo（用检测基线 App 输出）
adb shell 'am start -n com.example.probe/.MainActivity'
adb logcat -d -s Probe:V | tail -30
```

第 2 条是快速判断：普通 `shell` 看不到 `/data/adb/magisk`，说明卸载生效；仍能看到，说明 DenyList 未覆盖 `shell`（正常）或机制未启动。

## 消不掉的残留

| 残留 | 原因 | 处理 |
| --- | --- | --- |
| 全局属性 `ro.debuggable` | DenyList 不改全局属性 | 见 [属性与文件伪装](02-属性与文件伪装.md) |
| 管理器包名 | 包列表不走挂载视图 | 见 [管理器包名与入口隐藏](04-管理器包名与入口隐藏.md) |
| `/data/adb` 对 Root 进程可见 | 设计如此 | 需内核级隐藏，见 [内核级隐藏与SUSFS](07-内核级隐藏与SUSFS.md) |
| Zygisk 自身映射 | 内置 Zygisk 不隐藏自己 | 用 Zygisk Next 的隐藏项 |
| 远程证明 | 与本地痕迹无关 | 见 [完整性修复与Keybox配置](05-完整性修复与Keybox配置.md) |

## 常见故障

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 目标应用闪退 | 卸载了它依赖的模块挂载 | 从名单移除，改用 Shamiko 白名单 |
| 名单生效但检测仍红 | 子进程未加入 | 补 `:remote` 等进程名 |
| 重启后名单丢失 | `magisk.db` 损坏或被还原 | 重新添加，检查 `/data/adb/magisk.db` 权限 |
| Zygisk 模块不加载 | 名单把模块自身进程排除了 | 模块进程不要加入名单 |

[Magisk 技术细节](https://topjohnwu.github.io/Magisk/details.html) · [Magisk 配置说明](https://topjohnwu.github.io/Magisk/guides.html) · [下一篇：属性与文件伪装](02-属性与文件伪装.md)
