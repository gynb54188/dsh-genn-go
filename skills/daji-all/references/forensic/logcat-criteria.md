# logcat 判据速查

## 行格式

`-v threadtime`：
```
07-12 14:33:21.123  4321  4388 I ActivityManager: Start proc 4321:com.example/u0a123 for activity
```
字段：`月-日 时:分:秒.毫秒  PID  TID  级别 Tag : 消息`

## 级别

| 级别 | 数值 | 用途 |
|---|---|---|
| V | 2 | 全量 |
| D | 3 | 调试 |
| I | 4 | 常规流程 |
| W | 5 | 可恢复异常 |
| E | 6 | 错误 |
| F | 7 | 致命 |
| S | 静默 | 用于 `*:S` 关掉其余 |

## 常用过滤组合

```sh
# 只看某 tag，其余静默
adb logcat -v threadtime "MyTag:V *:S"

# 多 tag
adb logcat -v threadtime "TagA:V TagB:V *:S"

# 只看错误及以上
adb logcat -v threadtime "*:E"

# 正则内容过滤（先用 tag 收窄再 grep）
adb logcat -v threadtime -d "*:V" | grep -E "token|auth|verify"

# 崩溃快照
adb logcat -b crash -v threadtime -d

# 进程启动事件（结构化）
adb logcat -b events -d | grep -E "am_proc_start|am_activity_launch_time"
```

## 关键事件 tag

| tag | 含义 | 关键字段 |
|---|---|---|
| `ActivityManager` | 进程/组件管理 | `Start proc <pid>:<pkg>`、`Killing <pid>` |
| `ActivityTaskManager` | 任务栈 | `START u0 {cmp=...}` |
| `am_proc_died` | 进程死亡（events 缓冲） | pid、pkg、原因 |
| `am_crash` | 崩溃（events 缓冲） | 异常类、消息、文件行 |
| `WindowManager` | 窗口 | `mCurrentFocus=` |
| `InputDispatcher` | 输入 | `channel ... broken` 表示 ANR 线索 |
| `binder` / `Binder` | IPC | `transaction failed` |
| `art` | 运行时 | `GC freed`、`Late-enabling -Xcheck:jni` |
| `libc` | native 崩溃 | `Fatal signal 11` |

## ANR 定位

```sh
adb shell "ls -lt /data/anr/" | head
adb pull /data/anr/anr_{{ts}}
# 文件内搜 "----- pid <PID>"
grep -n "Cmd line: {{pkg}}" -A 200 anr_* | head -100
```

判据：`main` 线程栈顶应在阻塞调用（`Object.wait`、`monitor`、`socketRead`）上；否则是 CPU 忙等。

## 崩溃信号含义

| 信号 | 含义 | 常见成因 |
|---|---|---|
| SIGSEGV(11) | 段错误 | 空指针、野指针、越界 |
| SIGABRT(6) | abort | assert、C++ 异常、堆破坏 |
| SIGBUS(7) | 总线错误 | 对齐、mmap 文件截断 |
| SIGILL(4) | 非法指令 | 补丁写错、ABI 不匹配 |
| SIGTRAP(5) | 断点 | 调试残留、反调试自陷 |

## 输出为空时的含义

| 空结果 | 含义 | 下一步 |
|---|---|---|
| `logcat --pid X -d` 为空 | 该 pid 无日志或已退出 | `ps -A | grep X` 确认存活 |
| `-b crash -d` 为空 | 环形缓冲已覆盖或未崩溃 | 故障复现后立即采集 |
| grep 关键词为空 | 关键词大小写不符或日志被裁剪 | 改 `-i`，扩到 `-b all` |
