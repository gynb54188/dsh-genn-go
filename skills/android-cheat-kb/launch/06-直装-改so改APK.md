# 06 启动形态：直装（改 so / 改 APK 重打包）

> **适用版本**：Android 8.0–16；apksigner / zipalign；16KB 页设备　**时效**：现行　**核对日期**：2026-12-05
> **前置条件**：免 root 分发场景；有原始 APK（含 split）

## 原理

直装 = **把外挂变成游戏本身的一部分**。两条路：改 `libil2cpp.so`（改字节/加依赖）或加一个新 so 由 `System.loadLibrary` 拉起。因为免 root，用户装完即用，代价是**每次游戏更新都要重打包**，且要正面处理签名校验与完整性校验。

## 1. 重打包流程

```bash
# 1) 解包（split APK 用 APKEditor 合并）
java -jar APKEditor.jar m -i base.apk -o merged.apk
apktool d merged.apk -o src

# 2) 放入外挂 so
cp libcheat.so src/lib/arm64-v8a/

# 3) 注入加载点（二选一）
#    a. 改 smali：在 Application.attachBaseContext 里加 System.loadLibrary("cheat")
#    b. 改 so：给 libil2cpp.so 加 DT_NEEDED 指向 libcheat.so（免改 smali）

# 4) 回编译 + 对齐 + 签名
apktool b src -o out.apk
zipalign -p -f 4 out.apk aligned.apk          # -p 保证 16KB 页对齐
apksigner sign --ks my.keystore --out signed.apk aligned.apk
```

| 步骤 | 关键点 |
|---|---|
| 合并 split | 少了 `split_config.arm64_v8a.apk` 会缺 so |
| `zipalign -p` | Android 15+ 16KB 页设备要求 so 按 16KB 对齐，`-p` 是关键 |
| 签名 | 必须重签；v2/v3 方案用 `apksigner`（`jarsigner` 只出 v1） |
| 原生库压缩 | `android:extractNativeLibs="false"` 时 so 必须对齐且不压缩 |

## 2. 加载点选择

### 2.1 改 smali（最直观）

```smali
# Application 子类的 attachBaseContext 开头
const-string v0, "cheat"
invoke-static {v0}, Ljava/lang/System;->loadLibrary(Ljava/lang/String;)V
```

风险：`classes.dex` 摘要变化，完整性校验会抓。

### 2.2 改 so 依赖（更隐蔽）

给 `libil2cpp.so` 的动态段加一条 `DT_NEEDED: libcheat.so`，系统加载 `libil2cpp` 时自动拉 `libcheat`，**dex 完全不动**：

```bash
# 用 patchelf（交叉版）或自写脚本改 .dynamic 段
patchelf --add-needed libcheat.so libil2cpp.so
```

| 点 | 说明 |
|---|---|
| `DT_NEEDED` 顺序 | 加在 `libc.so` 之后，确保 `libcheat` 的构造器晚于 libc 初始化 |
| 构造器 | `__attribute__((constructor))` 里做初始化，此时 linker 已就绪 |
| 校验 | `libil2cpp.so` 哈希变化，完整性校验会抓（见 §4） |

### 2.3 替换入口 Activity

把 `AndroidManifest` 的 launcher 换成自己的壳 Activity，壳里 `loadLibrary` 后再启动原 Activity。dex 变化最大，只适合弱校验目标。

## 3. 16KB 页对齐（Android 15+）

```bash
# 检查
readelf -l libcheat.so | grep -A1 LOAD
# Align 应为 0x4000
```

编译期加 `-Wl,-z,max-page-size=16384`；打包期 `zipalign -p 4`。缺任一项，Pixel 8/9 等设备安装后加载失败。

## 4. 签名与完整性绕过

| 校验点 | 位置 | 绕过 |
|---|---|---|
| APK 签名 | `PackageManager.getPackageInfo(...).signatures` | 注入后 hook 返回原始签名 |
| 签名哈希 | native 侧读 APK | hook `open/read` 或直接改返回值 |
| `classes.dex` 摘要 | Java/native | 改 so 依赖方案可规避（dex 未动） |
| so 哈希 | native | 走内存加载或 hook 校验函数 |
| Play Integrity | 服务端 | 需设备侧完整性修复（[ref 05](../ref/芊羽Android知识库/专题/Root检测与对抗/02-规避手法/05-完整性修复与Keybox配置.md)） |

Java 侧 hook 示例（注入后用 JNI 调）：

```java
XposedHelpers.findAndHookMethod("android.content.pm.PackageInfo", cl,
  "getSignatures", ...);   // 或 hook PackageManager 的对应方法返回原签名数组
```

原生侧更稳：hook 游戏里读签名的函数，返回原始签名字节。

## 5. 兼容性清单

| 项 | 检查 |
|---|---|
| split APK | 全部合并，`lib/` 下 abi 齐全 |
| `extractNativeLibs` | `false` 时 so 必须未压缩且对齐 |
| `targetSdk` | 34+ 的动态加载限制（内存 dex 受限） |
| 加固壳 | 有壳时先脱壳再改，或改为运行时注入 |
| 多 dex | 加载点放在主 dex 的 `Application` |
| 资源混淆 | 改 smali 后要保证资源 id 未错位 |

## 6. 检测面

| 痕迹 | 检测 | 收敛 |
|---|---|---|
| 签名不符 | 客户端/服务端校验 | hook 返回原签名 |
| APK 哈希 | 服务端下发比对 | 只改 so 依赖、dex 不动 |
| 新增 so | `maps` / `dl_iterate_phdr` | 名字伪装成系统库、内存加载 |
| dex 摘要 | `classes.dex` CRC | 用 so 依赖方案 |
| 安装来源 | `getInstallSourceInfo` | 无法伪造，属固有风险 |

## 验收

- 重打包后安装成功、启动进入游戏；
- 16KB 设备上 so 正常加载（`readelf` 对齐正确）；
- 签名校验通过（hook 生效）；
- 游戏更新后重打包流程脚本化，30 分钟内出新包。

## 关联

- 内存加载 → [launch/11](11-内存加载器.md)
- 完整性 → [ref 08 强校验](../ref/芊羽Android知识库/专题/Root检测与对抗/08-强校验与篡改/README.md)
- 模板 → `templates/11-directpatch`
