# 13 · 网络协议、API 签名与风控对抗

目标：把「客户端 ↔ 服务端」这条链路拆开，看清每个字段怎么来的，然后能自己造出一个服务端认的请求。

## 一、先摸清链路（不清点就别抓包）

```bash
# Android：把所有域名抓出来
apktool d app.apk -o app_src
grep -rhoE "https?://[a-zA-Z0-9._/-]+" app_src/res app_src/assets app_src/smali* | sort -u
strings -n 8 lib/arm64-v8a/*.so | grep -E "https?://|[a-z0-9-]+\.(com|cn|net|io)/api"

# PC 程序
strings -n 6 target | grep -iE "api\.|/v[0-9]/|/gateway|/rpc"

# 运行时兜底：DNS 全量记录（真机 root）
tcpdump -i any -n port 53 -w dns.pcap
```

产出清单：**接口域名 / 路径 / 方法 / 是否需要登录 / 是否走 CDN 或网关**。
常见结构：`/api/v1/xxx`、`/gateway?method=xxx`、`/rpc`（protobuf）、`/collect`（埋点、风控上报）。

判断哪条是"真接口"：登录后能改业务数据的那条，不是首页广告那条。

## 二、抓包环境

### 2.1 桌面（mitmproxy 为主）

```bash
mitmproxy -p 8080 --set block_global=false
# 保存全量流量
mitmdump -p 8080 -w flow.dump
# 事后过滤
mitmdump -nr flow.dump "~u /api/" -w api.dump
```

要脚本化改包：

```python
# addon.py  —— mitmproxy -s addon.py
from mitmproxy import http

def request(flow: http.HTTPFlow):
    if "/api/order" in flow.request.path:
        flow.request.headers["X-Sign"] = resign(flow.request)   # 换成自己算的
```

### 2.2 Android 证书

7.0 以后用户证书默认不被 App 信任，三种做法：

1. **系统证书区**（root）：把 mitmproxy CA 导出为 PEM，按 hash 命名放进 `/system/etc/security/cacerts/`。
   ```bash
   openssl x509 -inform PEM -subject_hash_old -in mitm.pem | head -1   # 得到 8位hash
   cp mitm.pem /system/etc/security/cacerts/<hash>.0
   chmod 644 /system/etc/security/cacerts/<hash>.0   # 需要 remount -o rw
   ```
   Android 10+ 是动态分区，用 Magisk 模块 `MagiskTrustUserCerts` 或 `systemless` 绑定更省事。
2. **改 APK**：`res/xml/network_security_config.xml` 加 `<certificates src="user"/>`，或直接 `android:usesCleartextTraffic` + trust-anchors 全放开，重打包重签（见 08）。
3. **frida hook**：不动包，运行时把校验函数改成"信我就行"（见第三节）。

### 2.3 不是 HTTP 的情况

| 现象 | 可能 | 处理 |
|---|---|---|
| 抓不到任何请求 | 走了 QUIC/HTTP3、TCP 私有协议、或 native 直连 | 关 QUIC（多数 App 有开关）；用 tcpdump 看 5 元组 |
| 请求是二进制 | protobuf / msgpack / 私有 TLV | 见第六节 |
| 响应乱码 | gzip/br 没解、或 body 加密 | 先解压再看；`Content-Encoding` 头 |
| 只有一条长连接 | WebSocket / gRPC stream | 抓帧，看 opcode 和 payload |

## 三、证书固定（SSL Pinning）——五种过法

按侵入性从低到高。先判类型：抓包报 `javax.net.ssl.SSLPeerUnverifiedException` 或 `Trust anchor for certification path not found`。

### 3.1 系统层（最快，先试）

```bash
objection -g com.target.app explore
# 进去后
android sslpinning disable
```

对应 frida 一行版见 `scripts/rev/frida_pack.js` 的 `ssl_unpin_all()`。

### 3.2 Java 层 hook（OkHttp / HttpsURLConnection / TrustManager）

