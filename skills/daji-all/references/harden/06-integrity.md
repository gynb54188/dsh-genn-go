# 06 完整性校验链

## 1 四道校验

```
① APK 签名  →  防重打包
② dex 校验和 →  防 dex 替换
③ 载荷哈希  →  防 payload 篡改
④ 内存页 CRC →  防运行时篡改
```

任一环失败即触发处置分支。

---

## 2 ① APK 签名校验

### 2.1 取期望签名

```sh
apksigner verify --print-certs app.apk | grep -E "SHA-256|Signer"
```

输出示例：

```
Signer #1 certificate SHA-256 digest: a1b2c3d4...
```

判据：拿到 64 位十六进制。

### 2.2 运行时校验

```java
public static boolean verifySignature(Context ctx, String expect) {
    try {
        PackageInfo pi = ctx.getPackageManager().getPackageInfo(
            ctx.getPackageName(),
            PackageManager.GET_SIGNING_CERTIFICATES);   // API 28+
        for (Signature s : pi.signingInfo.getApkContentsSigners()) {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            String h = toHex(md.digest(s.toByteArray()));
            if (h.equalsIgnoreCase(expect)) return true;
        }
    } catch (Exception ignored) {}
    return false;
}
```

**低版本兼容**：

```java
if (Build.VERSION.SDK_INT >= 28) {
    // 用 GET_SIGNING_CERTIFICATES
} else {
    pi = pm.getPackageInfo(pkg, PackageManager.GET_SIGNATURES);
    // 用 pi.signatures
}
```

### 2.3 v1/v2/v3 一致性

```java
// 检查多套签名是否来自同一证书
Signature[] v1 = pi.signatures;                       // v1
Signature[] v2 = pi.signingInfo.getApkContentsSigners(); // v2/v3
if (!Arrays.equals(v1[0].toByteArray(), v2[0].toByteArray()))
    return false;   // 不一致 = 被重打包后追加签名
```

判据：正常包两者相同；重打包后追加签名的，v1 会变而 v2 不变（或反之）。

---

## 3 ② dex 校验和

### 3.1 dex 头部结构

```
偏移  长度  字段
0     8     magic（"dex\n035\0"）
8     4     checksum（Adler-32）
12    20    signature（SHA-1）
32    4     file_size
36    4     header_size
```

### 3.2 计算

```python
import zlib, hashlib, struct

def fix_dex_checksum(data):
    """重新计算 checksum 与 signature（改过 dex 后必须重算）"""
    b = bytearray(data)
    # checksum 覆盖 offset 12 到末尾
    csum = zlib.adler32(bytes(b[12:])) & 0xffffffff
    struct.pack_into("<I", b, 8, csum)
    # signature 覆盖 offset 32 到末尾
    sig = hashlib.sha1(bytes(b[32:])).digest()
    b[12:32] = sig
    return bytes(b)
```

判据：改完 dex 后 `dexdump` 不报 checksum 错误。

### 3.3 运行时校验

```java
public static boolean verifyDex(byte[] dex, long expectSum) {
    if (dex.length < 40) return false;
    // checksum 在 offset 8，Adler-32 覆盖 12 到末尾
    java.util.zip.Adler32 a = new java.util.zip.Adler32();
    a.update(dex, 12, dex.length - 12);
    return a.getValue() == expectSum;
}
```

判据：篡改一个字节后返回 false。

---

## 4 ③ 载荷哈希

### 4.1 生成时记录

```sh
sha256sum assets/payload.bin
```

### 4.2 运行时校验

```java
byte[] payload = readAsset(ctx, "payload.bin");
String h = sha256(payload);
if (!h.equals(EXPECT_HASH)) {
    // 载荷被替换
    return;
}
```

### 4.3 分段校验（大载荷）

```java
// 只校验前 4KB + 后 4KB + 中间抽样，降低启动耗时
boolean ok = verifyChunk(payload, 0, EXPECT_HEAD)
          && verifyChunk(payload, payload.length - 4096, EXPECT_TAIL)
          && verifyChunk(payload, payload.length / 2, EXPECT_MID);
```

判据：改动任意受检区段即失败。

---

## 5 ④ 内存页 CRC

### 5.1 Native 实现

```c
static uint32_t crc32_table[256];
static void crc32_init(void) {
    for (uint32_t i = 0; i < 256; i++) {
        uint32_t c = i;
        for (int j = 0; j < 8; j++)
            c = (c & 1) ? (0xEDB88320 ^ (c >> 1)) : (c >> 1);
        crc32_table[i] = c;
    }
}

static uint32_t crc32(const uint8_t *p, size_t n) {
    uint32_t c = 0xFFFFFFFF;
    while (n--) c = crc32_table[(c ^ *p++) & 0xFF] ^ (c >> 8);
    return c ^ 0xFFFFFFFF;
}

__attribute__((constructor))
static void check(void) {
    Dl_info info;
    dladdr((void*)check, &info);
    uint8_t *base = (uint8_t*)info.dli_fbase;

    if (crc32(base + TEXT_OFF, TEXT_LEN) != TEXT_CRC)
        on_tamper();   // 不直接 abort
}
```

### 5.2 定时复查

```java
// 每 N 秒查一次，防运行时 hook
Handler h = new Handler();
Runnable r = new Runnable() {
    public void run() {
        if (!verifyAll()) onTamper();
        h.postDelayed(this, 30000);
    }
};
h.postDelayed(r, 30000);
```

判据：运行时 patch 关键方法后 30 秒内触发。

---

## 6 处置分支（不要直接崩）

| 档位 | 做法 | 适用 |
|---|---|---|
| 立即退出 | `System.exit(0)` | 简单，易被定位 |
| 静默降级 | 功能打折但不报错 | 难发现，推荐 |
| 延迟触发 | 3-5 分钟后走错误路径 | 更难定位 |
| 假数据 | 返回伪造结果 | 适合数据类应用 |

推荐：**签名失败 → 静默降级；运行时 CRC 失败 → 延迟触发**。

---

## 7 失败分支

| 现象 | 成因 | 处置 |
|---|---|---|
| 签名校验总失败 | 期望值取了 v1 但运行取 v2 | 统一用 `GET_SIGNING_CERTIFICATES` |
| 低版本崩溃 | API 28 方法不存在 | 按 SDK_INT 分支 |
| dex checksum 报错 | 改了 dex 未重算 | 用 `fix_dex_checksum` |
| CRC 校验误报 | 段被重定位改写 | 只校验 `.text`，不校验 `.data` |
| 启动变慢 | 每次启动全校验 | 分段 + 抽样 |
| 被一次性 patch 掉 | 单点校验 | 分散到多处 + 定时复查 |
