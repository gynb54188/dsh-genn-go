# 07 · 授权破解与 keygen

## 一、授权模型分类（先认出是哪一类，决定打哪）

| 模型 | 表现 | 打法 |
|---|---|---|
| 序列号本地校验 | 输入码 + 本地算法 | keygen（推导算法）或 patch 结果 |
| 密钥文件（.lic/.key） | 读文件解析签名 | 伪造文件 / patch 验签 |
| 在线激活 | 请求服务器，返回 token | 拦截改响应 / 伪造本地缓存 / patch 判断 |
| 试用期 | 首次运行写时间戳 | 清时间戳 / patch 时间比较 |
| 功能开关 | 有 license 字段 | patch 字段读取处 |
| 硬件绑定 | 机器码 + 算法 | 改机器码获取函数 / 生成对应码 |
| 授权服务（浮动 license） | 内网 License Server | 自建假服务器 |
| DRM（Widevine/PlayReady） | 加密内容 + 证书链 | 不做全链，改播放器/取解密后帧 |

## 二、定位校验点五法

### 2.1 字符串搜索（最快，先做）

```bash
strings -n 5 target | grep -iE "licen|serial|activat|expire|trial|regist|invalid|unauthor|注册|试用|激活|到期|授权"
```

中文程序：用 UTF-16 搜。

```bash
strings -el target | grep -E "注册|试用|激活|授权|到期"
```

拿到字符串 → 找 xref → 往上一层就是判断。

### 2.2 API 交叉引用（最稳）

```
GetVolumeInformationA / GetComputerNameA   → 机器码
RegOpenKeyEx / RegQueryValueEx             → 授权状态存储
CreateFileA("*.lic")                       → 许可证文件
GetLocalTime / time / GetSystemTimeAsFileTime → 试用期
MessageBoxA / DialogBoxParamA              → 错误提示（判断在上游）
WinVerifyTrust                             → 签名校验
InternetConnect / HttpSendRequest / WinHttp → 在线激活
CryptVerifySignature / BCryptVerifySignature → 本地验签
```

在 IDA 里对每个"能力 API"看 xref，凡是被"启动路径"调用的，就是授权链路。

### 2.3 消息框回溯（最快定位单点）

在 `MessageBoxA/W` 下断 → 触发"未授权"提示 → 断下 → `K` 看调用栈 → 上一层函数里的 `test`/`cmp` 就是判断点。

### 2.4 内存值搜索（试用期/状态位）

Cheat Engine 或 Frida 搜：
- 剩余天数（整数，常见 30/15/7）
- 布尔状态（0/1，`isActivated`）
- 到期时间戳（Unix 秒）

搜到候选后，改成目标值，看功能是否解锁 → 是，则找到状态变量 → 反查"谁写的"（内存断点）→ 找到判断函数。

### 2.5 调用图下钻

从 `WinMain`/`main`/`JNI_OnLoad` 往下，找第一个"返回后分叉"的调用（`if (ret) {...} else {...}`）。授权检查几乎总在启动早期。

## 三、打补丁六法

| 手法 | 做法 | 适用 |
|---|---|---|
| ① 条件反转 | `jz` ↔ `jnz`（74↔75、0F84↔0F85） | 单点判断 |
| ② 强制跳转 | 改 `jcc` 为 `jmp`（EB xx / E9 xx xx xx xx） | 跳过整段校验 |
| ③ NOP 掉 | `90` 填充 | 跳过调用（返回值为垃圾但不影响） |
| ④ 返回值替换 | `mov eax,1; ret` / `xor eax,eax; inc eax; ret` | 校验函数整体替换 |
| ⑤ 立即数替换 | 改常量（天数 30→3650、版本号） | 试用期/版本限制 |
| ⑥ 表项替换 | 改 vtable/函数指针数组 | 多态/插件架构 |

编码备忘：

```
jz  74 xx      jnz 75 xx
jl  7C xx      jge 7D xx
jb  72 xx      jae 73 xx
jmp short EB xx    jmp rel32 E9 xx xx xx xx
call rel32 E8 xx xx xx xx
nop 90
mov al,1  B0 01      mov eax,1  B8 01 00 00 00
xor eax,eax 31 C0    ret C3
mov eax,[esp+4] 8B 44 24 04
```

### 3.1 ARM64（Android）对照

```
条件跳转：
  CBZ  Xn, label   B4/B5...      CBNZ Xn, label
  TBZ  Xn,#bit,label             TBNZ
  B.EQ / B.NE / B.LT / B.GE  (0x54xxxxxx，条件码在低 4 位)
强制跳转：
  B   label        0x14000000 | imm26
  RET              0xC0035FD6
返回值：
  MOV W0,#1        0x52800020
  MOV W0,#0        0x52800000
  RET              0xD65F03C0
NOP：
  NOP              0xD503201F
```

ARM64 补丁要点：
- **PC 相对寻址**：`ADRP`+`ADD` 取全局地址，改代码长度会破坏对齐 → 用等长替换（4 字节对齐）。
- **改完必须重算**：ELF 的 build-id 不校验，但 APK 的 dex 校验和必须重算（见 08）。
- 常见"函数直接返回 true"：`MOV W0,#1; RET` 共 8 字节。

### 3.2 打补丁的正确流程

```bash
cp target target.bak                       # 1. 备份
python3 scripts/rev/patch.py target --at 0x1234 --bytes "EB 1A" --expect "74 1A"
#    --expect 是原字节校验，防止改错位置
sha256sum target target.bak                 # 2. 记录
```

```python
# scripts/rev/patch.py 核心逻辑
data = bytearray(open(p,'rb').read())
off = rva_to_foa(addr) if pe else addr
assert data[off:off+len(expect)] == expect, "原字节不匹配，位置错了"
data[off:off+len(new)] = new
open(p,'wb').write(data)
```

