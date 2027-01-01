# 破解 / 样本分析报告

- 目标：`<包名>` v`<版本>` — sha256 `<>`
- 类型：卡密 / 校验点 / 木马
- 结论：<一句话>
- 日期：<YYYY-MM-DD>

## 1. 定位

| 项 | 值 |
|---|---|
| 类.方法 | `com.xxx.Util.check` |
| smali | `smali/com/xxx/Util.smali:123` |
| 指令地址 | `0x1A2C` (`cbz w0, #0x1A40`) |

## 2. 改动

```
原： if-eqz v0, :cond_1
新： if-nez v0, :cond_1
```
（或：`0x1A2C: cbz w0, #0x1A40` → `b #0x1A40`）

## 3. 验证

| 场景 | 结果 |
|---|---|
| 断网 | 会员态 ✅ |
| 重启 | 会员态 ✅ |
| 清数据 | 会员态 ✅ |

## 4. 复跑命令

```sh
apktool d -f app.apk -o sm && <改> && apktool b sm -o p.apk
zipalign -p 4 p.apk a.apk && apksigner sign --ks ks.jks --out s.apk a.apk
adb install -r s.apk && adb shell monkey -p <包名> 1
```

## 5. 失败判别

| 现象 | 处置 |
|---|---|
| 装不上 | 重签 / zipalign |
| 闪退 | 签名校验 hook |

## 6. IOC（木马场景）

- C2：`hxxp://...`
- 权限：`RECEIVE_SMS`、`BIND_ACCESSIBILITY_SERVICE`
- 行为：读短信 → 上传 → 待指令
- 签名 SHA-256：`...`
