# 01 · 环境与工具链

## 一、三段拓扑

| 段 | 跑什么 | 干什么 |
|---|---|---|
| **A 段 · Android 本机** | Termux + proot | APK/DEX/so、Frida、radare2、脚本、签名 |
| **B 段 · Linux VM/远端** | Ubuntu/Debian | ELF 动态调试、qemu、固件解包、批量扫描 |
| **C 段 · Windows VM/远端** | FLARE-VM | x86/x64 PE 动态调试、x64dbg、IDA、.NET |

**隔离要求**：C 段做样本分析时断网或用 inetsim；A/B 段不留样本明文（样本用 `infected` 密码 7z 存）。

## 二、A 段（Termux）一次装齐

```bash
pkg update -y && pkg upgrade -y
pkg install -y python binutils file tar zip unzip git curl wget openssl \
               clang make cmake ninja pkg-config jq ripgrep fd fzf tree \
               radare2 apktool aapt aapt2 zipalign openjdk-17 \
               binwalk tcpdump tsu which patchelf
pip install --upgrade pip
pip install capstone keystone-engine unicorn lief pyelftools pefile \
            androguard frida-tools mitmproxy z3-solver pycryptodome \
            requests yara-python
```

jadx（用官方 release 包，别用 pip 版）：

```bash
cd ~/tools && curl -LO https://github.com/skylot/jadx/releases/latest/download/jadx-1.5.1.zip
unzip -o jadx-1.5.1.zip -d jadx && chmod +x jadx/bin/jadx
echo 'export PATH=$HOME/tools/jadx/bin:$PATH' >> ~/.bashrc
```

frida-server（版本必须与 `pip show frida` 一致，架构按设备）：

```bash
VER=$(python -c "import frida;print(frida.__version__)")
curl -LO https://github.com/frida/frida/releases/download/$VER/frida-server-$VER-android-arm64.xz
unxz frida-server-$VER-android-arm64.xz && mv frida-server-$VER-android-arm64 frida-server
chmod +x frida-server
su -c "./frida-server -l 0.0.0.0 &"
```

## 三、C 段（Windows）必备

- **FLARE-VM**：一条 PowerShell 装齐 IDA Free、x64dbg、PE-bear、CFF Explorer、Detect It Easy、Scylla、HxD、Process Hacker、API Monitor、dnSpy、de4dot、capa、FLOSS。
- **x64dbg 插件**：Scylla（IAT 修复）、xAnalyzer、Snowman（反编译）、DotNetPlugin。
- **IDA Free** 够用；Ghidra 补反编译（Free 版无 x86 反编译时用 Ghidra）。

## 四、版本锁定（踩过的坑）

| 工具 | 建议版本 | 原因 |
|---|---|---|
| frida / frida-server | 完全一致 | 差一个补丁号就连不上 |
| jadx | ≥1.4.7 | 旧版对 kotlin 元数据解析崩 |
| apktool | ≥2.9 | 新版资源表（aapt2 编译）需要 |
| apksigner | 跟 build-tools 走 | v3 签名要求 |
| radare2 | ≥5.8 | `rabin2 -zz` 输出格式稳定 |
| Unicorn | 2.x | API 与 1.x 不兼容 |

## 五、常用一次性命令

```bash
# 结构摘要
rabin2 -I target; rabin2 -S target; rabin2 -zz target | head -80

# 熵（判壳）
python3 - <<'EOF'
import math,sys
d=open('target','rb').read()
def H(b):
    from collections import Counter
    c=Counter(b); n=len(b)
    return -sum(v/n*math.log2(v/n) for v in c.values())
print('file', round(H(d),3))
EOF

# 符号/导入
nm -D --defined-only lib.so | head
objdump -T lib.so | head
readelf -dW lib.so | head -30

# 打包类
apktool d app.apk -o app_src
jadx -d app_java --show-bad-code app.apk
unzip -o package.jar -d jar_out

# 抓包（Android 全局）
mitmdump -p 8080 -w cap.flow
```

## 六、性能与稳定

- 大 APK（>100MB）：先 `unzip -l` 看结构，只解需要的目录。
- IDA 分析大 so 很慢：关掉 "Analyze stack variables"，先 `-B` 批处理出 .asm。
- Frida 高频率 hook 会掉帧：用 `Interceptor.attach` 少用 `Stalker`，需要 trace 时限定函数范围。
- CE 扫内存前先冻结目标进程线程，避免扫描期间数值变化导致漏结果。

## 七、目录与命名

```
re/<sha16>/
├── sample           原始文件（只读）
├── sample.bak       回滚用
├── meta.json        {name, sha256, size, source, date, packer}
├── notes.md
├── unpacked/
├── dumps/
└── patches/
```
同一个样本复现分析时，直接进同目录，不新建。
---

> 作者：@assbl777　|　频道：@aits666
