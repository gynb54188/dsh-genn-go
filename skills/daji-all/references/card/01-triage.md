# 01 取证：先看懂它是什么

不写一个字节之前，把下面 12 项填满。缺哪项就去补哪项，补不到为止。

## 一、身份确认

```bash
f=<样本>
file "$f"
ls -l "$f"; sha256sum "$f"
xxd -l 64 "$f"
```

判读：

| 头部 | 结论 | 后续路线 |
|---|---|---|
| `7f 45 4c 46` | ELF 可执行 | readelf + 反汇编 |
| `23 21` (`#!`) | 真脚本 | 直接读源码，最简单 |
| `50 4b 03 04` | ZIP（APK/JAR/DEB） | 按容器拆 |
| `dex\n` | DEX | jadx |
| `4d 5a` | PE | PE 头 + x64dbg |
| 前 4 字节奇怪但能 `#!/usr/bin/env xxx` | 包装器 | 看解释器是谁 |

**扩展名一律不信。** 发布者把 ELF 改名 `.sh` 是为了让一键脚本/终端面板点得动。

## 二、ELF 结构

```bash
readelf -h  "$f"          # 架构、类型(ET_DYN/ET_EXEC)、入口
readelf -lW "$f"          # 段：注意哪个段 rwx
readelf -SW "$f"          # 段区：.text 与 .rodata 体积比
readelf -dW "$f"          # NEEDED、RPATH（R$ORIGIN 可被利用劫持）
readelf -sW "$f" | head   # 动态符号：是否 strip
readelf -rW "$f" | head   # 重定位：init_array 项的可执行地址
```

三个立刻要判断的点：

1. **`.text` vs `.rodata` 比例**。代码 300KB、数据 10MB ⇒ 加载器 + 加密载荷。
2. **有没有 `__lcxx_override` / `_ZN` 符号** ⇒ C++ 实现，反编译可读性好。
3. **`init_array` 里的函数**：`readelf -x .init_array` + `readelf -rW` 查 RELATIVE 重定位，得到真实函数地址 —— 反调试、环境检测、字符串解密几乎都在这里。

```bash
# 取 init_array 的真实函数地址
readelf -rW "$f" | awk '$1=="0bbbce0"||/RELATIVE/' | head
```

## 三、导入表即能力表

```bash
readelf -sW "$f" | awk '$7=="UND"{print $8}' | sed 's/@.*//' | sort -u
```

按能力分组读，比逐条看快得多：

| 导入簇 | 含义 | 破解价值 |
|---|---|---|
| `socket/connect/sendto/recvfrom/gethostbyname` | 自己实现 HTTP/TCP | 抓包、改返回 |
| `execl/execlp/fork/pipe/dup2` + `/system/bin/curl` | 调外部 curl | hook curl 参数即可看全部流量 |
| `uncompress/inflate` | zlib 解压 | 载荷解压阶段 |
| `android_dlopen_ext/dlsym/dlclose` | 动态加载 so | **脱壳唯一入口** |
| `open/read/fopen/fread` + `/proc/self/maps` | 自读内存 | dump so / 反调试 |
| `prctl/ptrace` | 反调试、进程名伪装 | 见 07 |
| `getauxval/__system_property_get` | 环境指纹 | 见 06 |
| `fchmod/fsync` | 落地文件（载荷/指纹） | 找它写了什么 |
| `openlog/syslog` | 日志（常带明文调试信息） | 白捡字符串 |

## 四、字符串三筛

```bash
strings -n 4 "$f" > /tmp/s.txt
grep -aiE 'https?://|ftp://|/api/|\.php|:8080' /tmp/s.txt | sort -u     # 端点
grep -aiE 'licen|card|kami|token|auth|code|expire|use_time|recharge' /tmp/s.txt | sort -u
grep -aE  '/data/|/sdcard|/proc/|/system/|/dev/' /tmp/s.txt | sort -u   # 落地物
```

找不到中文很正常。中文常以三种形式藏起来：

1. **UTF-16LE/UTF-32**：用 `strings -e l` / `-e b`，或 `elf_hunt.py` 的宽字符扫描
2. **字符串表 + 运行时解密**：看到成片的 `T3....`、`....`、`\x00` 交替，基本就是
3. **完全加密**：只有符号名和导入，界面文字全在解密后出现

第 2、3 种情况直接进 `05-unpack.md` 找解密函数。

## 五、熵图

```bash
python3 scripts/card/elf_hunt.py "$f" --entropy
```

判读：

- 单段 0.0–5.0：明文/代码
- 5.5–7.5：压缩（zlib/gzip）或含大量字符串
- 7.9–8.0：加密（ChaCha/AES）或已压缩的高熵载荷
- **一整段 8.0 且体积巨大**：这就是要 dump 的东西

## 六、动态初探（可选，但快）

```bash
# Android：先看它到底往哪写、连哪
su -c 'strace -f -e trace=openat,connect,execve ./样本 2>&1 | head -100'
```

strace 一次能省半天：落地路径、连接 IP、执行了哪个子进程，全在里面。有 root 就直接看。

## 七、证据表（填完再动手）

```
样本名      :
sha256      :
格式/架构   :
入口/关键函数:
模型判定    :
验证端点    :
请求字段    :
返回字段    :
指纹文件    :
载荷形态    :
已确认未验证:
```
