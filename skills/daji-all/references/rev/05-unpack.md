# 05 · 脱壳、dump 与 IAT 重建

## 一、先判壳（决定走哪条流水线）

```
检查项：节名 / 节熵 / 入口所在节 / 导入数量 / SizeOfImage 与 raw 之和的差 / TLS
```

| 壳 | 识别 | 难度 | 路线 |
|---|---|---|---|
| UPX | `.upx0/.upx1`、`UPX!` | ★ | `upx -d` 直接脱 |
| ASPack / PECompact | 节名明显、导入少量 | ★★ | ESP 定律 + Scylla |
| 自写壳 | 节名随机、OEP 在最后节 | ★★★ | 内存断点找 OEP |
| VMProtect | `.vmp0/.vmp1`、函数级虚拟化 | ★★★★★ | 只脱外层，内层走追踪/模拟 |
| Themida / WinLicense | 区段全 RWE、驱动反调试 | ★★★★★ | 同 VMP，优先运行时 hook |
| 商用加固（梆梆/爱加密/360/腾讯乐固） | 多 dex、so 加密、反调试 | ★★★★ | Frida dump + 内存重建 |

**重要判断**：VMProtect/Themida 的"完整还原原始代码"基本不现实。现实目标改成 **在受保护状态下把行为改掉**（hook 关键函数、改内存返回值、伪造授权响应）。这不是失败，这是正确路线。

## 二、UPX 与简单壳

```bash
upx -d packed.exe -o unpacked.exe
# 若 UPX 版本不匹配
upx --force -d packed.exe
```

UPX 改过魔数（把 `UPX!` 抹掉）时：手工把节名和 `UPX!` 标记补回去，或直接按 OEP 法脱。

APK 里的 UPX so：`upx -d lib/arm64-v8a/libx.so`。

## 三、OEP 定位四法

### 3.1 ESP 定律（32 位，最稳）

1. 入口处 `F8` 到 `pushad` 之后（或直接在入口 `F7` 进入）。
2. 在寄存器窗口对 **ESP** 下硬件访问断点（`hr esp`）。
3. `F9` 运行，第一次访问栈顶就是壳解压完跳回 OEP 的时刻。
4. 此时 ESP 指向的栈里有 `pushad` 保存的 8 个寄存器 → 在附近找跨节的大跳转 → 那就是 OEP。

### 3.2 内存断点（通用，覆盖面最大）

1. 入口后 `F8` 若干步。
2. 对 **代码段**（`.text`）设内存访问断点（`Memory breakpoint → on access`）。
3. 壳往代码段写入解密代码时会断下 → 单步到写入结束 → OEP 通常紧邻在跳转之后。

### 3.3 尾部跳转（静态预判，最快但需经验）

```bash
# 找最后一个壳节的末尾大跳转候选
r2 -q -c 'e asm.bytes=true; pd 60 @ 0x<last_section_end-0x100>' packed.exe
```

特征：`jmp rax` / `call rbx` / `push 0x... ; ret`。跳过去的地方如果导入表正常、代码像编译器产物，那就是 OEP。

### 3.4 硬件执行断点（自校验壳）

对"最后一节"的可执行区域设硬件执行断点（`ba e1 <addr>`），壳解密完成后执行到这里就断。适合节区被反复重写、内存断点刷屏的情况。

### 3.5 四法选择

| 情况 | 用哪个 |
|---|---|
| 32 位 + 有 pushad | ESP 定律 |
| 64 位 | 内存断点 / 尾部跳转（64 位没有 pushad） |
| 自校验、写代码段频繁断 | 硬件执行断点 |
| 想快、且是简单壳 | 尾部跳转静态查 |

## 四、dump

### 4.1 Scylla（x64dbg 插件）

1. OEP 处右键 → `Scylla` → `IAT Autosearch` → `Get Imports`。
2. 有无效项就 `Show Invalid` → 手工填或 `Trace` 重建。
3. `Dump` 存文件 → `Fix Dump`（选刚才的 dump）→ 生成可运行文件。

### 4.2 pe-sieve（扫描式 dump，反调试壳最优）

