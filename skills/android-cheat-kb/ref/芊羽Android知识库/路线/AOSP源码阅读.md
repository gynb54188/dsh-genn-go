# AOSP 源码阅读路线

先记录 Android API、AOSP manifest tag 或分支及实际 revision。相关代码分布在多个 Git 项目。用版本匹配的 public API 或 HAL 契约定位调用入口，再沿调用链读源码，并在测试镜像复核边界。表中的 `main` 链接可用于定位目录，结论引用目标 revision 的文件与符号。参考 [AOSP 架构](https://source.android.com/docs/core/architecture) 和 [构建 AOSP](https://source.android.com/docs/setup/build/building)。

<a id="boot"></a>

## 启动与系统服务

| 环节 | 一手源码入口 | 可观测证据 |
| --- | --- | --- |
| Bootloader、AVB 与启动镜像 | [锁定和解锁](https://source.android.com/docs/core/architecture/bootloader/locking_unlocking) · [AVB](https://android.googlesource.com/platform/external/avb/+/refs/heads/main/README.md) | 指出启动镜像的信任链、设备允许的操作和对应提示。OEM 实际能力以该机型官方说明核对。 |
| init 与服务启动 | [init README](https://android.googlesource.com/platform/system/core/+/refs/heads/main/init/README.md) | 从 `*.rc` 找 action、trigger 与 service。记录日志中相同服务的时序。 |
| Zygote 与 system_server | [ZygoteInit.java](https://android.googlesource.com/platform/frameworks/base/+/refs/heads/main/core/java/com/android/internal/os/ZygoteInit.java) · [SystemServer.java](https://android.googlesource.com/platform/frameworks/base/+/refs/heads/main/services/java/com/android/server/SystemServer.java) | 对照进程及服务启动日志标注调用点。 |
| 构建与模块定义 | [Soong README](https://android.googlesource.com/platform/build/soong/+/refs/heads/main/README.md) | 确认目标产品、构建类型、模块依赖和写入产物的分区或包。 |
| 内核、驱动和厂商接口 | [GKI](https://source.android.com/docs/core/architecture/kernel/generic-kernel-image) · [ACK 源码](https://android.googlesource.com/kernel/common/) · [VINTF](https://source.android.com/docs/core/architecture/vintf) | 区分 KMI、驱动加载和 HAL 注册三个层次，分别记录对应版本和设备约束。 |
| Binder 与 ART | [AIDL](https://source.android.com/docs/core/architecture/aidl) · [ART 源码](https://android.googlesource.com/platform/art/) · [中文 Binder 导读](<../vendor/yuandaimaahao/AndroidFrameworkTutorial/3.学穿Binder篇/001. Binder 基本原理.md>) | 把跨进程接口和运行时行为分别映射到源文件、符号和可重复测试。 |
| USB／ADB 与 OTA | [ADB 设计文档](https://android.googlesource.com/platform/packages/modules/adb/+/refs/heads/main/docs/dev/README.md) · [update_engine](https://android.googlesource.com/platform/system/update_engine/+/refs/heads/main/README.md) | 区分 ADB 主机、服务端和设备 `adbd` 的日志，记录 OTA 前后的目标版本与槽位行为。 |

<a id="book"></a>

## 深读入口

《AOSP Internals》使用固定提交 `b425ef5b115df8f29aa54bbd9aa04ad590ac99ef`。它的源码引用有自己的版本基线，读者可按上表定位与项目版本相符的一手证据。上游 [Agent 索引](https://github.com/aospbooks/aosp-internal-book/blob/b425ef5b115df8f29aa54bbd9aa04ad590ac99ef/llms.txt)。

| 章节 | 章节 |
| --- | --- |
| [02 源码与构建](https://github.com/aospbooks/aosp-internal-book/blob/b425ef5b115df8f29aa54bbd9aa04ad590ac99ef/02-source-and-build.md) | [04 启动和 init](https://github.com/aospbooks/aosp-internal-book/blob/b425ef5b115df8f29aa54bbd9aa04ad590ac99ef/04-boot-and-init.md) |
| [05 内核](https://github.com/aospbooks/aosp-internal-book/blob/b425ef5b115df8f29aa54bbd9aa04ad590ac99ef/05-kernel.md) | [09 Binder](https://github.com/aospbooks/aosp-internal-book/blob/b425ef5b115df8f29aa54bbd9aa04ad590ac99ef/09-binder-ipc.md) |
| [10 HAL](https://github.com/aospbooks/aosp-internal-book/blob/b425ef5b115df8f29aa54bbd9aa04ad590ac99ef/10-hal.md) | [18 ART](https://github.com/aospbooks/aosp-internal-book/blob/b425ef5b115df8f29aa54bbd9aa04ad590ac99ef/18-art-runtime.md) |
| [39 USB 与 ADB](https://github.com/aospbooks/aosp-internal-book/blob/b425ef5b115df8f29aa54bbd9aa04ad590ac99ef/39-usb-adb.md) | [55 OTA](https://github.com/aospbooks/aosp-internal-book/blob/b425ef5b115df8f29aa54bbd9aa04ad590ac99ef/55-ota-updates.md) |

向项目提交源码分析时，附上 revision、查到的入口、关键权限或版本边界，以及最小可观测验证。继续浏览 [Framework 专题 A16–A20](../00-总索引.md#framework) 和 [系统集成专题 A21–A25](../00-总索引.md#system)。

[返回首页](../README.md)
