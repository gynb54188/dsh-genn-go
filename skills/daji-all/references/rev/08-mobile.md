# 08 · Android / APK / so / Unity 逆向

## 一、APK 全流程

```bash
# 1. 结构
unzip -l app.apk | head -50

# 2. 反编译（读逻辑用 jadx，改资源用 apktool）
jadx -d out_java --show-bad-code --no-res app.apk
apktool d -f -s app.apk -o out_smali        # -s 不反编译 dex，改 smali 用这个
apktool d -f app.apk -o out_full            # 反编译 dex + 资源

# 3. 改完后重打包
apktool b out_smali -o patched.apk

# 4. 对齐 + 签名
zipalign -p -f 4 patched.apk aligned.apk
apksigner sign --ks my.jks --ks-pass pass:123456 --key-pass pass:123456 \
    --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true \
    --out signed.apk aligned.apk
apksigner verify -v signed.apk
```

**覆盖安装前必须卸载旧版**（签名不同），提醒用户先备份数据。

## 二、smali 修改速查

| 需求 | smali 写法 |
|---|---|
| 方法直接返回 true | `.locals 1` + `const/4 v0, 0x1` + `return v0` |
| 返回 false | `const/4 v0, 0x0` |
| 返回 0 | `const/4 v0, 0x0`（int） |
| 返回空字符串 | `const-string v0, ""` |
| 跳过整段校验 | 在判断处改成 `goto :cond_0` |
| 条件反转 | `if-eqz` ↔ `if-nez`；`if-eq` ↔ `if-ne` |
| 去掉方法体 | `.locals 1` + `return-void`（void 方法） |
| 改常量 | `const v0, 0x1E` → `const v0, 0x7FFFFFFF` |
| 改字符串 | `const-string v0, "xxx"` |
| 调用置空 | `invoke-virtual {p0}, Lx/Y;->z()V` → 删掉或改目标 |

常见判断结构：

```smali
invoke-virtual {p0}, Lcom/x/License;->isPro()Z
move-result v0
if-eqz v0, :cond_fail      # 关键跳转
```

改法：`if-eqz` → `if-nez`（反转），或整行删掉（永不跳）。

**字段级**：`iget-boolean v0, p0, Lcom/x/User;->vip:Z` → 改成 `const/4 v0, 0x1`。

## 三、脱壳 / 加固

见 `05-unpack.md` 第六节。补充：

```bash
# frida-dexdump：一次性抠出所有已加载 dex
pip install frida-dexdump
frida-dexdump -U -f com.target -d 3000 -o dumps/
# 产物是一个个 dex，用 jadx 批量转
for d in dumps/*.dex; do jadx -d "out/$(basename $d .dex)" --no-res "$d"; done
```

注意：抠出来的 dex 里的方法名可能被"抽取壳"抹空（方法体是 `throw new RuntimeException("Stub!")`）。这种情况要么在运行时 hook，要么用 `frida` 在 `ClassLoader.loadClass` 后用 `dumpDex` 拿完整版。

## 四、native so 逆向

### 4.1 定位 JNI 映射（不用猜 sub_ 名字）

```javascript
// hook RegisterNatives，直接打印 Java 方法 ↔ native 函数
Interceptor.attach(Module.getExportByName(null, "RegisterNatives"), {
  onEnter(args) {
    const cls = Java.vm.getEnv().getClassName(args[0]);
    const n = args[2].toInt32();
    const arr = args[1];
    for (let i = 0; i < n; i++) {
      const namePtr = arr.add(i * Process.pointerSize * 3).readPointer();
      const fnPtr = arr.add(i * Process.pointerSize * 3 + Process.pointerSize * 2).readPointer();
      console.log(cls, namePtr.readCString(), fnPtr, fnPtr.sub(Module.findBaseAddress("libx.so")));
    }
  }
});
```

这样你就有了"Java 方法 → so 内偏移"的完整表，比静态里找 `JNI_OnLoad` 快得多。

### 4.2 常见校验函数特征（ARM64）

```asm
; 字符串比较
BL strcmp / strncmp
CBZ  W0, loc_ok

; 哈希比较（SHA256 结果 32 字节）
BL  EVP_DigestFinal / SHA256_Final
... 32 次 LDRB 比较循环

; Base64 解码
BL  android_base64_decode（JNI 里调 Java，会有 GetMethodID("decode")）

; 时间比较
BL  time
CMP X0, #0x5F5E100
```

### 4.3 改 so 的正确姿势

- 用 `IDA` 找到偏移 → `r2 -w` 或脚本改 → 保持 4 字节对齐。
- 改完**不需要重签名 so**，但 APK 重打包必须重签整个包。
- so 里如果有 `.init_array` 反调试，启动即检测 → 先 patch 那一段。

