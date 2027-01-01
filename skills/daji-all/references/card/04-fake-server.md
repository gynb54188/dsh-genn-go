# 04 伪造验证服务器

目标：让客户端以为自己在跟官方对话。**这条路最保值**——客户端升级不用重新打补丁。

## 一、先把真实流量拿到手

### 情况 A：程序自己发（socket/curl 子进程）

```bash
# 最省事：strace 看 execve 和 connect
su -c 'strace -f -e trace=execve,connect,sendto,recvfrom ./样本 2>&1 | tee /tmp/trace.txt'
```

如果它是 `execl("/system/bin/curl", "curl", "--insecure", "-d", "...", "https://xxx")`，**参数全在 trace 里**，连请求体都不用抓。

### 情况 B：抓包

```bash
# 1) 透明代理（推荐，不用改客户端）
mitmdump -p 8080 --mode transparent --ssl-insecure -w /tmp/flow.mitm

# 2) 把流量导进去（手机 root）
su -c 'iptables -t nat -A OUTPUT -p tcp --dport 80 -j REDIRECT --to-ports 8080'
su -c 'iptables -t nat -A OUTPUT -p tcp --dport 443 -j REDIRECT --to-ports 8080'

# 3) 看明文
mitmproxy -r /tmp/flow.mitm --set console_focus_follow=true
```

`curl --insecure` / `CURLOPT_SSL_VERIFYPEER=0` 的程序**不校验证书**，自签证书直接通。只有 pinning 的才需要额外处理（见 07）。

### 情况 C：只有二进制，没设备

直接读代码里的 URL 和字段名，构造一个"最可能"的请求打过去，看返回结构。字段名从字符串表拿：`code/msg/token/time/use_time/amount/recharge/key/sign`。

## 二、拿响应结构

把抓到的请求和响应各存一份：

```bash
# 从 mitm 导出
mitmdump -nr /tmp/flow.mitm --set flow_detail=3 2>&1 | tee /tmp/dump.txt
grep -E 'POST|GET|<<|>>' /tmp/dump.txt | head -50
```

常见返回形态：

```json
{"code":1,"msg":"验证成功","token":"xxxx","time":1234567890,"use_time":3600}
{"status":"ok","data":{"expire":"2027-01-01 00:00:00"}}
code=1&msg=ok&token=xxx
```

**关键**：找到客户端**真正用来判断的那一个字段**。别把所有字段都伪造一遍，只要那个。

## 三、指到本地

### Android（root）

```bash
# 方式 1：改 hosts（推荐，最稳）
su -c 'cp /system/etc/hosts /data/local/tmp/hosts.bak'
su -c 'echo "127.0.0.1 w.t3yanzheng.com" >> /system/etc/hosts'
su -c 'echo "127.0.0.1 w2.t3yanzheng.com" >> /system/etc/hosts'

# 方式 2：Magisk 模块形式的 hosts（重启保留，system 分区不可写时用）
mkdir -p /data/adb/modules/hostfix/system/etc
echo "127.0.0.1 w.t3yanzheng.com" > /data/adb/modules/hostfix/system/etc/hosts
touch /data/adb/modules/hostfix/auto_mount
```

### 只改 hosts 不够时：iptables 兜底

```bash
su -c 'iptables -t nat -A OUTPUT -p tcp --dport 443 -j DNAT --to-destination 127.0.0.1:8443'
```

## 四、起假服务器

```bash
python3 scripts/card/fake_auth_server.py --port 443 --certfull /tmp/full.pem --log /tmp/auth.log
```

脚本行为：
- 任何 POST/GET 都返回配置的成功包
- 把请求完整写入日志（用于还原协议、观察它每次带什么字段）
- 支持 `--response-json` 指定返回体

**HTTP 而不是 HTTPS 的情况**：直接 `--port 80`。

**HTTPS 自签**（客户端校验会失败时）：

```bash
openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem -days 3650 \
  -subj "/CN=w.t3yanzheng.com"
cat cert.pem key.pem > /tmp/full.pem
```

Android 7+ 用户证书不被系统信任，两种解法：

1. 把 cert.pem 装进系统证书目录（root）：
```bash
su -c 'cp cert.pem /system/etc/security/cacerts/$(openssl x509 -inform PEM -subject_hash_old -in cert.pem | head -1).0'
su -c 'chmod 644 /system/etc/security/cacerts/*'
```
2. 直接 patch 客户端的 pinning 校验（见 07）

## 五、响应字段模板

拿到结构后照抄，只改值：

```json
// 布尔型
{"code": 1, "msg": "ok"}

// 带时长
{"code": 1, "msg": "ok", "token": "deadbeef", "use_time": 99999999}

// 带到期时间（注意格式，常见 "%Y-%m-%d %H:%M:%S" 或 "%Y%m%d%H%M"）
{"code": 1, "expire": "2099-12-31 23:59:59", "amount": 99999}

// 带签名（如果客户端校验 sign，必须同时还原算法）
{"code": 1, "msg": "ok", "sign": "<按算法算出来的>"}
```

**出现 `sign` 怎么办**：sign 一定是 `md5/sha1/sha256(排序后的参数 + 密钥)` 之类。在二进制里搜 `md5`、`sha256`、`hmac`，或者搜 32/40/64 长度的十六进制常量当密钥；也可以在客户端算完后 hook 拿到。**先 hook 到一次真实 sign，再看它跟哪些字段一起变**，比逆算法快。

## 六、验证

```bash
# 客户端跑起来后看日志有没有打到本地
tail -f /tmp/auth.log
```

日志里出现请求 ⇒ hosts/iptables 生效。
功能正常 ⇒ 协议伪造成功。
功能异常但日志有记录 ⇒ 响应字段不匹配，逐个字段比。

## 七、踩坑

1. **域名带多个备用**（`w2/w3/w4/w5`），全都要写进 hosts，否则它一换域名就废
2. **端口固定 443**，本地起服务需要 root 才能绑 <1024
3. **它可能有 GET 的健康检查**，先回同样结构
4. **请求带时间戳/nonce**，服务端若校验时效，假服务器必须无视
5. **返回 gzip**：如果客户端带 `Accept-Encoding: gzip`，假服务器要么真压，要么去掉这个头
