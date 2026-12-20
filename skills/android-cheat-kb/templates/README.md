# templates 索引

> **适用版本**：NDK r26+；Android 8.0–16　**时效**：现行　**核对日期**：2026-12-05
> **前置条件**：各模板头部注明了依赖

所有模板都是**骨架**：能编译、能跑通最小路径，业务逻辑留空位（`TODO`）。直接改比从零写快一个数量级。

| # | 目录 | 内容 | 依赖 | 对应章节 |
|---|---|---|---|---|
| 01 | `01-zygisk/` | Zygisk 模块（module.cpp + module.prop + CMake） | Zygisk API | [launch/04](../launch/04-Zygisk模块.md) |
| 02 | `02-ptrace-inject/` | ptrace 注入器（attach→mmap→dlopen→detach） | root | [launch/05](../launch/05-so注入.md) |
| 03 | `03-hwbp/` | 硬件断点设置与命中处理 | root | [core/05](../core/05-内核模块与硬件断点.md) |
| 04 | `04-imgui-overlay/` | eglSwapBuffers 绘制骨架 | EGL + ImGui | [core/07](../core/07-绘制-ESP与内置菜单.md) |
| 05 | `05-gg-script/` | GameGuardian Lua 原型脚本 | GG | [core/09](../core/09-修改器-扫描与变速.md) |
| 06 | `06-frida-suite/` | Frida 探测套件（模块/导出/扫描/hook） | frida-server | [core/03](../core/03-Hook与注入全链路.md) |
| 07 | `07-scanner/` | 内存扫描器（区域解析 + f32 精确/差分） | NDK | [core/02](../core/02-数值定位-公式化与模糊搜索.md) |
| 08 | `08-uinput/` | uinput 虚拟触摸设备 + 点击/滑动 | root | [core/06](../core/06-输入注入-内核触摸与uinput.md) |
| 09 | `09-memloader/` | 手动映射 ELF（零落地） | 注入权 | [launch/11](../launch/11-内存加载器.md) |
| 10 | `10-vpn-hook/` | tun 读写 + SSL hook 骨架 | VpnService | [launch/08](../launch/08-VPN网络层封包.md) |
| 11 | `11-directpatch/` | 重打包脚本（合并 split / 注入 / 对齐 / 签名） | apktool + apksigner | [launch/06](../launch/06-直装-改so改APK.md) |
| 12 | `12-cloudcfg/` | 云控配置客户端（拉取/校验/热更/自检） | libcurl 或手写 HTTP | [launch/12](../launch/12-uinput与悬浮窗云控.md) |

## 通用编译命令

```bash
NDK=$ANDROID_NDK_HOME
CC=$NDK/toolchains/llvm/prebuilt/windows-x86_64/bin/aarch64-linux-android29-clang
CFLAGS="-O2 -fPIC -fvisibility=hidden -Wall -Wextra"
LDFLAGS="-Wl,--gc-sections -Wl,-z,max-page-size=16384"
```

## 使用约定

1. 每个模板的 `README` 或文件头写明"改哪几行就能用"。
2. 所有模板默认 `verified=false`，跑通后自行在 `offsets.json` 里改。
3. 涉及偏移的地方一律用 `OFF_*` 宏或配置项，禁止硬编码在逻辑里。

## 关联

- 全库入口 → [README](../README.md)
- 执行流程 → [core/11](../core/11-工程化SOP-Agent流水线.md)
