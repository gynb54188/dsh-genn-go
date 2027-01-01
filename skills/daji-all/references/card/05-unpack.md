# 05 脱壳：把加密载荷变成可分析的文件

适用：`.rodata` 里有巨块高熵数据、运行时 `dlopen` 一个你看不到的文件、或 `mmap` 出可执行内存。

**核心认知：不要逆算法，去拿内存。** 解密器再花哨，最终都要在内存里出现明文 ELF 头 `7f 45 4c 46` 或 DEX 头 `dex\n`。

## 一、找准加载点

### 静态：看导入

```bash
readelf -sW f.so | grep -E 'dlopen|dlsym|mmap|mprotect|memfd'
```

只要出现 `android_dlopen_ext`，就一定有个字符串是载荷路径（或 `/proc/self/fd/N` 这种 memfd 路径）。

### 动态：hook 三个点

```javascript
// 见 scripts/card/frida_unpack.js，核心是这三段
Interceptor.attach(Module.findExportByName(null, "android_dlopen_ext"), {
    onEnter(args) {
        console.log("[dlopen_ext] " + args[0].readCString());
    }
});
Interceptor.attach(Module.findExportByName(null, "dlsym"), {
    onEnter(args) { console.log("[dlsym] " + args[1].readCString()); },
    onLeave(r) { console.log("  -> " + r); }
});
// 入口符号被调用的一瞬间，载荷已经在内存里了
```

## 二、dump 内存

### 方法 1：从 maps 找模块

```bash
su -c 'cat /proc/<pid>/maps | grep -E "\.so|rwxp|rwx"'
```

找到目标模块的 base 与 end：

```bash
python3 - <<'PY'
# 拿到 [start, end) 后直接从 /proc/pid/mem 读
import os
pid=1234; start=0x7000000000; end=0x7000120000
with open(f"/proc/{pid}/mem","rb",0) as m:
    m.seek(start); data=m.read(end-start)
open("/tmp/dumped.so","wb").write(data)
PY
```

需要 root；如果 `mem` 被拒绝，先 `prctl(PR_SET_DUMPABLE)` 正常 —— 一般 root 直接能读。

### 方法 2：Frida 直接读

```javascript
const m = Process.getModuleByName("libsjz_payload.so");
// 如果没有模块名（匿名映射），就按 maps 里的区间读
const buf = m.base.readByteArray(m.size);
// 写到 /data/local/tmp
```

### 方法 3：hook `mmap` + `mprotect`

载荷常走：`mmap(RW)` → 解密 → `mprotect(RX)` → 调用。在 `mprotect` 收到 `PROT_EXEC` 时 dump 这块区域，命中率最高。

```javascript
Interceptor.attach(Module.findExportByName(null, "mprotect"), {
    onEnter(a) {
        const p = a[0], len = a[1].toInt32(), prot = a[2].toInt32();
        if (prot & 0x4) {   // PROT_EXEC
            const hdr = Memory.readByteArray(p, 4);
            const b = new Uint8Array(hdr);
            if (b[0]==0x7f && b[1]==0x45 && b[2]==0x4c && b[3]==0x46) {
                console.log("[ELF!] base=" + p + " size=" + len);
                // 立即 dump
            }
        }
    }
});
```

## 三、修好 dump 出来的 so

dump 出来的文件常有两个毛病：

1. **文件头是映射视图**：`p_offset` 全是 0（因为内存里没有文件偏移）
2. **没有 section header**（不影响 dlopen，但不方便静态分析）

修复：

```python
# 用 LIEF 或 elftools 直接把程序头当成文件布局重排
# 简易办法：既然 dlopen 能加载，就直接用；分析时用 IDA/Ghidra "raw binary" 或按 p_vaddr 对齐
```

判断是否完整：`readelf -lW dumped.so` 能出段表、`readelf -dW` 能出 NEEDED ⇒ 基本可用。

## 四、载荷本身还有一层

很常见：dump 出来是合法 so，但代码里又有一段密文 + 自己的解密函数。特征：

- `.rodata` 里大块高熵
- 有 `uncompress`（zlib）或自定义循环
- 字符串里出现 key/nonce/iv

处理方式同上：**hook 解密函数的返回点**。

```javascript
const dec = Module.findBaseAddress("libsjz_payload.so").add(0x1234);  // 从反汇编拿
Interceptor.attach(dec, {
    onLeave(ret) {
        console.log(hexdump(ret, {length: 64}));
    }
});
```

## 五、识别加密算法（当必须自己解时）

| 特征 | 算法 | 备注 |
|---|---|---|
| `expand 32-byte k` | ChaCha20 | 32 字节 key + 12 字节 nonce，counter 常从 0 或 1 开始 |
| 16 字节 S-box `63 7c 77 7b f2 6b 6f c5` | AES | 查是否 CBC（有 IV）/ECB |
| `ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/` | Base64 | 常是外层编码，先解它 |
| 大量 `xor` 循环 + 单字节 key | 单字节异或 | 暴力 256 次 |
| `md5` 常量 `d76aa478` | MD5 | 多半用于签名而非加密 |

ChaCha20 直接用 `scripts/card/chacha20_tool.py`：

```bash
python3 scripts/card/chacha20_tool.py --key-hex <32字节> --nonce-hex <12字节> --in blob.bin --out plain.bin
# 或者试 counter 0/1
python3 scripts/card/chacha20_tool.py ... --counter 1
```

key 从哪来：紧跟常量附近的 32 字节、字符串、或 `getrandom` 的输出（这时 key 是随机生成的，必须 hook 拿）。

## 六、把载荷彻底本地化

目标：不联网也能跑。

1. dump 出 so → 放到 `lib/arm64-v8a/` 或同目录
2. 找到加载器里"解密 + dlopen"的整段逻辑，patch 成直接 `dlopen(本地路径)`
3. 或者更省事：保留加载器，用假服务器喂它原始载荷（如果载荷是服务端下发的，就自己存一份在本地，假服务器回这个 blob）

第 3 种最实用：**假服务器 + 固定载荷**，客户端以为在跟官方同步，实际拿的是你的副本。

## 七、常见翻车

1. **dump 早了**：`dlopen` 回调时数据可能还没解密完 → 在 `dlsym` 返回、或 `.init_array` 执行后 dump
2. **dump 晚了**：`.bss` 被改写 → 完整镜像要在 `dlopen` 返回后立刻取
3. **多段映射**：so 被拆成多个 `mmap`，按 maps 逐段拼
4. **fork 出来的子进程**：主进程里啥也没有 → `Interceptor.attach(fork)` 后跟子 pid
5. **anti-dump**：中间插了 `mprotect(PROT_NONE)`，dump 到 0 → 在 `mprotect` 改成 NONE 之前抢先读
