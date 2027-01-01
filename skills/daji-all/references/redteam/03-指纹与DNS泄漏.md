# 03 · 指纹与 DNS 泄漏

## 1. 出口确认（多源一致才算数）

```sh
curl -s -m5 https://ifconfig.me; echo
curl -s -m5 https://api.ipify.org; echo
curl -s -m5 https://ipinfo.io/ip; echo
# 期望：三个值完全相同且 == {{B_IP}}
# 失败判别：不一致 → 链路分流或被劫持，换一条链再复测
```

## 2. DNS 泄漏（最常见破绽）

**现象**：出口 IP 是代理的，但 DNS 请求从本地出去，目标侧权威 DNS 记到你的真实解析器 IP。

| 写法 | 谁解析域名 | 用法 |
|---|---|---|
| `socks5://` | 本地解析后连 IP | ❌ 打 Web 会泄漏 |
| `socks5h://` | 代理解析 | ✅ 必须用这个 |

```sh
export ALL_PROXY=socks5h://127.0.0.1:1080
dig +short example.com                      # 期望：走代理得到结果
python3 -c "import socket;print(socket.gethostbyname('whoami.cloudflare'))"
# proxychains 路线：proxy_dns 必须打开
```

DoH 兜底：
```sh
printf '[Resolve]\nDNS=https://1.1.1.1/dns-query\n' > /etc/systemd/resolved.conf
systemctl restart systemd-resolved
resolvectl status | grep -i 'DNS Server'     # 期望 1.1.1.1
```

## 3. IPv6（第二常见）

```sh
curl -6 -s -m5 https://api64.ipify.org; echo   # 期望失败（无 IPv6 出口）
sysctl -w net.ipv6.conf.all.disable_ipv6=1
sysctl -w net.ipv6.conf.default.disable_ipv6=1
```

## 4. 浏览器层

```
[ ] 时区     Intl.DateTimeFormat().resolvedOptions().timeZone  与出口国一致
[ ] 语言     navigator.language                                一致
[ ] WebRTC   chrome://webrtc-internals 不出现本地 IP          需要时在 B 上跑浏览器
[ ] 字体/Canvas/WebGL  一个身份一个 profile
[ ] 屏幕分辨率与窗口大小不过分独特
```

## 5. 应用层

```sh
# UA 与出口国匹配
curl -s -A "Mozilla/5.0 ... " -H 'Accept-Language: {{LANG}}' https://{{TARGET}}/
# 请求头顺序像浏览器（用 B 上真实浏览器或 curl-impersonate）
curl-impersonate-chrome https://{{TARGET}}/
```
判据：目标返回正常页而不是 403 / 验证码。

## 6. 元数据层

```sh
exiftool -all= shot.jpg       # 清 EXIF（GPS / 设备型号 / 时间）
convert shot.jpg -strip clean.jpg
```
上传文件名不带真实姓名、日期。

## 7. 时间层

```sh
timedatectl | grep 'Time zone'   # 期望 == 目标国
date -u                          # 记录用 UTC
```
操作集中时段固定；不同层的活动不挤在同一时间窗（同一时间线的多个异常会被串案）。

## 8. NTP（容易漏）

系统时间同步走 UDP 123，不经代理。要隐藏时区就不装 chrony 或改本地时钟偏移处理。

## 9. 一键自检

```sh
sh scripts/leakcheck.sh {{B_IP}}
# 期望：
# [OK] 出口一致 = {{B_IP}}
# [OK] IPv6 无回显
# [OK] 时区 = {{TARGET_TZ}}
# [OK] 代理变量含 socks5h
# 末行 leak=5/5 PASS
```

## 10. 失败判别表

| 现象 | 原因 | 处置 |
|---|---|---|
| 三源 IP 不一致 | 分流/劫持 | 换链 |
| 出口是 A 的 IP | 命令跑在 A | 用 `bssh.sh` |
| 出口是家宽 IP | 链掉线回落直连 | 重连链，复测通过再继续 |
| `curl -6` 有回显 | 代理只代 IPv4 | `disable_ipv6=1` |
| 目标 403 Cloudflare | B 的 IP 段被封 | B 上挂住宅代理 `socks5h://` |
| 时区不对 | 没设 TZ | `timedatectl set-timezone` |
