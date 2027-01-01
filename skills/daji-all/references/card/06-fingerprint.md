# 06 机器码 / 设备绑定

绑定的本质：**客户端算一个稳定的字符串 → 上传 → 服务端记住 → 下次比对**。所以破解点只有三个：换掉算法输出、换掉上传内容、换掉比对结果。

## 一、常见指纹来源

| 来源 | 获取方式 | 稳定性 |
|---|---|---|
| `android_id` | `Settings.Secure.ANDROID_ID` | 恢复出厂会变 |
| `ro.serialno` / `ro.boot.serialno` | `__system_property_get` | 刷机变 |
| IMEI / MEID | TelephonyManager（Android 10+ 拿不到） | 固定 |
| MAC | `/sys/class/net/wlan0/address` | 可改 |
| `/proc/cpuinfo` | 直接读 | 固定 |
| 组合哈希 | 上面几项拼起来做 md5 | 跟随分项 |

native 程序最常干的事：`__system_property_get("ro.serialno")` + `/proc/cpuinfo` + 存到自己的文件里。

## 二、找到它存哪

```bash
# 关键字扫描
python3 scripts/card/elf_hunt.py f.so --find "/data/adb"
# strace 看写入
su -c 'strace -f -e trace=openat,write ./样本 2>&1 | grep -E "O_WRONLY|O_CREAT"'
```

拿到文件后：

```bash
adb shell su -c 'xxd /data/adb/.t3_device | head -20'
```

三种形态：

1. **明文**（hex 或 base64）：直接抄别的设备的文件
2. **简单编码**（base64/hex/xor）：解开看结构
3. **带校验**（末尾有 md5/hmac）：改内容会被发现，得连校验一起 patch

## 三、改法（从易到难）

### A. 直接换文件

```bash
adb push my_device /data/adb/.t3_device
adb shell su -c 'chmod 600 /data/adb/.t3_device'
```

适用：文件是纯文本/无签名。

### B. Hook 读取函数（最干净，不动文件）

```javascript
// 让它每次读到的都是同一个值
const p = Module.findExportByName(null, "__system_property_get");
Interceptor.attach(p, {
    onEnter(a) { this.key = a[0].readCString(); },
    onLeave(r) {
        if (this.key === "ro.serialno") {
            Memory.writeUtf8String(this.retval, "FAKE12345678");
            this.retval = ptr(1);   // 返回值语义看实现
        }
    }
});
```

更稳的是 hook 自己的"取指纹"函数：找到它，让返回值固定。

```javascript
const f = Module.findBaseAddress("libsjz_payload.so").add(0x2345);
Interceptor.attach(f, {
    onLeave(r) {
        console.log("fingerprint: " + r.readCString());
        r.writeUtf8String("0000000000000000");
    }
});
```

### C. patch 裸机码

如果它读 `/proc/cpuinfo` 再算，直接把"算出来的结果"改成常量返回。定位方法：搜 `"/proc/cpuinfo"`，找引用它的函数，函数尾部 `mov w0, x` 处替换成常量。

### D. 服务端侧

绑定校验在服务端 ⇒ 假服务器必须**跳过这条**。做法：返回包里不含绑定字段，或让服务端认为"设备一致"。

## 四、多开 / 一码多机

服务端常用手段：卡密同时在线数、设备数上限。破解路径：

1. 假服务器不实现这些限制（最直接）
2. 每次请求换一个假指纹（连 A 的 hook 改成递增）
3. patch 客户端里"上报设备数"的字段

## 五、验证

```bash
# 1. 原设备跑通
# 2. 复制到另一台设备（同架构），看是否要求重新授权
# 3. 改指纹文件，看是否拒绝
```

- 换设备还能跑 ⇒ 绑定弱，已破
- 换设备要求重新验证 ⇒ 还有服务端绑定，回去改假服务器

## 六、坑

1. **指纹参与签名**：改了指纹但请求里的 `sign` 没跟着变 ⇒ 服务端拒绝。要同时 hook sign 的输入
2. **缓存**：客户端里有 `.aq` 之类的缓存文件，改了主文件但缓存还在 ⇒ 两个一起改
3. **首次生成即绑定**：文件不存在时会生成并上传，所以要**在生成前**就 hook 好
4. **root 检测**：改 `/data/adb` 说明它知道这是 root 环境，可能同时检测 Magisk 痕迹（见 07）
