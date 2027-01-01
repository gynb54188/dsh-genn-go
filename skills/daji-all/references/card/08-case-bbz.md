# 08 案例复盘：八宝粥 11.27 加载器

真实样本，给模型一个"完整长什么样"的参照。所有数据来自静态分析。

## 样本指纹

```
文件名   八宝粥11.27.sh（扩展名伪装）
SHA256   见 triage 输出
大小     12,311,512 字节
格式     ELF 64-bit LSB PIE, ARM aarch64, dynamically linked
解释器   /system/bin/linker64
入口     0xb63300
符号     已 strip，无导出函数
加固     ARM PAC（paciasp/autiasp）、FULL RELRO、stack canary
```

## 结构判读（关键一课）

```
.text      344,404 字节     ← 只有壳
.rodata  11,797,060 字节    ← 熵 8.00，全加密载荷
```

**体积比 1:34，且 rodata 熵满格** ⇒ 这是加载器，真正业务在加密载荷里。

`.rodata` 分块熵：

```
0xf280 起，每 256KB 采样：7.93, 8.00, 8.00, ... 直到末尾 5.46
```

7.93 那块是**头部元数据**（含明文日期 `20261007`、若干结构化字段），后面全是密文。

## 加密方案

| 证据 | 位置 | 结论 |
|---|---|---|
| `expand 32-byte k` | `0xfd82` | ChaCha20 |
| 标准 Base64 表 | `0x10866` | 外层 Base64 编码 |
| 导入 `uncompress` | — | 可能再套一层 zlib |

即：`Base64 → ChaCha20 → (zlib)` 三段式。

## 加载链路（完整）

```
1. init_array[0] @ 0xbb303c
      getauxval(AT_HWCAP)            → 失败则走 property 分支
      __system_property_get("ro.arch") → 与 "exynos9810" 比对
      结果写 .bss+0xda0              → 机型/模拟器适配标志

2. 主流程
      读 /data/adb/.t3_device        → 设备指纹（root 目录 ⇒ 必须 root 跑）
      读 /data/adb/.t3_aq            → 本地缓存

3. 联网鉴权
      execl("/system/bin/curl", "curl", "--insecure", "--silent", ...)
      POST application/x-www-form-urlencoded
      域名：w.t3yanzheng.com / w2~w5（五个备用）
      资源：w.t3data.net
      字段：code / token / time / msg / amount / recharge / use_time

4. 解密 + 加载
      .rodata 密文 → Base64 解 → ChaCha20 解 → uncompress
      落地（open/fchmod/fwrite/fsync）
      android_dlopen_ext("libsjz_payload.so")
      dlsym("uam_payload_entry")
      调用入口
```

## 关键证据地址

| 项 | 值 |
|---|---|
| 入口 | `0xb63300` |
| init_array[0] | `0xbb303c`（PAC 保护，函数体 152 字节） |
| init_array 重定位目标 | `0xbb303c, 0xbb3380, 0xb7b788, 0xb74020` |
| ChaCha 常量 | `0xfd82` |
| Base64 表 | `0x10866` |
| `libsjz_payload.so` 字符串 | `0x10ae7` |
| `uam_payload_entry` 字符串 | `0x10a74` |
| `/system/bin/curl` | `0x10af9` |
| `/data/adb/.t3_device` | `0xf82f` |
| `/data/adb/.t3_aq` | `0x10e9c` |
| `UAM_CHAINED` | `0x10d55` |
| 验证域名 | `w/w2/w3/w4/w5.t3yanzheng.com`、`w.t3data.net` |

## 这个案例该走哪条路

**模型判定**：混合型（4 指纹 + 2 服务端裁决 + 3 下发载荷 + 5 心跳 `use_time`）。

**推荐顺序**：

1. **脱壳优先**（路线 C）。理由：`libsjz_payload.so` 才是全部价值所在，拿到它之后一切都可以本地化。入口明确（`dlopen` + `uam_payload_entry`），dump 难度低。
2. dump 出来后**看载荷内部的二次校验**。壳只做"验证 + 加载"，载荷里通常还有一层"我是不是被授权过"的检查。
3. 载荷拿下后做**假服务器**（路线 A），因为壳的协议字段已经全部可见，伪造成本低。
4. 最后才考虑 patch 壳（路线 B）——因为壳一旦升级，补丁全废。

**不建议**：直接 patch `0xbb303c`（那只是机型判断，不是验证点）。

## 复现命令

```bash
# 1. 取证
bash scripts/card/triage.sh 八宝粥11.27.sh
python3 scripts/card/elf_hunt.py 八宝粥11.27.sh

# 2. 看 init_array
python3 scripts/card/elf_hunt.py 八宝粥11.27.sh --initarray

# 3. 反汇编关键函数
r2 -q -A 八宝粥11.27.sh -c "pdf @ 0xbb303c"

# 4. 上机脱壳
frida -U -f /data/local/tmp/bbz -l scripts/card/frida_unpack.js
# 预期输出：
#   [dlopen_ext] libsjz_payload.so
#   [dlsym] uam_payload_entry -> 0x...
#   dumped: /data/local/tmp/dump/libsjz_payload.so

# 5. 假服务器（拿到协议后）
python3 scripts/card/fake_auth_server.py --port 443 --certfull /tmp/full.pem
```

## 从案例提炼的通用规律

1. **`.sh` 后缀 + 十几 MB** ⇒ 十有八九是改名的 ELF，先 `file`
2. **五个备用域名** ⇒ 反制时五个都要写 hosts
3. **`--insecure` 出现** ⇒ 证书校验是关的，抓包零成本
4. **`/data/adb` 落地** ⇒ 必须 root，同时说明它不怕你看文件
5. **init_array 里的 `ro.arch` 判断** ⇒ 不是验证，是兼容性，patch 它没用
6. **`uam_payload_entry` 这种"载荷调用约定"符号** ⇒ 加载器与载荷的契约就这一个函数，dump 后从它开始读
