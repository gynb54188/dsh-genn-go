# Build 指纹构造

<!-- freshness -->

> **适用版本**：Android 12–17（API 31–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：指纹格式自 Android 8 起稳定为七段。

## 作用

`ro.build.fingerprint` 是设备身份的摘要字符串。它有严格格式，任何一段不符都会暴露伪造。

## 内容与格式

```text
<品牌>/<产品>/<设备>:<版本>/<构建号>/<日期>:<构建类型>/<标签>
```

示例：

```text
google/husky/husky:15/AP4A.250105.002/12523441:user/release-keys
```

| 段 | 对应属性 |
| --- | --- |
| 品牌 | `ro.product.brand` |
| 产品 | `ro.product.name` |
| 设备 | `ro.product.device` |
| 版本 | `ro.build.version.release` |
| 构建号 | `ro.build.id` |
| 日期 | `ro.build.version.incremental` |
| 类型 | `ro.build.type` |
| 标签 | `ro.build.tags` |

## 在启动链中的位置

`init` 从 `build.prop` 导入，类加载时被 `Build` 读取。

## 在验证链中的位置

指纹不参与 AVB，但与 `deviceAttributes` 交叉校验。

## 谁写入、谁更新

构建系统生成。

## 槽位与动态分区关系

无关。

## 与 Root 的关系

| 伪造方式 | 后果 |
| --- | --- |
| 只改指纹 | 与 `ro.product.*` 矛盾 |
| 改指纹 + 产品字段 | 与 `Build.MODEL` 可能矛盾 |
| 全套改 | 与 `cmdline`／`verifiedBootHash` 可能矛盾 |

## 检测信号

| 判据 | 说明 |
| --- | --- |
| 指纹段与属性不符 | 直接暴露 |
| 构建号格式不符 | 非官方格式 |
| 日期与补丁级别矛盾 | 时间线不合理 |

## 查看与取证命令

```sh
adb shell 'getprop ro.build.fingerprint'
adb shell 'getprop ro.product.brand; getprop ro.product.name; getprop ro.product.device'
adb shell 'getprop ro.build.id; getprop ro.build.version.incremental'
```

## 故障表现与恢复

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 应用判定机型不符 | 指纹伪造不全 | 全套改 |
| Play 商店异常 | 指纹与认证库不符 | 用真实机型指纹 |

## 自洽校验脚本

```kotlin
fun selfConsistent(): Boolean {
    val f = Build.FINGERPRINT.split("/", ":", "/")
    return f.size >= 8 &&
        f[0] == Build.BRAND &&
        f[1] == Build.PRODUCT &&
        f[2] == Build.DEVICE
}
```

三处一致是最低要求。再往下查需要 `ro.build.id` 与 `incremental` 的对应关系。

[返回设备标识卷](README.md) · [属性与 Build 指纹](../01-检测面/03-属性与Build指纹.md) · [下一篇：属性三层边界](03-属性三层边界.md)

[Android 标识符选型](https://developer.android.com/identity/user-data-ids) · [Build 类](https://developer.android.com/reference/android/os/Build)
