# 03 APK 加壳完整实现

## 1 架构

```
┌─────────────────────────────────┐
│ AndroidManifest.xml             │
│   android:name = shell.StubApp  │  ← 改成壳的 Application
├─────────────────────────────────┤
│ classes.dex（壳）                │
│   StubApp.attachBaseContext()   │
│     ├ 读 assets/payload.bin      │
│     ├ 派生密钥 → 解密            │
│     ├ InMemoryDexClassLoader     │
│     └ 反射调原 Application       │
├─────────────────────────────────┤
│ assets/payload.bin（加密的原dex）│
└─────────────────────────────────┘
```

运行时序：

```
Zygote fork
  ↓
Application 构造函数 → StubApp
  ↓
attachBaseContext()  ← 壳在这一步解密并加载原 dex
  ↓
onCreate()           ← 原 Application 已可用
```

---

## 2 执行流程

### 2.1 解包

```sh
apktool d app.apk -o work -f
ls work/smali*/  # 确认 dex 数量
```

判据：`ls work/classes*.dex` 或 `ls work/smali*/` 能看到多个分包。

### 2.2 提取并加密 dex

```sh
python3 scripts/harden/apkseal.py encrypt work -o work/assets/payload.bin --pass 'xxx' --algo sm4
```

实现：

```python
# 1 找到所有 dex（apktool 解包后是 smali 目录；用 --no-src 才有原始 dex）
# 推荐路径：用 --no-src 拿原始 dex
os.system("apktool d app.apk -o work_raw -f --no-src")
dexs = sorted(glob.glob("work_raw/classes*.dex"))

# 2 拼接成单文件（带长度索引）
blob = b""
index = []
for d in dexs:
    data = open(d, "rb").read()
    index.append((os.path.basename(d), len(data)))
    blob += data

# 3 头部记录索引
header = json.dumps(index).encode()
payload = struct.pack("<I", len(header)) + header + blob

# 4 加密
enc = sm4_gcm_encrypt(key, payload)
open("work/assets/payload.bin","wb").write(enc)
```

判据：`ls -l work/assets/payload.bin` 大小 ≈ 原 dex 总和 + 少量头部。

### 2.3 注入壳

```sh
python3 scripts/harden/apkseal.py inject work --app-class com.example.MyApp
```

做三件事：

1. 把 `assets/templates/shell/smali/` 拷进 `work/smali/`
2. 改 `AndroidManifest.xml` 的 `android:name` 为 `shell.StubApp`
3. 把原 Application 类名写进 `assets/config.bin`

判据：`grep -A1 application work/AndroidManifest.xml` 里 `android:name="shell.StubApp"`。

### 2.4 重打包

```sh
apktool b work -o out.apk
apksigner sign --ks release.jks --ks-pass pass:xxx --out final.apk out.apk
apksigner verify --print-certs final.apk
```

判据：`unzip -l final.apk | grep -c "classes.*dex"` = 1（只剩壳的 dex）。

---

## 3 壳的核心代码

```java
// shell/StubApp.java
package shell;

import android.app.Application;
import android.content.Context;
import android.util.Log;
import dalvik.system.InMemoryDexClassLoader;
import java.io.*;
import java.lang.reflect.Method;
import java.nio.ByteBuffer;
import java.security.MessageDigest;

public class StubApp extends Application {
    private Application real;

    @Override
    protected void attachBaseContext(Context base) {
        super.attachBaseContext(base);
        try {
            // 1 读载荷
            byte[] payload = readAsset(base, "payload.bin");

            // 2 派生密钥
            byte[] key = deriveKey(base);

            // 3 解密
            byte[] plain = decrypt(payload, key);

            // 4 解析索引
            int hlen = ByteBuffer.wrap(plain, 0, 4).getInt();
            String index = new String(plain, 4, hlen, "UTF-8");
            int off = 4 + hlen;

            // 5 逐个 dex 加载
            ClassLoader parent = base.getClassLoader();
            org.json.JSONArray arr = new org.json.JSONArray(index);
            for (int i = 0; i < arr.length(); i++) {
                int len = arr.getJSONArray(i).getInt(1);
                ByteBuffer buf = ByteBuffer.wrap(plain, off, len);
                InMemoryDexClassLoader cl =
                    new InMemoryDexClassLoader(buf, parent);
                parent = cl;
                off += len;
            }

            // 6 反射创建原 Application
            String cls = readConfig(base);
            Class<?> c = parent.loadClass(cls);
            real = (Application) c.newInstance();
            Method m = Application.class.getDeclaredMethod(
                "attachBaseContext", Context.class);
            m.setAccessible(true);
            m.invoke(real, base);

            // 7 替换本实例
            java.lang.reflect.Field f = Application.class.getDeclaredField("mLoadedApk");
            f.setAccessible(true);
            // 简化写法：直接把 real 挂到 mBase 之后由 onCreate 转发
        } catch (Throwable t) {
            Log.e("StubApp", "init fail", t);
            throw new RuntimeException(t);
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        if (real != null) real.onCreate();
    }

    private static byte[] readAsset(Context ctx, String name) throws Exception {
        InputStream is = ctx.getAssets().open(name);
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        byte[] b = new byte[8192];
        int n;
        while ((n = is.read(b)) > 0) bo.write(b, 0, n);
        is.close();
        return bo.toByteArray();
    }

    private static byte[] deriveKey(Context ctx) throws Exception {
        // 设备绑定：android_id + 内置盐
        String aid = android.provider.Settings.Secure.getString(
            ctx.getContentResolver(), "android_id");
        String salt = "{{内置盐}}";
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        return md.digest((aid + salt).getBytes("UTF-8"));
    }

    private static byte[] decrypt(byte[] data, byte[] key) throws Exception {
        // SM4-GCM 或 XChaCha20，与加密侧对应
        return Cipher.decrypt(data, key);
    }
}
```

