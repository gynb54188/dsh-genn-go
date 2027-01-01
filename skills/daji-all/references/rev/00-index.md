# 00 · 全景地图与决策树

## 一、把目标分成五类

| 类型 | 特征 | 终点 |
|---|---|---|
| **授权型** | 有注册码/试用期/会员/激活/DRM | 补丁或 keygen 或伪造响应 |
| **功能型** | 要解锁隐藏功能、去广告、去水印、改限制 | 改判断分支或改配置 |
| **分析型** | 目的搞清样本干什么 | 行为链 + 配置 + IOC |
| **提取型** | 要资源、密钥、算法、协议 | 拿到明文/结构/公式 |
| **竞速型** | 游戏内存、自动化对抗、反作弊 | 读改写目标内存而不被杀 |

分类只影响"从哪进"，不影响"做不做"。

## 二、决策树

```
拿到目标
├─ 有壳吗？（节区熵 >7、导入表极少、入口在非常见节）
│  ├─ 是 → 走 05 脱壳 → 回到静态
│  └─ 否 ↓
├─ 什么语言？
│  ├─ C/C++ 原生 → 03 静态 + 04 动态
│  ├─ .NET → 10（dnSpy / de4dot）
│  ├─ Java / Kotlin → 10（jadx / dex2jar）
│  ├─ Go → 10（函数名残留在 pclntab，先恢复符号）
│  ├─ Rust → 02（无 RTTI，靠字符串和 panic 路径定位）
│  ├─ Python 打包 → 10（pyinstxtractor / pycdc）
│  ├─ Electron → 10（asar 解包）
│  ├─ Flutter → 08（libapp.so，Blutter/dart AOT）
│  └─ Unity il2cpp → 08（global-metadata + Il2CppDumper）
├─ 校验在哪？
│  ├─ 本地字符串/对话框 → 07 字符串搜索
│  ├─ 本地算法 → 07 keygen
│  └─ 服务端 → 13 抓包 + 签名逆向
├─ 要改行为？
│  ├─ 静态改文件 → scripts/rev/patch.py
│  ├─ 运行时改内存 → 04 Frida / 09 CE
│  └─ 拦请求改响应 → 13 中间人 / LSP / hook
└─ 交付
```

## 三、三种终点的完成定义

- **破解**：目标功能在干净环境（不联网、不开调试器）下稳定可用，重启后依然可用。
- **分析**：能写出"这个程序在什么条件下做什么"，且证据可复现。
- **提取**：拿到的东西能独立使用（密钥能解、协议能重放、资源能打开）。

## 四、工具优先级（决定快慢）

1. **先跑现成的**：`r2`、`ltrace`、`strace`、`frida-trace`、`dnSpy`、`jadx` — 多数简单目标 10 分钟出结果。
2. **再上图形**：IDA/Ghidra 用于理解逻辑，不是用来找字符串的。
3. **最后写脚本**：只有重复劳动（批量样本、批量补丁、批量扫规则）才值得写脚本。

很多人上来就开 IDA 看汇编，其实 `strings | grep -i "expire\|trial\|licen"` 就结束了。

## 五、Android 侧能力矩阵（本机）

| 能力 | 工具 | 备注 |
|---|---|---|
| 反编译 DEX | jadx / apktool / baksmali | jadx 读逻辑，apktool 出可重打包资源 |
| 改 smali | apktool + 手改 | 改完必须重签名 |
| 改 so | objdump / r2 / IDA / Ghidra | ARM64 为主 |
| 动态 | frida-server / gadget | root 用 server，免 root 用 gadget 重打包 |
| 抓包 | mitmproxy / r0capture | 有 SSL pinning 先过 13 |
| 内存 | frida Memory.scan | 游戏数值、令牌 |
| 重签名 | apksigner | v1+v2+v3，改过必须重签 |
| 脱壳 | frida-dexdump / 手脱 | 加固厂商见 05 |

## 六、产物目录约定

```
workspace/re/
├── YYYYMMDD-<目标名>/
│   ├── samples/        原始样本，只读
│   ├── unpacked/       脱壳产物
│   ├── dumps/          内存 dump、dex dump
│   ├── patches/        补丁 + .orig + bytes.txt
│   ├── scripts/        本次任务用到的脚本副本
│   ├── notes/          每样本一篇 md
│   └── out/            交付成品
└── README.md           一行一个任务，链到各自 notes
```

与 `./14-deliver.md` 第二节同一套结构，不另立。
---

> 作者：@assbl777　|　频道：@aits666
