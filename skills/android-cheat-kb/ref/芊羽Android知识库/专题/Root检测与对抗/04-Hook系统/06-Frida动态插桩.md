# Frida 动态插桩

<!-- freshness -->

> **适用版本**：Frida 17.31.0　**时效**：现行　**核对日期**：2026-12-05
> **版本注记**：低版本 gadget 配置字段不同

## 两种形态

| 形态 | 部署 | 特点 |
| --- | --- | --- |
| server | 设备上运行 `frida-server`，`ptrace` 附加 | 无需改 APK，可附加任意进程 |
| gadget | `frida-gadget.so` 打包进 APK | 随应用启动，无独立进程 |

```text
server 模式：
  主机 frida CLI ──USB/TCP──▶ frida-server（设备上）──ptrace──▶ 目标进程

gadget 模式：
  目标 APK 加载 libgadget.so ──▶ gadget 启动 ──▶ 监听 socket ──▶ 主机连接
```

## server 模式

```sh
# 推送并启动
adb push frida-server /data/local/tmp/
adb shell 'su -c "chmod 755 /data/local/tmp/frida-server"'
adb shell 'su -c "/data/local/tmp/frida-server -l 127.0.0.1:27042 &"'

# 主机侧
frida-ps -U
frida -U -f com.example.target -l script.js
```

| 参数 | 作用 |
| --- | --- |
| `-l` | 监听地址，默认 `0.0.0.0:27042` |
| `-f` | 启动应用（spawn）后附加 |
| `-n` | 附加到运行中的进程 |

`-f` 比直接附加更早介入，能在应用初始化前 Hook。

## 常用脚本接口

```javascript
Java.perform(function () {
    const Checker = Java.use('com.example.target.Checker');

    Checker.isRooted.implementation = function () {
        console.log('[hook] isRooted called');
        return false;
    };

    // Hook native 函数
    const addr = Module.findExportByName('libc.so', 'access');
    Interceptor.attach(addr, {
        onEnter(args) {
            this.path = args[0].readCString();
        },
        onLeave(retval) {
            if (this.path && this.path.includes('su')) {
                console.log('[hook] access ' + this.path + ' -> ' + retval);
                retval.replace(-1);
            }
        }
    });
});
```

| 接口 | 用途 |
| --- | --- |
| `Java.perform` | 在 ART 就绪后执行 |
| `Java.use` | 获取类包装 |
| `.implementation` | 替换方法实现 |
| `Interceptor.attach` | native 函数挂钩 |
| `Memory.scan` | 内存搜索 |
| `Module.findExportByName` | 查符号地址 |

## gadget 模式

把 `frida-gadget.so` 放进 APK 的 `lib/<abi>/`，改名（例如 `libgadget.so`），然后：

```java
static {
    System.loadLibrary("gadget");
}
```

配置文件 `libgadget.config.so`（JSON）：

```json
{
  "interaction": {
    "type": "listen",
    "address": "127.0.0.1",
    "port": 27042,
    "on_load": "wait"
  }
}
```

| 交互类型 | 说明 |
| --- | --- |
| `listen` | 监听端口，主机连接 |
| `connect` | 主动连主机 |
| `script` | 启动时加载指定脚本 |

## 检测与规避

| 痕迹 | 检测方式 | 规避 |
| --- | --- | --- |
| 端口 27042 | 连 `127.0.0.1:27042` | `-l` 改端口 |
| `maps` 含 `frida-agent` | 读 `/proc/self/maps` | 改 `.so` 内字符串 |
| `TracerPid` 非零 | 读 `/proc/self/status` | gadget 模式不 `ptrace` |
| 进程名 `frida-server` | `ps` | 重命名二进制 |
| 线程名含 `gum-js-loop` | 读 `/proc/self/task/*/comm` | 需改库 |

最后一项常被忽略：Frida 的 JS 运行时线程名是固定字符串，检测方读线程名即可发现。

```sh
adb shell 'pid=$(pidof com.example.target); cat /proc/$pid/task/*/comm | sort -u | grep -i gum'
```

改字符串需处理 ELF 等长替换，见 [反调试与反分析对抗](../02-规避手法/09-反调试与反分析对抗.md)。

## 脚本编写要点

| 要点 | 说明 |
| --- | --- |
| 用 `Java.perform` 包裹 Java 操作 | ART 未就绪时调用会崩 |
| 保存原实现 | `const orig = Checker.isRooted.overload(...)` |
| 处理重载 | `overload('java.lang.String')` |
| 避免在 Hook 里做重活 | 影响目标性能 |
| 用 `send()` 回传数据 | 主机侧 `script.on('message')` |

重载是常见坑：

```javascript
// 错误：有多个重载时抛异常
Checker.check.implementation = function (a) { ... };

// 正确：显式指定
Checker.check.overload('java.lang.String').implementation = function (a) { ... };
```

## 调试与日志

```sh
# 查看脚本输出
frida -U -f com.example.target -l script.js --runtime=v8

# 附加后查看已加载模块
frida -U -n com.example.target -e "console.log(Process.enumerateModules().map(m => m.name).join('\n'))"
```

## 与框架方案对比

| 项 | Frida | Xposed／Zygisk |
| --- | --- | --- |
| 部署 | 临时附加 | 常驻模块 |
| 改 APK | 不需要（server） | 不需要 |
| 持久性 | 重启失效 | 持久 |
| 检测难度 | 较低（痕迹多） | 较高（可隐藏） |
| 适用 | 分析、调试 | 长期修改 |

分析阶段用 Frida，确定方案后转成 Zygisk 模块。这是常见的工作流。

[Frida 文档](https://frida.re/docs/home/) · [Frida API](https://frida.re/docs/javascript-api/) · [下一篇：Hook 检测与反制矩阵](07-Hook检测与反制矩阵.md)
