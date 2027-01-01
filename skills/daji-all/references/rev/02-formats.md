# 02 · 二进制格式内幕（PE / ELF / DEX / Mach-O）

## 一、PE（Windows）

### 1.1 头结构拓扑

```
DOS Header (0x40) → e_lfanew → NT Headers
   Signature "PE\0\0"
   FileHeader: Machine, NumberOfSections, SizeOfOptionalHeader, Characteristics
   OptionalHeader: Magic(0x10b=PE32 / 0x20b=PE32+), AddressOfEntryPoint,
                   ImageBase, SectionAlignment, FileAlignment,
                   SizeOfImage, SizeOfHeaders, DataDirectory[16]
Section Table → 每个 IMAGE_SECTION_HEADER(40 字节): Name, VirtualSize, VirtualAddress,
                 SizeOfRawData, PointerToRawData, Characteristics
```

关键数据目录下标：0 导出、1 导入、2 资源、5 重定位、6 调试、9 TLS、10 加载配置、14 CLR。

### 1.2 RVA ↔ FOA（必须背下）

```python
def rva2foa(rva, secs, size_of_headers):
    for name, va, vsize, raw_size, raw_ptr in secs:
        if va <= rva < va + max(vsize, raw_size):
            if rva - va >= raw_size:      # 落在 BSS，文件里没有
                return None
            return rva - va + raw_ptr
    return rva if rva < size_of_headers else None
```

反向 `foa2rva` 同理用 `raw_ptr <= foa < raw_ptr+raw_size`。

### 1.3 导入表

`IMAGE_IMPORT_DESCRIPTOR` 数组，以全 0 结尾：OriginalFirstThunk(INT)、TimeDateStamp、ForwarderChain、Name(RVA→DLL 名)、FirstThunk(IAT)。

- 导入按序号（Ordinal）时 `INT` 最高位为 1，低位是序号，不是名字指针。
- **壳的典型指纹**：导入表只有 `LoadLibraryA` + `GetProcAddress`（+ `VirtualAlloc`/`VirtualProtect`），其余函数运行期解析。

### 1.4 导出 / 重定位 / TLS

- 导出：`IMAGE_EXPORT_DIRECTORY` 三个并行数组（AddressOfFunctions / AddressOfNames / AddressOfNameOrdinals）。转发导出时函数 RVA 落在导出目录范围内，指向 `DLL.Func` 字符串。
- 重定位：`.reloc` 里 `IMAGE_BASE_RELOCATION` 块，type 3 = HIGHLOW（32 位），type 10 = DIR64。改 ImageBase 后必须修，否则全局指针全错。
- **TLS 回调是壳最爱藏身的地方**：`IMAGE_TLS_DIRECTORY.AddressOfCallBacks` 指向回调数组，在 `AddressOfEntryPoint` **之前**执行。如果程序行为在入口前就发生，先看这里。

### 1.5 .NET

`DataDirectory[14]` → `IMAGE_COR20_HEADER` → Metadata（BSJB 签名）→ `#~`（表流）、`#Strings`、`#US`（用户字符串）、`#Blob`。

- `#US` 堆存的是 UTF-16 字符串（前有长度前缀），**加密的 .NET 样本常把配置藏这里**，可以静态读出而不执行。
- 混淆判断：类型名全是 `A.B.C`/乱码、方法体只有 `br`/`switch`、字符串全部 `Convert.FromBase64String` 包裹。

### 1.6 判壳特征表

| 特征 | 含义 |
|---|---|
| 节名 `.upx0/.upx1`、`UPX!` 标记 | UPX |
| 节名 `.aspack`/`.adata` | ASPack |
| 节名 `.vmp0/.vmp1`、导入极少、入口在最后节 | VMProtect |
| 节名 `.themida`/`.winlice`、区段全可写可执行 | Themida/WinLicense |
| 节熵 >7.2 且代码段不该这么高 | 加密壳/压缩壳 |
| `SizeOfImage` 远大于 `SizeOfRawData` 之和 | 运行期自解密扩展 |
| 入口点落在最后一个节 | 壳的典型布局 |