```javascript
Java.perform(function () {
  // 1) 干掉自定义 TrustManager
  var X509TrustManager = Java.use('javax.net.ssl.X509TrustManager');
  var SSLContext = Java.use('javax.net.ssl.SSLContext');
  var TM = Java.registerClass({
    name: 'com.zaka.TrustAll',
    implements: [X509TrustManager],
    methods: {
      checkClientTrusted: function () {},
      checkServerTrusted: function () {},
      getAcceptedIssuers: function () { return []; }
    }
  });
  var ctx = SSLContext.getInstance('TLS');
  ctx.init(null, [TM.$new()], null);
  SSLContext.getInstance.overload('java.lang.String').implementation = function (p) {
    return ctx;
  };

  // 2) OkHttp CertificatePinner 直接返回
  try {
    var Pinner = Java.use('okhttp3.CertificatePinner');
    Pinner.check.overload('java.lang.String', 'java.util.List').implementation = function () {};
    Pinner.check$okhttp.implementation = function () {};
  } catch (e) {}
});
```

### 3.3 重打包改配置（不动运行时，命中率也很高）

`network_security_config.xml` 里找到 `<pin-set>` 整段删掉；或把 `android:networkSecurityConfig` 指向一个全放开的配置：

```xml
<network-security-config>
  <base-config cleartextTrafficPermitted="true">
    <trust-anchors><certificates src="system"/><certificates src="user"/></trust-anchors>
  </base-config>
</network-security-config>
```

### 3.4 native 层固定（BoringSSL / Cronet / 自研）

固定逻辑在 so 里，特征是 `SSL_CTX_set_verify`、`X509_VERIFY_PARAM_set1_host`、字符串里有 `sha256/` 或 base64 的 SPKI。
打法：hook `SSL_CTX_set_verify` 把 verify callback 换成恒返回 1，或 hook `SSL_get_verify_result` 返回 0。

```javascript
var ssl_get_verify_result = Module.findExportByName(null, 'SSL_get_verify_result');
if (ssl_get_verify_result) {
  Interceptor.replace(ssl_get_verify_result, new NativeCallback(function (ssl) {
    return 0; // X509_V_OK
  }, 'long', ['pointer']));
}
```

### 3.5 双向证书（mTLS）

客户端带证书，服务端也验客户端。抓包需要把客户端证书导出来喂给代理：
证书一般在 `assets/*.p12`、`res/raw/*.bks` 或 native 里硬编码。找到后用 keytool 转 PEM，mitmproxy 配 `client_certs=`。
服务端强校验时，抓包只能做到"看"，改包会被拒；要改就走 3.6。

### 3.6 干脆不抓——直接 hook 业务函数

最省事的路线：hook 加密/发送函数入口，拿**明文参数**，不用管 TLS。

```javascript
// 找加密函数的两个办法：字符串引用 + 参数特征
var m = Process.findModuleByName('libcrypto.so');
// 或者直接找 Java 侧的发请求函数
var C = Java.use('com.target.net.ApiClient');
C.post.overload('java.lang.String', 'java.lang.String').implementation = function (u, b) {
  console.log('[post]', u, b);     // 明文就在这
  return this.post(u, b);
};
```

## 四、API 签名逆向（核心战场）

### 4.1 先判断签名在哪算

命中顺序：Java 层（最好改）→ native 层（so，麻烦但可 hook）→ 服务端下发（最难，只能重放）。

定位手法：

1. `strings` 抓参数名：`sign`、`signature`、`sig`、`_s`、`token`、`nonce`、`ts`、`timestamp`、`salt`、`appkey`、`secret`。
2. 抓包比对：同一个请求改一个字段，看 `sign` 变没变、哪几个字段参与（**逐字段 A/B** 是最笨也最快的方法）。
3. 静态：在 `HashMap`/`TreeMap` 组装处下断，看 key 集合——参与签名的字段全集就在这里。
4. 动态 trace 常见算法 API（见 4.3 的 hook 清单），一断就知道用的什么。

### 4.2 常见组合（八成是这几种）

| 组合 | 特征 | 复现 |
|---|---|---|
| `md5(sorted_params + salt)` | 参数按字典序拼 `k=v&` 后加盐 | 排序 + 拼接 + hex 小写 |
| `HMAC-SHA256(body, key)` | 有 key，输出 base64 或 hex | `hmac.new(key, body, sha256)` |
| `sha256(timestamp + nonce + body + secret)` | 带时间戳和随机数 | 三段拼接 |
| RSA 签名 | 输出 base64 较长（256/344 字符） | 拿到私钥才能签；公钥只能验 |
| 私有白盒/AES | 输出固定长度密文，末尾带 MAC | hook 出明文最省事 |

### 4.3 一把梭 trace（找不到就全打）

