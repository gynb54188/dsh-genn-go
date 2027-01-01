# 10 · 托管语言与打包程序（.NET / Java / Python / Electron / Go）

## 一、.NET

### 1.1 判断

`Detect It Easy` 显示 `.NET`，或 `DataDirectory[14]` 非零，或 `C:\Windows\Microsoft.NET\Framework\` 引用。
单文件发布（`PublishSingleFile`）会显示 `DOTNET_BUNDLE`。

### 1.2 读法：IL ↔ C#

- **dnSpy / dnSpyEx**：直接反编译成 C#，可编辑、可保存回去（`File → Save Module`）。中小程序通常 10 分钟搞定。
- **ILSpy**：只读，反编译质量更稳。
- **dotPeek**：JetBrains，适合大工程浏览。

改法优先级：**先改 C# 重编译 > 再改 IL > 最后改二进制**。

### 1.3 去混淆

```bash
de4dot target.exe                  # 自动探测
de4dot target.exe -p un           # 指定混淆器
de4dot target.exe --strtyp delegate --strtok 0x06000001
```

常见混淆器：ConfuserEx（控制流 + 反调试 + 字符串加密）、.NET Reactor、Eazfuscator、Babel。
- ConfuserEx：`de4dot -p un` 能还原大部分；反调试模块要单独 patch（`AntiDebug` 的 `Initialize`）。
- 字符串加密：hook `Module::ResolveMethod` 或在 de4dot 后静态读。

### 1.4 静态提取配置（不执行）

```python
# dnfile 读 #US 堆（明文 UTF-16 字符串，含被加密前的原始值）
import dnfile
pe = dnfile.dnPE("target.exe")
usr = pe.net.metadata.streams.get(b"#US")
print(len(usr.__data__))
```

### 1.5 单文件发布

```bash
# 先从运行中的进程或临时目录拿到解压后的 dll
# 或用工具静态拆：
python3 -m pyinstxtractor? (不对，.NET 用下面)
# .NET 单文件：用 dotnet-bundle-extractor 或手工解析 bundle 头
```

简单法：跑一次程序，去 `%TEMP%\.net\<AppName>\` 找解出来的 dll。

## 二、Java

### 2.1 反编译

```bash
jadx -d out jar_or_apk
# 交叉验证（不同编译器优化下结果不同）
cfr target.jar --outputdir cfr_out
procyon -o proc_out target.jar
```

### 2.2 war / Spring Boot fat jar

```
war:               WEB-INF/classes（业务）+ WEB-INF/lib（依赖）
Spring Boot jar:   BOOT-INF/classes + BOOT-INF/lib + MANIFEST 的 Start-Class
```

嵌套 jar 要逐个展开：

```bash
unzip -o app.jar -d app
cd app/BOOT-INF/lib && for j in *.jar; do mkdir -p ../x/${j%.jar}; unzip -oq $j -d ../x/${j%.jar}; done
```

### 2.3 修改

- 有源码 → 改完重编译（最稳）。
- 无源码 → `javassist` / `ASM` 改字节码，或 `recaf` 图形化改。
- 改完 jar 要**重签名**（如果是签名 jar）或去掉 `META-INF/*.SF`。

```java
// javassist 示例：让 isVip() 恒返回 true
CtClass cc = pool.get("com.x.License");
CtMethod m = cc.getDeclaredMethod("isVip");
m.setBody("{ return true; }");
cc.writeFile();
```

## 三、Python 打包

### 3.1 PyInstaller

```bash
pip install pyinstxtractor
python pyinstxtractor.py target.exe     # 产出 target.exe_extracted/
# 里面是 .pyc（版本号要对）
pip install decompyle3 uncompyle6
uncompyle6 -o out target.pyc
# 或 pycdc（对 3.11+ 支持更好）
```

### 3.2 Nuitka / Cython

编译成 pyd/so → 只能逆向机器码（走 03/04）。但字符串和导入还在，先 `strings`。

### 3.3 加密的 .pyc

常见 `pyarmor`：运行时解密。路线：
- hook `marshal.loads` / `exec`，dump 解密后的 code object。
- 或用 `pyarmor` 的已知反混淆脚本（社区版对旧版本有效）。

## 四、Electron

```bash
# asar 解包
npm i -g asar
asar extract app.asar app_src
# 或
npx asar extract app.asar app_src
```

- 主进程 `main.js`，渲染层在 `dist/` 或 `renderer/`。
- 逻辑常在混淆过的 `bundle.js` 里 → `prettier` 格式化后搜关键字。
- 校验逻辑可能在任何一层 → 先看 `package.json` 的 `main`。
- 改完 `asar pack` 回去，注意 Electron 的完整性校验（`EnableEmbeddedAsarIntegrityValidation`）。

## 五、Go

- 无 vtable、无 RTTI，但**函数名残留在 `pclntab`**。
- `GoReSym` / `redress` 能恢复符号表：

```bash
redress -src -p target.exe        # 恢复函数名 + 类型信息
```

- 有符号后 IDA/Ghidra 能正常显示 `main.checkLicense`。
- 字符串在 `.rodata`，`strings` 直接可见。

## 六、Rust

- 无符号（strip 后），但 **panic 消息里带文件名和函数名**。
- 找 `RUST_BACKTRACE` 相关字符串、`core::panicking`。
- 特征：`_ZN...` mangled 名（若未 strip）。

## 七、Electron / Tauri / Flutter 的通用判断

| 特征目录/文件 | 框架 |
|---|---|
| `app.asar`、`electron.exe` | Electron |
| `resources/` + `*.dll` | Tauri（Rust 后端） |
| `libapp.so` + `flutter_assets/` | Flutter |
| `assets/index.android.bundle` | React Native |
| `dotnet_bundle` 字符串 | .NET 单文件 |

## 八、通用判据

- **改完能跑**：原程序所有功能都正常，只有目标行为变了。
- **不依赖调试器**：脱离 dnSpy/调试器也能工作。
- **可回滚**：保留原文件，改的文件单独放。
---

> 作者：@assbl777　|　频道：@aits666