## 二、ELF（Linux / Android）

### 2.1 段与节

- **段（Program Header）**决定加载：`PT_LOAD` 的 `p_flags`（R=4 W=2 X=1）、`p_vaddr`、`p_filesz`、`p_memsz`。
- **节（Section Header）**只对静态分析有意义，strip 后可能全没了，但段一定在。
- Android `.so` 关键节：`.text`（代码）、`.plt`/`.got`（外部调用）、`.init_array`（构造函数，`__attribute__((constructor))` 和 JNI_OnLoad 注册点常在这）、`.data.rel.ro`（vtable/函数指针表）。

### 2.2 PLT / GOT 延迟绑定

调用 `printf` 时先跳 `.plt` 桩 → 跳 `GOT` 表项 → 首次指向 `plt[0]`（resolver），解析后写回 GOT。
所以：**hook 外部函数改 GOT 是最省事的**（`GOT[printf] = my_printf`），比 patch PLT 稳。

```python
# pyelftools 读 GOT 与重定位
from elftools.elf.elffile import ELFFile
f = ELFFile(open('lib.so','rb'))
rel = f.get_section_by_name('.rela.plt')
for r in rel.iter_relocations():
    print(hex(r['r_offset']), f.get_section(r['r_info_sym']).name if False else r['r_info_sym'])
```

### 2.3 init_array

`DT_INIT_ARRAY` 指向函数指针数组，在 `main` 前执行。加固壳、反调试、JNI 注册都在这。
`readelf -d lib.so | grep INIT_ARRAY` 拿到偏移，再 `r2 -q -c "pxq 0x40 @ <addr>"` 看函数地址。

### 2.4 Android 特有点

- `JNI_OnLoad`：`RegisterNatives` 注册的 Java↔native 映射表，**方法名会被抹成 `sub_xxxx`，但映射表在内存里**，用 Frida hook `RegisterNatives` 直接打印。
- `__attribute__((visibility("hidden")))` 导出为空 → 静态找不到入口，必须动态。
- `android_dlopen_ext`、`/proc/self/maps` 检测、`ptrace(PTRACE_TRACEME)` 是常见反调试。

## 三、DEX / ART

- DEX 头：`magic`(dex\n035/037/038/039)、`checksum`(adler32)、`signature`(sha1)、`file_size`、`string_ids`/`type_ids`/`proto_ids`/`field_ids`/`method_ids`/`class_defs` 的 size+off。
- **改 DEX 必须重算**：`signature`（SHA1 of 从 32 字节到末尾）、`checksum`（Adler32 of 从 12 字节到末尾）。否则 ART 直接拒绝加载。
- 多 DEX：`classes.dex`、`classes2.dex`…，加固壳的壳 dex 在 `classes.dex`，真实业务在别的 dex 或运行时解密。
- ART 运行时：`oat`/`vdex`/`odex` 是预编译产物，分析时优先看 APK 里的 dex，不要看 oat（机器码难读）。
- `invoke-custom` / lambda：smali 里表现为 `LambdaMetafactory`，实际逻辑在同类的 `lambda$xxx$0` 静态方法里。

## 四、Mach-O（遇到 iOS/macOS 时）

`Mach Header (0xfeedfacf)` → `LC_SEGMENT_64`（`__TEXT`/`__DATA`/`__LINKEDIT`）→ `LC_SYMTAB`、`LC_DYLD_INFO_ONLY`（绑定信息）、`LC_CODE_SIGNATURE`。
改二进制后必须重签（`codesign -f -s -`），否则拒绝加载。

## 五、跨格式通用套路

1. **找字符串 → 找引用 → 找函数 → 找分支**，这条路在所有格式上都成立。
2. **找表**：vtable、函数指针数组、跳转表、注册表。表比代码好改。
3. **找常量**：魔法数（AES S-box、CRC 多项式、Base64 表、RSA 指数 65537）直接定位加密实现。
4. **找交叉引用**：任何"这里为什么被调用"的问题，都用 xref 回答，不要靠猜。
---

> 作者：@assbl777　|　频道：@aits666
