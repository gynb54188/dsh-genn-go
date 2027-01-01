# 03 二进制补丁速查

原则：**只改语义最小的一处**。改得越少，越不容易撞上完整性校验，也越容易在下一版复用思路。

## 一、定位（先有地址再谈字节）

```bash
# radare2 交互式定位
r2 -q -A sample.bin
> axt @ 0x<字符串vaddr>        # 谁引用了这个字符串
> pdf @ 0x<函数>               # 反汇编该函数
> /ad mov w0, 1                # 全文件搜指令（慢，慎用）
> pd 20 @ 0x<地址>             # 指定地址看 20 条
```

没有 r2 时用 python：

```bash
python3 scripts/card/elf_hunt.py sample.bin --find "卡密"     # 返回 vaddr
objdump -d --start-address=0x... --stop-address=0x... sample.bin   # x86
# aarch64 用 llvm-objdump 或 r2
```

## 二、aarch64 常用改写

固定字节（小端写入）：

| 目的 | 汇编 | 字节 |
|---|---|---|
| 空操作 | `nop` | `1F 20 03 D5` |
| 返回 | `ret` | `C0 03 5F D6` |
| 返回 1 | `mov w0, #1` + `ret` | `20 00 80 52 C0 03 5F D6` |
| 返回 0 | `mov w0, #0` + `ret` | `00 00 80 52 C0 03 5F D6` |
| 返回 -1 | `mov w0, #-1` + `ret` | `00 00 80 12 C0 03 5F D6` |
| 条件置真 | `cset w0, eq` | `E0 17 9F 1A` |
| 无条件跳 | `b <目标>` | `(0x14000000 \| imm26)` |
| 永假比较 | `cmp w0, w0` | `1F 00 00 6B` |

条件跳转编码（`b.cond`）：`0x54000000 | (imm19<<5) | cond`，`imm19 = (目标 - 当前)>>2`，范围 ±1MB。

条件码：`EQ=0, NE=1, CS=2, CC=3, MI=4, PL=5, VS=6, VC=7, HI=8, LS=9, GE=10, LT=11, GT=12, LE=13, AL=14`

`cbz/cbnz`：`0x34000000` / `0x35000000`，`imm19` 在 bit5 起，`Rt` 在 bit0。

**最常用的三种改法**：

```
# 1) 让"失败分支"永远不跳：把 b.eq/cbz 改成 nop
原:  b.eq  fail        (0x5400xxxx)
改:  nop               (1F 20 03 D5)

# 2) 让"成功分支"永远跳：条件跳改无条件跳
原:  b.ne  ok          (0x54000061)
改:  b     ok          (0x14000000 | imm26)

# 3) 让函数直接返回成功：函数首 8 字节整体替换
改:  mov w0, #1 ; ret   (20 00 80 52 C0 03 5F D6)
```

**注意 PAC**：函数开头有 `paciasp` 时，只能在 `paciasp` 之后插入改动；把整个函数头换成 `mov/ret` 会跳过 `autiasp`，返回时 `ret` 用的是未签名的 LR —— 单线程下通常没事，但被 `pacia` 签过的调用链会炸。稳妥做法：保留 `paciasp ... autiasp`，只改中间的条件。

## 三、x86_64 常用改写

| 目的 | 汇编 | 字节 |
|---|---|---|
| 空操作 | `nop` | `90` |
| 返回 | `ret` | `C3` |
| 返回 1 | `mov eax,1; ret` | `B8 01 00 00 00 C3` |
| 返回 0 | `xor eax,eax; ret` | `31 C0 C3` |
| 条件跳转改无条件 | `jz rel8` → `jmp rel8` | `74 xx` → `EB xx` |
| 条件跳转改空操作 | `jz rel8` → `nop nop` | `74 xx` → `90 90` |
| 近跳转（6 字节） | `0F 84 xx xx xx xx` → `90 E9 yy yy yy yy` | 见下 |

近跳转换算：原指令 6 字节、相对偏移基于下一条指令。改成 `E9` 时，新偏移 = 目标 - (本指令地址 + 5)，且需要把前面补一个 `90` 保持长度（否则后续地址全部错位，不重排就直接改会崩）。

**函数序言替换法**：函数首字节改成 `B8 01 00 00 00 C3`（返回 1），剩下原字节不管 —— 只要调用方不依赖被跳过的序言副作用。

## 四、用脚本打补丁

```bash
# 按文件偏移
python3 scripts/card/elf_patch.py sample.bin --offset 0x1234 --hex "1F2003D5" -o sample.patched

# 按虚拟地址（自动换算，支持 PIE 的 vaddr→offset）
python3 scripts/card/elf_patch.py sample.bin --vaddr 0xbb303c --bytes "20008052C0035FD6" -o out.bin

# 用内置模板
python3 scripts/card/elf_patch.py sample.bin --vaddr 0x1234 --template ret1 -o out.bin
python3 scripts/card/elf_patch.py sample.bin --vaddr 0x1234 --template nop4 -o out.bin

# 打之前先反汇编核对（不写入）
python3 scripts/card/elf_patch.py sample.bin --vaddr 0x1234 --show
```

脚本安全措施：默认 `.bak` 备份、写入前打印原字节与新字节、CRC 变化提示。

## 五、打完必须自检

```bash
file out.bin && readelf -h out.bin | head -5
# 反汇编确认
r2 -q -c "pd 6 @ 0x<地址>" out.bin
# 跑起来验证
```

四类常见翻车：

1. **改了 4 字节却覆盖了相邻指令**（aarch64 固定 4 字节对齐，不会；x86 变长指令会）
2. **`.text` 段有校验**：启动时自读文件算 CRC，改了必退出 → 先找到校验函数 patch 掉
3. **优化后的代码有两处判断**：一处给你看，一处真干活 → 断网/断服务端逼出来
4. **PIE 基址**：静态改文件不受影响；内存 patch 要加基址

## 六、APK 内 so 的额外步骤

```bash
unzip app.apk -d app_x
# 改 lib/arm64-v8a/libxxx.so
zip -r new.apk .          # 保留原结构，先删 META-INF
zipalign -f 4 new.apk aligned.apk
apksigner sign --ks my.jks --out signed.apk aligned.apk
```

若程序自校验签名（读 `PackageInfo.signatures` 对比），需同时 patch 签名校验函数，否则改了也白改。
