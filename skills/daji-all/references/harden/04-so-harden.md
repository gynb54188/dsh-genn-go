# 04 SO 段加密与自定义 linker

## 1 ELF 结构速览

```
┌──────────────┐
│ ELF Header   │  64 字节（arm64）
├──────────────┤
│ Program Hdr  │  段表（决定加载时怎么映射）
├──────────────┤
│ .text        │  ← 代码，可加密
│ .rodata      │  ← 常量，可加密
│ .data        │  ← 已初始化数据，慎动
│ .dynamic     │  ← 动态链接信息，绝不能动
│ .rela.dyn    │  ← 重定位表，绝不能动
├──────────────┤
│ Section Hdr  │
└──────────────┘
```

**铁律**：只加密 `.text` 和 `.rodata`。碰 `.dynamic` / `.rela.*` / `.dynsym` / `.hash` 必崩。

---

## 2 段加密

### 2.1 加密

```sh
python3 scripts/harden/soharden.py encrypt libtarget.so -o libsealed.so \
  --pass 'xxx' --sections .text,.rodata
```

原理：

```python
from elftools.elf.elffile import ELFFile   # 或手写解析

with open(src, "rb") as f:
    elf = ELFFile(f)
    for name in [".text", ".rodata"]:
        sec = elf.get_section_by_name(name)
        off, size = sec["sh_offset"], sec["sh_size"]
        data = raw[off:off+size]
        enc = xchacha20(key, nonce, data)
        out[off:off+size] = enc
```

判据：`readelf -S libsealed.so | grep .text` 大小不变，但 `strings` 找不到原字符串。

### 2.2 运行时解密

在 `JNI_OnLoad` 或更早：

```c
// 需要加密时记录每段的 offset/size/nonce
static const struct {
    uintptr_t addr;   // 运行时地址（运行时计算）
    size_t    size;
    uint8_t   nonce[24];
} segs[] = {
    {0, 0x12000, {0x01, 0x02, ...}},   // .text
    {0, 0x08000, {0x11, 0x12, ...}},   // .rodata
};

__attribute__((constructor))
static void unseal(void) {
    Dl_info info;
    dladdr((void*)unseal, &info);        // 拿本 so 基址
    uintptr_t base = (uintptr_t)info.dli_fbase;

    for (int i = 0; i < 2; i++) {
        uint8_t *p = (uint8_t*)(base + segs[i].addr);
        mprotect(p, segs[i].size, PROT_READ|PROT_WRITE|PROT_EXEC);
        xchacha20(p, segs[i].size, segs[i].nonce);
        mprotect(p, segs[i].size, PROT_READ|PROT_EXEC);
        __builtin___clear_cache((char*)p, (char*)p + segs[i].size);  // 必须
    }
}
```

**关键点**：

| 点 | 说明 |
|---|---|
| `dladdr` 取基址 | 比 `/proc/self/maps` 可靠，不受路径限制 |
| `mprotect` | 先 RWX 才能写代码段 |
| `clear_cache` | ARM 上必须刷指令缓存，否则执行旧指令 |
| `constructor` | 早于所有 JNI 调用 |

判据：解密后调用该 so 的导出函数返回正常值。

---

## 3 自定义 linker

标准 `dlopen` 会暴露：
- so 路径在 `/proc/pid/maps` 可见
- 加载前后的 so 可被 hook

自定义 linker 做三件事：

1. 自己 `mmap` 匿名内存
2. 手工处理重定位
3. 不落文件

```c
void* custom_load(const uint8_t *elf, size_t len) {
    Elf64_Ehdr *eh = (Elf64_Ehdr*)elf;
    // 1 按 program header 映射
    uintptr_t base = 0;
    for (int i = 0; i < eh->e_phnum; i++) {
        Elf64_Phdr *ph = (Elf64_Phdr*)(elf + eh->e_phoff + i*sizeof(*ph));
        if (ph->p_type != PT_LOAD) continue;
        if (!base) base = (uintptr_t)mmap(NULL, ph->p_memsz,
                        PROT_READ|PROT_WRITE|PROT_EXEC,
                        MAP_PRIVATE|MAP_ANONYMOUS, -1, 0);
        memcpy((void*)(base + ph->p_vaddr), elf + ph->p_offset, ph->p_filesz);
    }
    // 2 处理重定位（简化：只处理 R_AARCH64_RELATIVE）
    Elf64_Dyn *dyn = (Elf64_Dyn*)(base + eh->e_phoff /* 应按 PT_DYNAMIC 找 */);
    // 3 调 init_array
    // ...
    return (void*)base;
}
```

完整实现见 `assets/templates/linker.c`（骨架，需按目标 so 补重定位类型）。

判据：`/proc/self/maps` 里该 so 显示为匿名段（无文件名）。

---

## 4 符号隐藏

```sh
# 1 strip 调试符号
python3 scripts/harden/soharden.py strip libtarget.so

# 2 编译时隐藏可见性
-fvisibility=hidden
__attribute__((visibility("default"))) void jni_entry(void);   // 只暴露这一个

# 3 导出表最小化
readelf --dyn-syms libtarget.so | grep -c FUNC   # 期望 1-3 个
```

判据：`nm -D libtarget.so` 只剩 `JNI_OnLoad` 和少数必需符号。

---

## 5 完整性自校验

```c
// 编译期记录 .text 的 CRC
static const uint32_t TEXT_CRC = 0xDEADBEEF;
static const size_t   TEXT_LEN = 0x12000;

__attribute__((constructor))
static void check_integrity(void) {
    Dl_info info;
    dladdr((void*)check_integrity, &info);
    uint8_t *base = (uint8_t*)info.dli_fbase;
    uint8_t *text = base + TEXT_OFFSET;

    uint32_t crc = crc32(text, TEXT_LEN);
    if (crc != TEXT_CRC) {
        // 不直接 exit，做静默降级，避免暴露检测点
        volatile int *p = NULL;
        *p = 0;   // 或者走错误分支逻辑
    }
}
```

判据：改一个字节后程序行为异常（不是立即崩溃，避免被定位）。

---

## 6 反调试

```c
#include <sys/ptrace.h>
#include <stdio.h>

static int anti_debug(void) {
    // 1 自锁：已附加则返回 -1
    if (ptrace(PTRACE_TRACEME, 0, 1, 0) < 0) return 1;

    // 2 读 TracerPid
    FILE *f = fopen("/proc/self/status", "r");
    char buf[256];
    while (fgets(buf, sizeof(buf), f)) {
        if (strncmp(buf, "TracerPid:", 10) == 0) {
            int pid = atoi(buf + 10);
            fclose(f);
            return pid != 0;
        }
    }
    fclose(f);
    return 0;
}
```

判据：`gdb` 附加后该函数返回 1。

---

## 7 失败分支

| 现象 | 成因 | 处置 |
|---|---|---|
| 加载即崩 SIGSEGV | 加密了 `.dynamic` 或重定位表 | 只加密 `.text`/`.rodata` |
| 崩在 `clear_cache` 前 | 指令缓存未刷 | `__builtin___clear_cache` 必调 |
| `mprotect` 返回 -1 | 页不对齐 | 地址向下对齐到 4096 |
| 解密后字符串仍可见 | 只加密了 `.text` | 把 `.rodata` 加上 |
| 自定义 loader 崩 | 未处理全部重定位类型 | 先只支持 `R_AARCH64_RELATIVE`，其余跳过并记日志 |
| JNI 找不到符号 | strip 过头 | 保留 `JNI_OnLoad` 与 `Java_*` |
| 反调试误报 | 系统自带 ptrace 场景 | 只做一次检测，不重复锁 |
