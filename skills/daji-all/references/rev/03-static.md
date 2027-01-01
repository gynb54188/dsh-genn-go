# 03 · 静态分析（IDA / Ghidra / radare2）

## 一、加载选项决定一半成败

- **IDA**：`Options → Processor specific`，ARM64 选 `ARM Little-endian`，x86 保持默认；`Loading options` 里 **Manual load** 用于改基址（DLL 被 rebase 时）。
- **Ghidra**：`Language` 一定要对（ARM:LE:64:v8A / x86:LE:64:default）；`Base Address` 对 PIE 无所谓，对裸 dump 必须填。
- **r2**：`r2 -A -a arm -b 64 lib.so`；裸 dump 用 `r2 -m 0x0 -B 0x400000 dump.bin`。

## 二、首轮 15 分钟固定动作

1. **看入口和 init**：`entry0`、`.init_array`、`JNI_OnLoad`、`DllMain`。
2. **看导入**：哪些是网络、文件、加密、进程、注册表。导入表就是"能力清单"。
3. **看字符串**：按长度和语义排序，找 URL、路径、提示语、错误码、算法名。
4. **看导出**：对外接口就是攻击面。
5. **建函数地图**：`afl` 列函数，按大小排序，最小的往往是工具函数（加密、校验），最大的往往是主逻辑。
6. **找主逻辑**：从字符串 xref 反向，比从入口正向快 10 倍。

```
r2 -A target
[0x0000]> aaa
[0x0000]> izq | sort -k2 | tail -40      # 字符串
[0x0000]> axt @ 0x...                    # 谁引用了这个字符串
[0x0000]> aflm | sort -k1 | tail -20     # 最大的函数
[0x0000]> pdf @ sym.main
```

## 三、IDA 实战

### 3.1 重命名与类型（能省掉 70% 的阅读成本）

- 看到 `v3 = a2 + 8; v4 = *(v3 + 16)` 这种，先 `T` 定义结构体，再 `Y` 改函数签名。
- 对返回错误码的函数，用 `SetType` 把返回改成 `enum`，判断分支会立刻可读。
- IDA 里 `Shift+F12`（字符串窗口）→ 双击 → `X`（xref）是定位校验点的第一入口。

### 3.2 FLIRT / Lumina 签名

静态链接的 OpenSSL、libc 会变成几千个无名函数。用 FLIRT 签名库（`flirt/firstrun`）批量识别，能瞬间还原 `SHA256_Update`、`AES_encrypt` 这类函数名。

Ghidra 用 `Function ID` 或 `Find Crypt` 插件；r2 用 `zignatures`。

### 3.3 IDAPython 常用四段

```python
# 1) 列出所有导入 + 调用次数
import idautils, idc
from collections import Counter
c = Counter()
for ea, name in idautils.Names():
    if idc.is_import(idc.get_full_flags(ea)):
        c[name] += len(list(idautils.CodeRefsTo(ea, 0)))
for n, k in c.most_common(40):
    print(f"{k:5d}  {n}")
```

```python
# 2) 打印某函数内所有字符串引用（配置提取常用）
import idautils, idc
def dump_strs(fn_ea):
    for ea in idautils.Functions(fn_ea, idc.get_func_attr(fn_ea, idc.FUNCATTR_END)):
        for ref in idautils.DataRefsFrom(ea):
            s = idc.get_strlit_contents(ref)
            if s: print(hex(ea), s.decode('utf-8', 'replace'))
```

```python
# 3) 扫 32+ 位 hex 常量（C2 域名哈希、AES key 常见）
import idautils, idc, re
for ea in idautils.Heads():
    d = idc.get_bytes(ea, 32)
    if d and re.fullmatch(rb'[0-9a-fA-F]{32,}', d):
        print(hex(ea), d[:64])
```

```python
# 4) 给"取地址再调用"的间接调用建 xref（还原 C2 分发表）
import idautils, idc
for ea in idautils.Heads():
    m = idc.print_insn_mnem(ea)
    if m in ("lea", "mov"):
        src = idc.get_operand_value(ea, 1)
        f = idc.get_func_name(src)
        if f and not f.startswith("sub_"):
            idc.set_cmt(ea, "-> " + f, 0)
```

### 3.4 反编译质量提升

- **栈变量修复**：函数开头 `mov [rbp-xx], rdi` 一串，右键 → `Force new variable`，然后把类型设对。
- **指针运算**：`*(_QWORD *)(a1 + 24)` 太多时，用结构体替换 `a1`，字段会变成 `a1->field_18`。
- **noreturn**：`exit`/`abort`/`__stack_chk_fail` 设 `noreturn`，能砍掉一堆死分支。
- **Ghidra 独有**：`Decompiler → Edit Function Signature`，`Auto-detect` 参数类型比 IDA 强。

## 四、定位"校验点"的五条捷径（静态）

1. **提示字符串**：`"Invalid"`、`"Expired"`、`"Trial"`、`"Activate"`、`"License"`、`"注册"`、`"试用"`、`"到期"`。中文程序尤其好用。
2. **错误码常量**：`0xDEADBEEF`、`-1`、`0x1F4`、`E_INVALIDARG`。函数返回值决定分支。
3. **时间 API**：`GetSystemTime`、`time`、`difftime`、`GetTickCount64` → 试用期判断在这。
4. **注册表/文件**：`RegQueryValueEx`、`CreateFile("*.lic")` → 授权状态存储。
5. **对话框**：`MessageBoxA`、`DialogBoxParamA` 的 xref 往前一层就是判断。

## 五、r2 一遍流（适合脚本化、批量）

```bash
r2 -q -A -c '
  izq~http; 
  axtj @@ str.*http*;
  afl~sym.;
  s sym.main; pdf
' target
```

批量扫样本：

```bash
for f in samples/*; do
  echo "== $f"
  r2 -q -c 'izz~C2|http|cmd|url' "$f" 2>/dev/null | head -20
done
```

## 六、判断"改了没生效"的三个检查

1. 你改的地址是不是**运行时真正执行的地址**（PIE 重定位后不同）？
2. 有没有**第二份代码**（JIT、解密后才执行的段、服务端权威）？
3. 有没有**完整性校验**（文件哈希、CRC、签名）在启动时把改动回滚？

这三条一查，90% 的"改了没用"都能定位。
---

> 作者：@assbl777　|　频道：@aits666