**关键点**：

| 点 | 说明 |
|---|---|
| `InMemoryDexClassLoader` | API 26+ 才有的类，低版本需写 dex 到私有目录再 `DexClassLoader` |
| 多 dex 顺序 | 每个新 loader 以上一个为 parent，形成链 |
| `attachBaseContext` 时机 | 早于 `onCreate`，是最早可执行自解密逻辑的点 |
| Application 替换 | 必须同时转发 `attachBaseContext` 和 `onCreate` |

---

## 4 低版本兼容（API < 26）

```java
// 写临时 dex 再加载
File dir = ctx.getCodeCacheDir();
for (int i = 0; i < arr.length(); i++) {
    int len = arr.getJSONArray(i).getInt(1);
    File f = new File(dir, "p" + i + ".dex");
    FileOutputStream fo = new FileOutputStream(f);
    fo.write(plain, off, len);
    fo.close();
    off += len;
    parent = new DexClassLoader(f.getAbsolutePath(),
                                ctx.getCodeCacheDir().getAbsolutePath(),
                                null, parent);
}
```

缺点：dex 落地可被 dump。补救：用完立刻删除 + 内存段清零。

---

## 5 反 dump

| 手段 | 实现 |
|---|---|
| 加载后删文件 | `f.delete()` 立即执行 |
| 内存清零 | `Arrays.fill(plain, (byte)0)` |
| 反 `/proc/pid/maps` 扫描 | 检测打开 maps 的行为 |
| 段名伪装 | 自定义 loader 映射匿名段 |
| 反 frida | 见 05 卷 |

```java
// 加载完成立即清空
Arrays.fill(plain, (byte) 0);
System.gc();
```

判据：`frida` 挂上后用 `Memory.scan` 找不到 `dex\n035` 特征。

---

## 6 重打包防护

### 6.1 签名校验

```java
public static boolean checkSignature(Context ctx, String expectSha256) {
    try {
        PackageInfo pi = ctx.getPackageManager().getPackageInfo(
            ctx.getPackageName(), PackageManager.GET_SIGNATURES);
        for (Signature s : pi.signatures) {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            md.update(s.toByteArray());
            String h = hex(md.digest());
            if (h.equals(expectSha256)) return true;
        }
    } catch (Exception ignored) {}
    return false;
}
```

### 6.2 取期望值

```sh
apksigner verify --print-certs app.apk | grep SHA-256
```

判据：硬编码的期望值与 `apksigner` 输出一致。

### 6.3 校验时机

| 位置 | 作用 |
|---|---|
| `attachBaseContext` | 最早，防调试器抢跑 |
| 关键方法入口 | 分散校验点，防一次性 patch |
| 定时器 | 每 N 秒复查，防运行时替换 |

---

## 7 失败分支

| 现象 | 成因 | 处置 |
|---|---|---|
| `ClassNotFoundException: shell.StubApp` | smali 没拷进正确目录 | 确认在 `work/smali/`（不是 `smali_classes2`） |
| `InMemoryDexClassLoader` NoClassDefFound | API < 26 | 走 §4 兼容路径 |
| 启动即崩，无日志 | `attachBaseContext` 抛异常 | 加 `Log.e` 并在 logcat 过滤 `StubApp` |
| 解密后 dex 校验失败 | dex 被 apktool 重编码 | 用 `--no-src` 拿原始 dex，不碰 smali |
| 原 Application 未生效 | 反射没调用 `onCreate` | 确认 `onCreate` 里转发 |
| 重打包后安装失败 | 签名 v1/v2 不一致 | 只用 `apksigner`，不用 `jarsigner` |
| 多 dex 顺序错 | index 记录顺序与加载顺序不符 | 按 classes.dex → classes2.dex 顺序排 |