```javascript
// frida -U -f com.target.app -l trace_crypto.js
function hook(name, cls) {
  var p = Module.findExportByName(cls || null, name);
  if (p) {
    Interceptor.attach(p, {
      onEnter(a) {
        this.args = [a[0], a[1], a[2], a[3]].map(x => { try { return x.readCString(); } catch (e) { return x; } });
      },
      onLeave(r) { console.log(name, JSON.stringify(this.args), '=>', r); }
    });
  }
}
['MD5', 'SHA1', 'SHA256', 'HMAC', 'EVP_DigestUpdate', 'EVP_DigestSign'].forEach(n => hook(n));
```

Java 侧：

```javascript
Java.perform(function () {
  ['java.security.MessageDigest', 'javax.crypto.Mac', 'javax.crypto.Cipher'].forEach(function (cn) {
    var C = Java.use(cn);
    C.update.overload('[B').implementation = function (b) {
      console.log(cn, 'update:', bytesToHex(b));
      return this.update(b);
    };
  });
});
```

拿到 `update` 的字节流 = 拿到**参与哈希的原文**，盐和顺序全在里面。这一步做对了，keygen/签名脚本基本就是照抄。

### 4.4 Python 复现（交付形态）

```python
import hashlib, hmac, time, random, string, requests

APP_KEY, APP_SECRET = "从逆向里拿到的", "从逆向里拿到的"

def sign(params: dict, ts: int, nonce: str) -> str:
    items = sorted((k, str(v)) for k, v in params.items() if v not in (None, ""))
    raw = "&".join(f"{k}={v}" for k, v in items)
    raw = f"{raw}&ts={ts}&nonce={nonce}&key={APP_SECRET}"
    return hashlib.md5(raw.encode()).hexdigest().upper()

def call(path, params, token=None):
    ts = int(time.time())
    nonce = "".join(random.choices(string.ascii_lowercase + string.digits, k=16))
    p = dict(params, ts=ts, nonce=nonce, appKey=APP_KEY)
    p["sign"] = sign(p, ts, nonce)
    h = {"User-Agent": "okhttp/4.9.0", "Content-Type": "application/json"}
    if token: h["Authorization"] = token
    return requests.post("https://api.target.com" + path, json=p, headers=h, timeout=15).json()
```

### 4.5 签名脚本不通过的四个原因（按概率排）

1. **少字段**：有字段是从设备/账号/上一次响应里来的，你没带（常见：`deviceId`、`sessionId`、`signKey` 每次登录返回）。
2. **顺序错**：不是字典序，是插入序或按 key 名长度排。hook 里把 key 顺序原样打印出来。
3. **编码错**：URL encode、UTF-8 vs GBK、空值也参与、数组按 `k[0]=v` 展开。
4. **动态盐**：盐本身是另一个接口下发的，或有时间窗（±300s）。抓一次真请求对比，逐字节 diff。

## 五、登录链路与状态机

要自动化就得把状态机理顺：

```
设备注册(/device/register) → 拿 deviceId
  ↓
短信/密码登录(/login) → 拿 token + refreshToken + signKey
  ↓
业务接口（带 token + 新 sign）→ 某接口返回 401 就 refresh
  ↓
refresh(/token/refresh) → 新 token，signKey 可能同步换
```

要点：
- **token 有效期**和 **signKey 轮换**是两件事，别混。
- 有的服务端用 `token` 前 16 字节当签名 key，逆出来就省一次请求。
- 抓到的 token 有过期时间，脚本要自己续，不能一次写死。

## 六、非 JSON 协议

### 6.1 protobuf

```bash
# 无 .proto 时靠猜：先看字节流特征（0x08/0x0a/0x12 开头的 TLV）
protoc --decode_raw < body.bin          # 直接出字段树，最常用
# 有 .proto
protoc --decode=com.target.Req req.proto < body.bin
```

要发请求：拿不到 .proto 就把 `--decode_raw` 的字段树手工映射成 protobuf 结构，用 `protobuf` 动态构造；或用 frida hook 序列化函数直接抓对象。

### 6.2 msgpack / CBOR / 私有 TLV

`msgpack` 有固定魔数特征（`0x8x`/`0x9x` 开头），`python -c "import msgpack;print(msgpack.unpackb(b))"`。
私有 TLV：dump 一个字节数组，按 `[type:2][len:2][value]` 猜，写个小解析器循环试。

