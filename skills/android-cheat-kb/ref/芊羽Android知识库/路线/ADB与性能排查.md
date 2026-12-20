# ADB 与性能排查路线

先定义故障发生的操作、目标应用版本、测试设备、复现次数和时间窗。以同一镜像、构建变体和操作路径比较结果。Android Emulator 适合验证功能和复现流程。对启动或帧时间做性能比较时优先使用稳定的目标真机。参考 [Android 性能与基准](https://developer.android.com/topic/performance/benchmarking/benchmarking-overview) 和 [Macrobenchmark](https://developer.android.com/topic/performance/benchmarking/macrobenchmark-overview)。

<a id="adb"></a>

## 选定设备与采集日志

在主机上执行以下 PowerShell 命令。把变量中的值换为 `adb devices -l` 列出的授权测试设备序列号。目标的状态为 `device` 时继续。参考 [ADB 连接与设备选择](https://developer.android.com/tools/adb)。

```powershell
adb version
adb devices -l
$deviceSerial = '<AUTHORIZED_SERIAL>'
adb -s $deviceSerial shell getprop ro.build.version.sdk
adb -s $deviceSerial shell getprop ro.build.fingerprint
adb -s $deviceSerial logcat -t 400 -v threadtime
```

采集输出时记录设备 API、完整时间窗、PID、应用版本和操作步骤。分享日志前去除账号标识、访问凭据和本机设备序列号。日志条数只是上限线索，复现超出时间窗时重新定向采集。参考 [Logcat 命令与格式](https://developer.android.com/tools/logcat)。

<a id="perfetto"></a>

## 用 Perfetto 验证瓶颈

1. 针对现象设置指标。启动记录冷／热启动和关注的首帧或可交互时刻。掉帧记录关键交互的超时帧与帧耗时分布。ANR 记录主线程所在状态及其等待对象。参考 [启动时间](https://developer.android.com/topic/performance/issues/launch-time) 和 [ANR](https://developer.android.com/topic/performance/issues/anr)。
2. 用 Perfetto 的 Android 录制方式选定设备，采集与问题匹配的短 trace。关注调度、应用／系统轨迹及图形事件。把操作开始和结束与应用日志对齐。参考 [Perfetto Android 录制](https://perfetto.dev/docs/quickstart/android-tracing)。
3. 沿同一时段的进程、线程、帧或 Binder 事务定位阻塞。区分 CPU 正在运行、可运行但未调度和等待 I/O 或锁的时间。图形问题对齐应用与 SurfaceFlinger 的预期帧和实际帧。参考 [FrameTimeline](https://perfetto.dev/docs/data-sources/frametimeline)。
4. 在同一采样条件下比较变更前后多次测量。记录设备、版本、构建类型、编译状态、热状态、迭代数、指标和原始 trace。参考 [Macrobenchmark 测试](https://developer.android.com/topic/performance/benchmarking/macrobenchmark-overview)。

ANR 可直接阅读 [本地 ANR 归因指南](../vendor/android/skills/performance/anr-audit-and-fix/SKILL.md)。native 崩溃用对应构建的调试符号处理，按 [tombstone 与日志专题 A26](../00-总索引.md#diagnostics) 追踪。

[返回首页](../README.md)
