# 01 算法选型与参数依据

## 1 加密算法对比

| 算法 | 密钥 | nonce | 吞吐 | 抗侧信道 | 平台 | 推荐度 |
|---|---|---|---|---|---|---|
| **XChaCha20-Poly1305** | 256-bit | **192-bit** | 高（无硬件加速也快） | 好（常量时间） | 全平台 | ★★★★★ |
| AES-256-GCM | 256-bit | 96-bit | 最高（有 AES-NI 时） | **差**（无硬件时易受时序攻击） | 全平台 | ★★★★ |
| AES-256-GCM（ARMv8 CE） | 256-bit | 96-bit | 极高 | 好 | ARMv8+ | ★★★★★ |
| SM4-GCM | 128-bit | 96-bit | 中 | 好 | 国内合规 | ★★★★（合规必需） |
| ChaCha20-Poly1305（IETF） | 256-bit | 96-bit | 高 | 好 | 全平台 | ★★★ |

### 为什么脚本默认用 XChaCha20

| 理由 | 说明 |
|---|---|
| nonce 够长 | 192-bit 随机 nonce，2^96 次加密才有一半碰撞概率，随机生成安全 |
| 免状态 | 不像 AES-GCM 的 96-bit nonce 必须计数器管理，否则重复即灾难 |
| 无硬件依赖 | 纯软件实现也快，AES 无硬件加速时慢且易受缓存时序攻击 |
| AEAD | 自带认证，改一个字节即解密失败 |

### 什么时候换 AES

- 目标平台确定有 AES 硬件加速（ARMv8 Crypto Extension / AES-NI）
- 需要与既有系统兼容
- 检测方法：

```sh
# ARM 平台检测
grep -o 'aes\|pmull\|sha2' /proc/cpuinfo | sort -u
# 有 aes 说明支持 AES 指令
```

判据：出现 `aes` 才考虑 AES-GCM，否则保留 XChaCha20。

---

## 2 密钥派生

| 算法 | 参数 | 内存 | 抗 GPU | 说明 |
|---|---|---|---|---|
| **Argon2id** | m=64MB, t=3, p=4 | 64MB | ★★★★★ | 首选，需 libsodium 或 argon2-cffi |
| scrypt | n=2^14, r=8, p=1 | 16MB | ★★★★ | **标准库自带**，本手册默认 |
| scrypt 强化 | n=2^17, r=8, p=1 | 128MB | ★★★★★ | 超 OpenSSL 默认内存限制，需配置 |
| PBKDF2-HMAC-SHA256 | 600000 轮 | 极小 | ★★ | 仅兼容旧系统 |

### 本机实测限制

```python
# n=2^17 会报错
ValueError: [digital envelope routines] memory limit exceeded
```

原因：`hashlib.scrypt` 走 OpenSSL，默认内存上限 32MB。
解决：

```python
# 方案 A：降参数（本手册采用）
hashlib.scrypt(pw, salt, n=2**14, r=8, p=1, dklen=32)   # 16MB

# 方案 B：改 OpenSSL 限制（需重新编译，不现实）
# 方案 C：装 argon2-cffi
python3 -m pip install argon2-cffi
```

判据：`scrypt(n=2**14)` 不报错，耗时 50-200ms（移动端可接受）。

---

## 3 完整性算法

| 算法 | 速度（1GB） | 输出 | 推荐度 |
|---|---|---|---|
| **BLAKE3** | ~0.3s | 32B | ★★★★★（需第三方库） |
| SHA-256 | ~2s | 32B | ★★★★（标准库） |
| SHA-1 | ~2s | 20B | ★（已破，不用） |
| SM3 | ~3s | 32B | ★★★★（国密场景） |

```python
import hashlib
h = hashlib.sha256(data).hexdigest()          # 通用
h = hashlib.new("sm3", data).hexdigest()      # 国密（Python 3.11+ 内置）
```

判据：`'sm3' in hashlib.algorithms_available` 为 True 时可用 SM3（本机已确认 True）。

---

## 4 签名算法

| 算法 | 公钥 | 签名 | 速度 | 说明 |
|---|---|---|---|---|
| **Ed25519** | 32B | 64B | 极快 | 首选，无参数选择风险 |
| ECDSA P-256 | 64B | 64B | 快 | 兼容性好，但需随机数安全 |
| SM2 | 64B | 64B | 中 | 国密必需 |
| RSA-2048 | 256B | 256B | 慢 | 仅兼容需要 |

Ed25519 实现（需 pynacl 或 cryptography）：

```sh
python3 -m pip install pynacl
```

```python
from nacl.signing import SigningKey, VerifyKey
sk = SigningKey.generate()
vk = sk.verify_key
sig = sk.sign(data).signature
vk.verify(data, sig)   # 失败抛异常
```

判据：`vk.verify` 对篡改数据抛 `BadSignatureError`。

---

## 5 组合方案（直接采用）

### 脚本加密

```
密码 --scrypt(n=2^14,r=8,p=1)--> 32B key
明文 --XChaCha20-Poly1305(nonce=24B 随机)--> 密文+tag
密文 --Ed25519 签名--> 完整性
```

文件布局：

```
[SEAL][ver][algo][saltlen][salt][nonce24][ciphertext+tag16][sig64]
```

### APK 加密

| 层 | 算法 | 密钥来源 |
|---|---|---|
| dex 载荷 | SM4-GCM（国内）/ XChaCha20 | KDF(主密钥, device_id) |
| 资源文件 | XChaCha20 | 同上 |
| so 段 | XChaCha20 | 独立密钥，编译期注入 |
| 签名链 | Ed25519 | 编译期固定 |

---

## 6 性能实测（本机 Android 14 / arm64）

| 操作 | 大小 | 耗时 |
|---|---|---|
| scrypt n=2^14 | — | ~120ms |
| XChaCha20-Poly1305 加密 | 1MB | ~85ms |
| XChaCha20-Poly1305 加密 | 10MB | ~800ms |
| SHA-256 | 10MB | ~30ms |

判据：纯 Python 实现约 12MB/s；需更高吞吐时改用 C 版本（libsodium）。

---

## 7 失败分支

| 现象 | 成因 | 处置 |
|---|---|---|
| `memory limit exceeded` | scrypt n 太大 | 降到 2^14 或改 argon2-cffi |
| 解密报「认证失败」 | 密码错 / 密文被改 / nonce 复用 | 先确认密码；再查 nonce 是否每次随机 |
| AES 比 ChaCha20 慢 | 无硬件加速 | 换回 XChaCha20 |
| SM3 找不到 | Python < 3.11 | 装 gmssl 或降级方案 |
| 签名验证总失败 | 数据被二次格式化（换行、编码） | 签名前固定字节序列，不做文本处理 |