**三条纪律**：
1. 改之前记原字节（写进 patch 记录文件）。
2. 一次只改一处，改完立刻验证，别一次改十处。
3. 交付时给 `patch.json`：`{offset, old, new, reason}`，别人能复现。

## 四、keygen 推导

### 4.1 从算法到约束

典型序列号算法：

```c
// 名字 → 序列号
for (i = 0; i < len(name); i++) sum += name[i] * (i + 1);
serial = sum ^ 0x5A5A5A5A;
sprintf(buf, "%08X-%08X", serial, crc32(name));
```

只要找到这段循环，就能直接翻译成 keygen：

```python
import zlib
def keygen(name: str) -> str:
    s = sum(ord(c) * (i + 1) for i, c in enumerate(name))
    return f"{s ^ 0x5A5A5A5A:08X}-{zlib.crc32(name.encode()) & 0xFFFFFFFF:08X}"
```

### 4.2 逆向型（给了目标值，反求输入）

用 z3：

```python
from z3 import *
name = [BitVec(f"c{i}", 8) for i in range(8)]
s = Solver()
for c in name:
    s.add(Or(And(c >= ord('a'), c <= ord('z')), And(c >= ord('0'), c <= ord('9'))))
h = BitVecVal(0, 32)
for i, c in enumerate(name):
    h = h * 31 + ZeroExt(24, c)          # 按反汇编的实际运算写
s.add(h == 0x12345678)                    # 目标是校验通过的值
if s.check() == sat:
    print(bytes([s.model()[c].as_long() for c in name]))
```

### 4.3 CRC 逆推

CRC 对 GF(2) 是线性的，可以解方程：

```python
# 已知 crc32(name + suffix) == target，求 suffix
# 方法：先求出 4 字节 crc 的线性映射，再解
import z3
def crc32_target(name: bytes, target: int):
    sfx = [z3.BitVec(f"b{i}", 8) for i in range(4)]
    # 用位运算模拟 crc32（简版，实际按多项式 0xEDB88320 展开）
    ...
```

更省事的做法：**暴力 4 字节**（2^32 太大），或者利用"补末字节"性质：CRC32 末尾追加的 4 字节可以是让 CRC 归零的解，用查表反推。

### 4.4 RSA / ECDSA 授权

| 情况 | 打法 |
|---|---|
| 验签公钥硬编码在程序里 | 换成自己的公钥，用自己的私钥签 license |
| 公钥从服务器取 | 中间人替换公钥响应 |
| 用系统 API 验签（`CryptVerifySignature`） | patch 返回 0 |
| 只用哈希比较 | 直接算目标哈希，找碰撞或用长度扩展（若算法弱） |
| 对称加密 license | 找密钥（常在代码里，或派生自机器码），自己加密 |

换公钥的操作：找到公钥结构体（RSA 的 `{bits, e, n}`），把 `n` 换成自己生成的，`e` 保持。然后用对应私钥签。

### 4.5 keygen 验证清单

- 3 组以上不同名字都能过。
- 边界：空串、1 字符、超长（256）、中文、emoji、含 `-`（可能破坏格式）。
- 大小写敏感测试。
- 大小端 / 有无前导零。
- 生成的码在**干净环境**（无调试器、断网）验证，别只在调试器里过。

## 五、在线激活 / 服务端授权

### 5.1 三条路

| 路 | 做法 | 优缺点 |
|---|---|---|
| 拦截改响应 | mitmproxy 脚本，把 `{"valid":false}` 改成 `true` | 快，但依赖本地信任响应 |
| 伪造本地缓存 | 找到缓存文件/token 结构，手工构造 | 稳，不依赖网络 |
| 自建假服务器 | 改 hosts + 自签证书，返回预期结构 | 最稳，但要过 SSL pinning |

### 5.2 mitmproxy 改响应

```python
# modify.py
from mitmproxy import http
def response(flow: http.HTTPFlow):
    if "activate" in flow.request.pretty_url:
        flow.response.set_text('{"ok":true,"license":{"type":"pro","expire":"2099-12-31"}}')
```

```bash
mitmdump -s modify.py -p 8080
```

### 5.3 硬件指纹绑定

- 定位取机器码的函数（`GetVolumeInformation` / `wmic csproduct get uuid` / Android `Settings.Secure.ANDROID_ID`）。
- 改它返回的值，让你本机的码等于"已授权机器"的码。
- 或者直接改"比较"那一步。

## 六、DRM（内容加密）

现实路线：**不做全链解密**，改"取用点"。
- 视频：hook 播放器的解密后 buffer（`ID3D11Texture2D` 拷贝 / `MediaCodec` 输出 buffer）→ 拿明文帧。
- 音频：hook 解码输出。
- 文档：hook 渲染函数之前的明文 buffer。

理由：DRM 的密钥在 TEE/硬件里，软件层拿不到；但**解密后的明文一定要进内存**，那是唯一必争之地。

## 七、多点校验排查表（避免"改一个还剩三个"）

| 检查点 | 怎么找 |
|---|---|
| 启动时 | 主窗口出现前 |
| 打开功能时 | 菜单点击后 |
| 定时器（每 N 秒） | `SetTimer` / 后台线程 |
| 保存/导出时 | 写文件前 |
| 网络请求前 | 发请求前组包 |
| 关闭时 | 退出前的清理 |
| 版本更新检查 | 启动时联网 |

做法：全改完后，逐个触发上述动作，每次都在调试器里看是否还有"未授权"分支被走到。
---

> 作者：@assbl777　|　频道：@aits666
