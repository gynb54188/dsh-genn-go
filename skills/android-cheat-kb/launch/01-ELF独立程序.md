# 01 启动形态：ELF 独立程序

> **适用版本**：Android 8.0–16；NDK r26+　**时效**：现行　**核对日期**：2026-12-05
> **前置条件**：root（读目标进程内存）；目标 abi

## 原理

最朴素的形态：一个**静态链接的 ARM64 可执行文件**，通过 root shell 启动，自己完成"找进程 → 读内存 → 算数据 → 输出/操作"。它不注入、不 hook，因此**进程内零痕迹**，代价是只能做外部读写与输入注入，改不了游戏内逻辑。

## 1. 编译

```bash
$NDK/toolchains/llvm/prebuilt/windows-x86_64/bin/aarch64-linux-android29-clang \
  -static -O2 -fno-stack-protector -o cheat cheat.c -llog
# 或纯 syscall 版（不依赖 liblog）
aarch64-linux-android29-clang -static -nostdlib -O2 -o cheat cheat.c
```

| 参数 | 原因 |
|---|---|
| `-static` | 免依赖 `libc.so`，任何设备直接跑 |
| `-nostdlib` | 体积最小（~20KB），特征最少；需自写 `_start` 与 syscall 封装 |
| `-fno-stack-protector` | 静态链接下省掉 TLS 依赖 |

静态二进制体积参考：完整 libc 版 800KB–1.5MB；`-nostdlib` 版 15–40KB。

## 2. 部署与启动

```bash
adb push cheat /data/local/tmp/cheat
adb shell su -c 'chmod 755 /data/local/tmp/cheat'
adb shell su -c '/data/local/tmp/cheat --pkg com.xxx --mode esp'
```

| 位置 | 可执行 | SELinux | 痕迹 |
|---|---|---|---|
| `/data/local/tmp` | ✅ | 常见域可执行 | 路径显眼 |
| `/data/adb/modules/<m>/` | ✅ | 随模块域 | 模块可见 |
| `/dev/shm` | 部分 | 受限 | 较隐蔽 |
| 内存（`memfd`） | ✅ | 随调用者 | **零落盘**（见 [launch/11](11-内存加载器.md)） |

## 3. 主循环骨架

```c
int main(int argc, char **argv) {
    pid_t pid = find_pid("com.xxx");                 // 读 /proc/*/cmdline
    if (!pid) return 1;
    region_t rs[512]; int n = parse_maps(pid, rs, 512);
    uintptr_t base = find_module(rs, n, "libil2cpp.so");
    if (!base) return 1;

    while (running) {
        uintptr_t player = 0;
        if (mem_read(pid, base + OFF_LOCAL_PLAYER, &player, 8) != 8) { usleep(200000); continue; }
        vec3 pos; mem_read(pid, player + OFF_POS, &pos, 12);
        float hp;  mem_read(pid, player + OFF_HP, &hp, 4);
        emit(pos, hp);                                // stdout / socket / 文件
        usleep(16000);                                // ~60Hz
    }
}
```

输出通道选择：

| 通道 | 用途 |
|---|---|
| stdout | 调试 |
| Unix socket | 与 UI 进程通信（推荐） |
| 共享内存（`ashmem`/`memfd`） | 高频数据，零拷贝 |
| 文件 | 最慢，仅调试 |

## 4. 能做什么 / 不能做什么

| 能力 | 支持 | 说明 |
|---|---|---|
| 读任意内存 | ✅ | root 下 `process_vm_readv` |
| 改数据字段 | ✅ | 但服务端权威字段会被回滚 |
| ESP（外部绘制） | ⚠️ | 需覆盖层，帧同步差（[core/07](../core/07-绘制-ESP与内置菜单.md) §5） |
| 输入注入 | ✅ | uinput（[core/06](../core/06-输入注入-内核触摸与uinput.md)） |
| hook 游戏函数 | ❌ | 需注入 |
| 拦网络 | ⚠️ | 需 tun 或 iptables 重定向 |

## 5. 常驻与自启

| 方式 | 说明 |
|---|---|
| Magisk `service.sh` | 开机启动，最稳（[launch/03](03-Magisk模块.md)） |
| `init.d` | 部分 ROM 支持 |
| 手动 adb | 开发期 |
| 看门狗脚本 | 崩溃自动重启 |

## 检测面

| 痕迹 | 检测 | 收敛 |
|---|---|---|
| 陌生进程名 | `/proc` 枚举 | 进程名伪装成系统进程（`[kworker]` 一类需谨慎） |
| 可执行文件 | 扫 `/data/local/tmp` | 放模块目录或内存执行 |
| 高频读内存 | syscall 频率画像 | 降频、批量读 |
| 电池/CPU | 功耗异常 | 控制轮询频率 |

## 验收

- 静态二进制在目标设备直接执行，无动态依赖（`readelf -d` 无 `NEEDED`）；
- 能稳定读到目标进程一个已知字段并输出；
- 连续运行 2 小时内存占用稳定（无泄漏）；
- 进程名与路径符合伪装策略。

## 关联

- 读写 → [core/01](../core/01-侦察-进程与内存地图.md)
- 免落盘 → [launch/11 内存加载器](11-内存加载器.md)
- 自启 → [launch/03 Magisk 模块](03-Magisk模块.md)