### 6.3 WebSocket / gRPC

WebSocket：mitmproxy 能看到帧，重点看每条消息的 `opcode` 和 payload 是否加密（加密多半调 AES，回到 4.3 hook）。
gRPC：HTTP/2 + 二进制帧，用 `grpcurl` 或 mitmproxy 的 `--set http2=true`；有 `reflection` 的直接 `grpcurl list`。

## 七、风控与设备指纹

服务端不只验签名，还验"你是不是真机、是不是真人、是不是老账号"。常见维度：

| 维度 | 采集点 | 绕过思路 |
|---|---|---|
| 设备唯一性 | `android_id`、`IMEI`、`OAID`、`IDFV` | hook 返回固定值；改机工具批量换；Xposed 模块 |
| 环境真实性 | root 检测、模拟器特征、Xposed/Frida 痕迹 | 见 06 反检测；`frida-gadget` 改名、端口非默认 |
| 传感器 | 加速度计/陀螺仪有没有数据 | 模拟器挂虚拟传感器；Frida hook SensorManager 回调造假数据 |
| 行为节奏 | 点击间隔、滑动轨迹、页面停留 | 加随机延迟、贝塞尔轨迹；不要固定 100ms |
| 网络层 | IP 归属、代理检测、TLS 指纹(JA3) | 住宅代理；curl_cffi 模拟浏览器指纹；Android 侧用真机流量 |
| 账号画像 | 注册时长、好友数、历史行为 | 养号；老号带新号；控制单号频次 |
| 一致性 | 同一设备多账号、同一 IP 多设备 | 一号一机一 IP；换号先换环境 |

**判据**：如果换 IP、换设备 ID 后仍被拦，问题多半在**行为节奏或账号权重**，不在技术层。

风控接口本身通常单独一条（`/risk/collect`、`/device/report`），可以把它的上报字段逆出来对着补——但更快的做法是 hook 上报函数看它到底发了什么，然后按原样发。

## 八、服务端校验与"真假破解"判断

| 现象 | 含义 | 对策 |
|---|---|---|
| 改客户端后界面显示成功，但数据没变 | 服务端权威 | 只能打服务端或走业务漏洞，见下 |
| 改完只在本地有效，重启失效 | 有二次校验/云端配置 | 找出第二条校验（多在启动时拉配置） |
| 请求 200 但返回空/错误码 | 签名对但业务参数不对 | 对比真实请求逐字段 diff |
| 提示"数据异常"/风控码 | 触发风控 | 见第七节 |
| 换设备就失效 | 设备绑定 | 伪造设备 ID 或迁移绑定 |

要拿到**服务端才有的结果**时，现实路径只有三条：抓真实请求重放、找业务逻辑漏洞（越权/IDOR/参数污染）、或自建代理服务转发真机流量做中间人改包。别指望纯改客户端能造出服务端不认的数据。

## 九、工具清单

| 用途 | 工具 |
|---|---|
| 抓包 | mitmproxy、Charles、Burp Suite、tcpdump、Wireshark |
| Android 免改包 | objection、frida、r0capture（一把梭抓全 App 流量） |
| 证书/密钥 | openssl、keytool、jadx（找硬编码） |
| 反混淆流量 | protoc --decode_raw、msgpack、cyberchef |
| TLS 指纹 | curl_cffi、tls-client、JA3 计算脚本 |
| 自动化 | requests / httpx / aiohttp，UA 与 header 顺序照抄客户端 |

## 十、常见坑

| 坑 | 原因 | 解法 |
|---|---|---|
| 抓不到包 | 走了 QUIC 或 native 直连 | 关 QUIC；tcpdump 看端口；hook socket |
| 抓到但全加密 | body 层加密（非 TLS） | hook 加解密函数，抓明文 |
| 签名对了仍 403 | 少了 header 里的设备指纹 | 对比真实请求 header 全集 |
| 时间戳报错 | 设备时间与服务端差太多 | 用服务端时间（响应头 `Date`）校准 |
| 重放失败 | 有 nonce 去重 | 每次请求生成新 nonce，别复用 |
| gzip 解不开 | 双层压缩或 br | `Content-Encoding` 逐层解 |
| App 更新后签名全变 | 换了算法或加了新字段 | 重新跑 4.3 trace，别猜 |
---

> 作者：@assbl777　|　频道：@aits666
