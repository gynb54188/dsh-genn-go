# 02 脚本加密格式与实现

## 1 文件格式（SEAL v1）

```
偏移  长度   内容
0     4      "SEAL" 魔数
4     1      版本号 = 1
5     1      算法 ID（1=XChaCha20-Poly1305, 2=AES-GCM）
6     1      盐长度（固定 16）
7     16     盐（scrypt 用）
23    24     nonce（XChaCha20 用）
47    N      密文
47+N  16     Poly1305 tag
```

判据：`head -c4 x.seal` 输出 `SEAL`；`xxd -l 8 x.seal` 第 5 字节为 `01`。

---

## 2 密钥派生链

```
password (UTF-8)
   ↓ scrypt(n=2^14, r=8, p=1, dklen=32, salt=16B随机)
32B master key
   ↓ XChaCha20(key, nonce=24B随机)
密文
```

**safely 盐必须每次随机**：

```python
salt = os.urandom(16)     # 正确
salt = b"fixed_salt_16b"  # 错误：同密码不同文件密钥相同，可被批量破解
```

判据：两个不同文件加密同一密码，前 47 字节中的盐段必须不同。

---

## 3 加密实现要点

### 3.1 XChaCha20 的 HChaCha20 派生

```python
# 24 字节 nonce 分两段用
# 前 16 字节 → HChaCha20 派生 subkey
# 后 8 字节 + 4 字节零 → 12 字节 ChaCha20 nonce
subkey = hchacha20(key, nonce[:16])
n12    = b"\x00" * 4 + nonce[16:24]
```

判据：同一 key + 同一 nonce 两次加密结果必须完全相同（确定性）；
不同 nonce 结果必须不同。

### 3.2 Poly1305 认证

```python
# 一次性密钥从计数器 0 的密钥流前 32 字节取
otk = chacha20(key, nonce, b"\x00" * 64)[:32]
tag = poly1305(otk, aad_padded + ct_padded + len(aad)_le64 + len(ct)_le64)
```

**常见错误**：MAC 数据里的长度字段必须是小端 64 位，且 AAD 与密文各自补零到 16 字节边界。
漏了任何一项，与标准实现就不互通。

判据：与 libsodium 对测——同 key/nonce/明文，密文与 tag 完全一致。

---

## 4 三种使用方式

### 4.1 直接解密到 stdout

```sh
python3 scriptseal.py open x.seal --pass 'xxx' > plain.py
python3 plain.py
```

缺点：明文落盘。适合调试。

### 4.2 解密到临时文件并执行

```sh
python3 scriptseal.py run x.seal --pass 'xxx'
```

实现要点：

```python
fd, pth = tempfile.mkstemp()
os.write(fd, data)
os.close(fd)
os.chmod(pth, 0o700)
try:
    subprocess.call([interpreter, pth])
finally:
    os.unlink(pth)     # 必须删，即使异常
```

判据：执行后 `ls /tmp` 无残留；`/proc/<pid>/cmdline` 看不到明文文件名。

### 4.3 自解密 stub（推荐分发用）

```sh
python3 scriptseal.py stub x.seal -o run.py --pass 'xxx'
./run.py 'xxx'
```

产物两个文件：`run.py`（stub，明文可读但只是解密逻辑）+ `run.py.seal`（密文）。
stub 内嵌完整解密逻辑，不需要原脚本。

判据：`strings run.py | grep -c "def secret"` = 0（不含原文逻辑）。

---

## 5 shell 脚本加密

```sh
python3 scriptseal.py seal x.sh -o x.sh.seal --pass 'xxx' --kind sh
python3 scriptseal.py run x.sh.seal --pass 'xxx'
```

注意：`run` 时解释器按后缀选：

```python
interp = "/system/bin/sh" if ".sh" in src else sys.executable
```

判据：执行结果与直接 `sh x.sh` 完全一致。

---

## 6 强度加固（在加密之上）

| 手段 | 做法 | 效果 |
|---|---|---|
| 密码不落盘 | 从环境变量 / stdin / 交互输入读 | 防 `ps` 泄漏 |
| 双因子 | 再加设备绑定：key = scrypt(pw, salt) XOR device_hash | 换机即失效 |
| 分层 | 外层密文再 base64 编码嵌入 | 防明文扫描 |
| 自毁 | 解密失败 3 次删除文件 | 防暴力 |
| 时效 | 密文里带过期时间戳 | 到期不可解 |

设备绑定实现：

```python
import subprocess, hashlib
did = subprocess.check_output(["settings","get","secure","android_id"]).strip()
key = hashlib.scrypt(pw.encode(), salt=salt, n=2**14, r=8, p=1, dklen=32)
key = bytes(a ^ b for a, b in zip(key, hashlib.sha256(did).digest()))
```

判据：换设备后解密失败，但不报「密码错」（应报「设备不匹配」）。

---

## 7 性能实测（本机纯 Python 实现）

| 文件大小 | 加密耗时 | 解密耗时 |
|---|---|---|
| 1 KB | ~130ms | ~130ms |
| 100 KB | ~150ms | ~150ms |
| 1 MB | ~220ms | ~220ms |

主体耗时在 scrypt（~120ms），加密本身很快。
判据：1KB 文件总体 < 300ms。

---

## 8 失败分支

| 现象 | 成因 | 处置 |
|---|---|---|
| `不是 SEAL 文件` | 魔数不对 / 文件损坏 | 检查 `head -c4` |
| 解密乱码 | 密码对但算法 ID 不匹配 | 检查第 6 字节 algo |
| 认证失败 | 密码错、密文改动、nonce 复用 | 先试原密码；确认 nonce 随机 |
| 执行权限拒绝 | 临时文件未 chmod | `os.chmod(pth, 0o700)` |
| 临时文件残留 | 异常路径未清理 | `finally` 里必删 |
| 大文件内存溢出 | 一次性读入 | 分块加密，每块独立 nonce |
| Windows 上换行错乱 | 文本模式读写 | 全程 `"rb"`/`"wb"` |