```bash
r2 -w -q -c 's 0x3A21C; wx d503201f' lib/arm64-v8a/libx.so   # 写成 NOP
```

## 五、Unity / il2cpp

### 5.1 判断

```
lib/arm64-v8a/libil2cpp.so        → il2cpp
assets/bin/Data/Managed/*.dll     → Mono（可直接 dnSpy）
lib/arm64-v8a/libmonobdwgc-2.0.so → Mono
```

### 5.2 il2cpp dump

```bash
# Il2CppDumper（需要 global-metadata.dat + libil2cpp.so）
Il2CppDumper libil2cpp.so global-metadata.dat out/
# 产物：dump.cs（类/方法/字段 + RVA）、script.json（给 IDA 用）、il2cpp.h
```

拿到 `dump.cs` 后：
- 用 `script.json` + IDAPython 批量重命名函数（`Il2CppDumper` 自带 `ida_with_struct_py3.py`）。
- 搜关键字：`isVip`、`get_Gold`、`CheckLicense`、`OnPurchase`。
- 找到目标函数 RVA → 在 so 里按 `RVA - 0x0` 定位（il2cpp.so 的 RVA 通常就是文件偏移，若 `p_vaddr == 0`）。

### 5.3 修改逻辑

```
ARM64 函数头通常长这样：
  STP X29, X30, [SP,#-0x10]!
  MOV X29, SP
  ...
  LDRB W0, [X0,#0x18]     ; 读 bool 字段
  RET
```

改成"始终返回 true"：`MOV W0,#1; RET`（8 字节）。
改成"返回固定数值"：`MOV W0,#9999; RET`（`0x52927000` + `0xD65F03C0`）。

### 5.4 走行为 hook（更稳）

```javascript
// 直接 hook il2cpp 导出的方法（拿到 RVA）
const m = Module.findBaseAddress("libil2cpp.so").add(0x1234567);
Interceptor.attach(m, {
  onLeave(r) { r.replace(ptr(1)); }        // 返回值改 true
});
```

## 六、Flutter

- 产物：`lib/arm64-v8a/libapp.so`（Dart AOT），逻辑不在 Java 层。
- 工具：`Blutter`（还原 Dart 函数名 + 伪代码）、`reFlutter`（改流量与 SSL）。
- 关键：`libflutter.so` 的 snapshot 里有类名和方法名，`Blutter` 能 dump 出 `pp.txt`（对象池）和 `asm/`。
- 改逻辑：找目标函数偏移，patch ARM64 机器码（同 5.3）。

## 七、React Native

- 产物：`assets/index.android.bundle`（JS bundle，可能是 Hermes 字节码）。
- 明文 bundle：直接 `prettier` 格式化，搜关键字。
- Hermes 字节码：用 `hbctool` 反汇编/改，或 `hermes-dec`。
- 关键逻辑常在 JS 里 → 改 bundle 比重打包 so 容易得多，改完重启 App 生效。

## 八、重打包的坑

| 坑 | 现象 | 解决 |
|---|---|---|
| 签名校验 | 改完闪退 | patch 校验逻辑，或用核心破解（禁用签名校验） |
| APK 完整性校验 | 启动检测 CRC | patch 校验；或改完重新计算写回 |
| split APK | 只改 base 不生效 | 先 `apktool` 合并 split，或改对应的 split |
| v2/v3 签名 | 装不上 | `apksigner` 同时开 v1/v2/v3 |
| targetSdk 限制 | 装到 Android 14 报错 | 降 targetSdk 或加 `android:exported` |
| 资源 ID 冲突 | 编译报错 | 用 `--use-aapt2`，或别改 `public.xml` |

## 九、无 root 的路线

1. **重打包 + gadget**：把 `libgadget.so` 塞进 `lib/arm64-v8a/`，在 `Application.attachBaseContext` 里 `System.loadLibrary("gadget")`（改 smali 加一行）。
2. **VirtualApp / 双开容器**：把目标装进容器，容器内 hook。
3. **LSPosed 模块**：需要 root 或 Shizuku。
4. **Frida gadget 脚本内置**：把 js 打进 gadget 配置，启动自动跑。

## 十、签名与安装

```bash
# 生成自己的 key（一次）
keytool -genkeypair -v -keystore my.jks -alias key0 -keyalg RSA -keysize 2048 \
        -validity 10000 -storepass 123456 -keypass 123456 \
        -dname "CN=Me, OU=Dev, O=Org, L=City, S=State, C=CN"

# 签名（v1+v2+v3 全开）
apksigner sign --ks my.jks --ks-pass pass:123456 --key-pass pass:123456 \
    --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true \
    --out final.apk aligned.apk

# 校验
apksigner verify --print-certs -v final.apk
```

装之前提醒：**新旧签名不同，必须先卸载旧版**，数据会丢，先备份。
---

> 作者：@assbl777　|　频道：@aits666