```bash
# 对运行中的进程直接 dump 私有可执行内存 + 被修改模块
pe-sieve64.exe /pid 1234 /out out_dir /dmode 3
# 递归扫所有进程
pe-sieve64.exe /shellc /out out_dir
```

优点：不需要停到 OEP，不需要过反调试，壳把代码解到内存里就已经被扫走了。缺点：产物零散，需要挑主模块。

### 4.3 Frida dump（Android）

```javascript
// 找一个已加载的 so 并 dump 整段
const m = Process.findModuleByName("libtarget.so");
const b = Memory.readByteArray(m.base, m.size);
const f = new File("/sdcard/" + m.name + ".dump", "wb");
f.write(b); f.flush(); f.close();
```

对加固 App 更有效的是 **frida-dexdump**：

```bash
pip install frida-dexdump
frida-dexdump -U -f com.target -d 3000
```
它遍历 ART 里所有已加载的 `DexFile`，把内存中的 dex 头按 `file_size` 抠出来，自动修复 magic。加固壳解密后的业务 dex 就在里面。

## 五、IAT 重建

### 5.1 为什么必须修

壳把导入表整个抹掉，运行时自己解析 API。dump 出来的文件里 `IMAGE_IMPORT_DESCRIPTOR` 全是 0，加载器跑不起来。

### 5.2 手工修法（Scylla 修不了时）

1. 在 dump 的 `.text` 里搜 `FF 15`（call [rip+disp]）/ `FF 25`（jmp [rip+disp]）指令。
2. 取每个目标地址，看落在哪个模块的地址范围内。
3. 反查该模块导出表，找到对应函数名。
4. 在 dump 里新建一个 `.idata` 节，写 `IMAGE_IMPORT_DESCRIPTOR` + `INT` + `IAT` + 名字字符串。
5. 把所有 `call [iat_slot]` 的目标改成新 IAT 里的槽位。
6. 修 `DataDirectory[1]` 指向新的导入表，`SizeOfImage` 按新节对齐补。

脚本化用 `lief`：

```python
import lief
b = lief.parse("dump.bin")
b.add_import("KERNEL32.dll", "CreateFileW")
b.add_import("KERNEL32.dll", "GetProcAddress")
b.write("fixed.exe")
```

### 5.3 修复判据

- `rabin2 -i fixed.exe` 能列出导入函数。
- 用 `PeView`/`CFF Explorer` 打开不报错。
- 双击能起来，或至少在调试器里能跑到 OEP 之后的正常逻辑。

## 六、Android 加固壳的现实路线

| 厂商 | 特征 | 打法 |
|---|---|---|
| 360 加固 | `libjiagu*.so`、`StubApp` | 找 `JNI_OnLoad` 后的解密点，frida-dexdump |
| 梆梆 | `libsecexe.so`、`SecShell` | 同上，注意反调试先过 |
| 腾讯乐固 | `libshella.so`、`StubShell` | 同上 |
| 爱加密 | `libexec.so`、`ijiami` | 同上 |
| 娜迦 | `libchaosvmp.so` | VM 化，走行为 hook |

通用思路：**不脱壳也能干活** —— 用 Frida 在 Java 层 hook 目标方法（壳不改方法签名的话），或者在 native 层 hook 壳解密后的函数。多数"去验证"根本不需要完整脱壳。

## 七、常见失败与处置

| 现象 | 原因 | 处置 |
|---|---|---|
| dump 出来运行直接崩 | IAT 没修 / 节属性错 | 修 IAT，重设 `Characteristics` |
| dump 后 IDA 全是 db | dump 起始地址不对 | 按 `SizeOfImage` 整段 dump，别只 dump 代码节 |
| OEP 找错 | 断在了壳内部循环 | 换方法，用"跨节大跳转"作为判据 |
| 脱完功能缺失 | 壳在别处还有校验（自校验、在线激活） | 找完整性检查点，一起处理 |
| Themida 脱不出 | VM 化 | 放弃完整还原，改行为 hook |
---

> 作者：@assbl777　|　频道：@aits666
