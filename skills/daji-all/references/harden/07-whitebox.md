# 07 白盒密码与密钥隐藏

## 1 威胁模型

| 攻击者能力 | 白盒能否防住 |
|---|---|
| 拿到程序文件，静态分析 | 对：能（密钥融入算法表） |
| 内存 dump | 注意：部分（需配合反 dump） |
| 动态调试跟踪 | 注意：部分（需配合反调试） |
| 完全控制设备 | 错 不能（最终总能还原） |

**结论**：白盒提高攻击成本，不是绝对安全。

---

## 2 密钥隐藏五法

### 2.1 分片存储

```python
# 密钥拆成 N 片，分散存不同位置
key = os.urandom(32)
shards = [key[i::4] for i in range(4)]   # 4 片

# 存法：一片硬编码、一片在 assets、一片由设备派生、一片运行时计算
```

```java
byte[] s1 = "a1b2c3d4".getBytes();          // 硬编码
byte[] s2 = readAsset(ctx, "k2.bin");       // assets
byte[] s3 = deriveFromDevice(ctx);          // 设备派生
byte[] s4 = xorArray(s1, s2, s3);           // 计算得

byte[] key = merge(s1, s2, s3, s4);
```

判据：`grep -r "完整密钥" src/` 无结果；缺任一片都无法还原。

### 2.2 设备绑定

```python
def device_key(master, ctx):
    did = get_android_id()
    return hkdf(master, salt=did, info=b"bind")
```

判据：换设备后解密失败，报「设备不匹配」而非「密码错」。

### 2.3 运行时派生

```java
// 密钥不存，每次由多个不相关值算出
byte[] k = sha256(
    Build.FINGERPRINT +          // 系统指纹
    getPackageName() +           // 包名
    readAsset(ctx, "salt") +     // 内置盐
    String.valueOf(getFirstInstallTime())  // 安装时间
);
```

判据：改包名后密钥变化，解密失败。

### 2.4 拆分算法

```c
// 把解密拆成多步，每步用不同子密钥，中间结果立即擦除
void decrypt_chain(uint8_t *buf, size_t n) {
    uint8_t k1[32], k2[32], k3[32];
    derive(k1, k2, k3);

    aes_decrypt(buf, n, k1);
    memzero(k1, 32);          // 立即擦

    xchacha20(buf, n, k2);
    memzero(k2, 32);

    xor_stream(buf, n, k3);
    memzero(k3, 32);
}
```

### 2.5 混淆读取路径

```java
// 不直接读 assets，走曲折路径
byte[] getKey(Context ctx) throws Exception {
    // 路径 1：从 strings.xml 拼
    String p1 = ctx.getString(R.string.k_a);
    // 路径 2：从 Build 里取
    String p2 = Build.MODEL.substring(0, 3);
    // 路径 3：从文件读
    String p3 = new String(readFile("/data/data/" + ctx.getPackageName() + "/cache/.k"));

    // 拼起来再哈希
    return sha256((p1 + p2 + p3).getBytes());
}
```

判据：单点 hook 任一来源无法得到完整密钥。

---

## 3 白盒 AES（查表法）

### 3.1 原理

把 AES 的 S 盒与密钥混合，生成 T 表：

```
标准 AES：state = SBox(state ^ roundKey)
白盒 AES：state = T0[b0] ^ T1[b1] ^ T2[b2] ^ T3[b3]
         其中 Ti 已含 key
```

这样运行时不需要单独的密钥变量，密钥信息分布在 T 表里。

### 3.2 生成

```python
def gen_whitebox_aes(key):
    """生成 4 张 256 项的表，合计 4KB"""
    T = [[0]*256 for _ in range(4)]
    for r in range(10):   # 10 轮
        for i in range(4):
            for b in range(256):
                # 标准 S 盒 + 轮密钥混合
                T[i][b] = sbox[b ^ key[(r*16 + i*4) % len(key)]]
    return T

def wb_encrypt(block, T):
    state = list(block)
    for r in range(10):
        state = [T[i][state[i]] ^ state[(i+1)%4] for i in range(4)]
    return bytes(state)
```

判据：`grep -a` 在二进制里找不到连续 16 字节的密钥模式。

### 3.3 局限

| 问题 | 说明 |
|---|---|
| 体积大 | 4KB-64KB 表 |
| 慢 | 比标准 AES 慢 5-10 倍 |
| 可被 DFA | 差分故障分析可破 |
| 需混淆 | 表本身也要打散 |

---

## 4 字符串加密

### 4.1 静态加密

```python
# 编译前把所有字符串加密成字节数组
strings = ["密码错误", "验证失败", "初始化完成"]
for i, s in enumerate(strings):
    enc = xor_encrypt(s.encode(), key_for(i))
    print(f"private static final byte[] S{i} = {to_java_array(enc)};")
```

### 4.2 运行时解密

```java
static String s(int idx) {
    byte[] e = S[idx];
    byte[] k = keyFor(idx);
    byte[] p = new byte[e.length];
    for (int i = 0; i < e.length; i++) p[i] = (byte)(e[i] ^ k[i % k.length]);
    return new String(p, StandardCharsets.UTF_8);
}
```

判据：`strings classes.dex | grep "密码错误"` 无结果。

### 4.3 栈上构造

```java
// 更狠：字符串不完整出现，运行时拼接
static String msg() {
    return new StringBuilder()
        .append((char)0x5bc6).append((char)0x7801)   // 密码
        .append((char)0x9519).append((char)0x8bef)   // 错误
        .toString();
}
```

---

## 5 控制流平坦化

原始：

```java
void f() {
    a();
    b();
    c();
}
```

平坦化后：

```java
void f() {
    int state = 0;
    while (state != -1) {
        switch (state) {
            case 0: a(); state = 3; break;
            case 3: b(); state = 7; break;
            case 7: c(); state = -1; break;
            default: state = -1;
        }
    }
}
```

效果：静态分析看不出调用顺序，必须动态跟踪。

工具：

| 工具 | 用途 |
|---|---|
| Obfuscator-LLVM | C/C++ 层平坦化 |
| dex2jar + 自写脚本 | Java 层 |
| Tigress | C 混淆（含 VM） |

---

## 6 VMP（虚拟机保护）

把关键逻辑编译成自定义字节码，运行时用解释器执行：

```
原始: x = a + b
VMP:  字节码 [LOAD a][LOAD b][ADD][STORE x]
      由自定义 VM 解释
```

优点：逆向需先还原 VM 指令集。
缺点：体积大、性能低、实现复杂。

适合：核心算法（如授权校验）而非全程序。

---

## 7 失败分支

| 现象 | 成因 | 处置 |
|---|---|---|
| 密钥分片后还原失败 | 分片顺序或长度错 | 用固定长度分片，不足补零 |
| 设备绑定换机即崩 | 未处理换机场景 | 加「设备变更」分支，走重新激活 |
| 白盒表太大 | 全轮展开 | 只保护前 2-3 轮，其余标准 |
| 字符串解密被 hook | 解密函数单点 | 分散到多个解密函数 |
| 平坦化后性能差 | 每步都 switch | 只对关键函数平坦化 |
| 混淆后自己维护不了 | 混淆过度 | 保留符号映射表 |
