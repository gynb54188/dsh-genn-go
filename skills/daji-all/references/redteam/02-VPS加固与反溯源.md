# 02 · VPS 加固与反溯源

目标：**目标只看到 B；你唯一要守的秘密是「A 的登录日志里没有你的真 IP」。**

## 1. A 门卫机（一次贴完）

```sh
# ① 只留密钥、关密码、关 root
sed -i -E 's/^#?PermitRootLogin.*/PermitRootLogin no/;
s/^#?PasswordAuthentication.*/PasswordAuthentication no/;
s/^#?KbdInteractiveAuthentication.*/KbdInteractiveAuthentication no/;
s/^#?PermitEmptyPasswords.*/PermitEmptyPasswords no/' /etc/ssh/sshd_config
sshd -t && systemctl reload sshd
# 期望：grep -E 'PasswordAuthentication|PermitRootLogin' /etc/ssh/sshd_config → 全 no

# ② 清登录来源：sshd 的 AUTH 日志丢 /dev/null
ln -sf /dev/null /var/log/auth.log
printf ':programname, isequal, "sshd" stop\n' > /etc/rsyslog.d/99-kill-auth.conf
systemctl restart rsyslog
# 期望：wc -c /var/log/auth.log → 0

# ③ 出站白名单：A 只许连 B 的 22
ufw default deny outgoing
ufw allow out to {{B_IP}} port 22 proto tcp
ufw allow out to any port 53 proto udp
ufw enable
ufw status verbose      # 期望 Default: deny (outgoing)

# ④ 关 IPv6（代理只代 IPv4 时它直连泄漏）
sysctl -w net.ipv6.conf.all.disable_ipv6=1
sysctl -w net.ipv6.conf.default.disable_ipv6=1
echo 'net.ipv6.conf.all.disable_ipv6=1' >> /etc/sysctl.conf

# ⑤ 时区与目标国一致
timedatectl set-timezone {{TARGET_TZ}}

# ⑥ 改端口 + 装 fail2ban（可选，改端口后记得同步 ssh 配置与 ufw）
sed -i -E 's/^#?Port .*/Port {{SSH_PORT}}/' /etc/ssh/sshd_config
ufw allow {{SSH_PORT}}/tcp && systemctl reload sshd
apt-get install -y fail2ban && systemctl enable --now fail2ban
```

## 2. B 执行机

```sh
ufw default deny incoming
ufw allow from {{A_IP}} to any port 22 proto tcp
ufw enable
sed -i -E 's/^#?PermitRootLogin.*/PermitRootLogin no/;s/^#?PasswordAuthentication.*/PasswordAuthentication no/' /etc/ssh/sshd_config
systemctl reload sshd
timedatectl set-timezone {{TARGET_TZ}}
# DNS 走 DoH，防从 A 的解析器泄漏
printf '[Resolve]\nDNS=https://1.1.1.1/dns-query\n' > /etc/systemd/resolved.conf
systemctl restart systemd-resolved
# 验证：从别处 nc -vz {{B_IP}} 22 应超时
```

## 3. 一键脚本

```sh
sh scripts/gate.sh a {{B_IP}} {{TARGET_TZ}}    # 在 A 上
sh scripts/gate.sh b {{A_IP}} {{TARGET_TZ}}    # 在 B 上
# 期望末行：GATE a PASS / GATE b PASS
```

## 4. 本地侧纪律（结构性 kill-switch）

```sh
# 本地不装扫描工具，一切经 bssh.sh 走 B
which nmap curl sqlmap 2>/dev/null | wc -l      # 期望 0（或别用它们）
sh scripts/bssh.sh 'curl -s https://ifconfig.me; echo'   # 期望 {{B_IP}}
```

判据：本地「想直连也直连不了」= 掉链时不会静默回落直连。

## 5. 身份与付款隔离（第 5 层）

| 项 | 要求 |
|---|---|
| 邮箱 | A、B 用不同邮箱，不同平台 |
| 付款 | 不同卡／不同渠道，不加同一个账单地址 |
| 浏览器 profile | 一个身份一个 profile，不共用 cookie |
| IP 段 | A、B 不同段，尽量不同商家／不同机房 |
| 主机名 | 改成普通命名，不留 `kali`／`pentest` 字样 |

```sh
hostnamectl set-hostname {{HOSTNAME}}
```

## 6. 痕迹清理（作业后）

```sh
# A/B 上都做
history -c; rm -f ~/.bash_history
: > /var/log/auth.log 2>/dev/null
rm -rf /tmp/{{WORKDIR}}
# 上传文件保留时间戳对齐（如有）
touch -r /etc/hosts {{FILE}}
```
判据：`history | wc -l` → 0。

## 7. 判据与失败判别

| 检查 | 期望 | 失败处置 |
|---|---|---|
| `ufw status verbose` 出站 | `deny (outgoing)` | 重跑 §1 ③ |
| `grep PasswordAuthentication` | `no` | `systemctl reload sshd` 没跑 → 重跑 |
| 别处 `nc -vz {{B_IP}} 22` | 超时 | ufw 未 enable 或规则 顺序错 |
| A 上 `last -i` | 只有匿名出口 IP | 入口没走 VPN／Tor／代理 |
| `wc -c /var/log/auth.log` | `0` | rsyslog 规则没生效 → 重启 rsyslog |
| `curl -6 https://api64.ipify.org` | 失败 | 重跑 §1 ④ |
