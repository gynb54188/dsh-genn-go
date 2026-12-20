# 08 启动形态：VPN 网络层封包

> **适用版本**：VpnService API 21+；Android 8.0–16　**时效**：现行　**核对日期**：2026-12-05
> **前置条件**：用户授权 VPN（一次性弹窗）；无需 root

## 原理

`VpnService` 让 app 拿到一个 **tun 网卡**：所有命中路由的 IP 包都从 `ParcelFileDescriptor` 读出来，写回去就发出去。于是可以在**不改游戏、不注入**的前提下观察与改写网络流量。

限制很硬：tun 只到 IP 层，**TLS 之后的内容要另外解决**（进程内 hook 或中间人）。

## 1. 建立 tun

```java
public class TapVpn extends VpnService {
    private ParcelFileDescriptor tun;

    @Override public int onStartCommand(Intent i, int flags, int id) {
        Builder b = new Builder()
            .setSession("kb")
            .addAddress("10.8.0.2", 32)
            .addRoute("0.0.0.0", 0)          // 全量；生产建议只导目标 IP
            .addDnsServer("10.8.0.1")
            .setBlocking(true);
        if (Build.VERSION.SDK_INT >= 29) b.setMetered(false);
        tun = b.establish();
        new Thread(this::loop).start();
        return START_STICKY;
    }
}
```

| 参数 | 说明 |
|---|---|
| `addAddress` | tun 自身地址（虚拟） |
| `addRoute` | 哪些目标走 tun；只写目标 IP 段可减少开销 |
| `addDnsServer` | 拦截 DNS 可做域名级分流 |
| `setBlocking(true)` | 读阻塞，简化循环 |
| `allowFamily` | 需要 IPv6 时显式允许 |

## 2. 包处理循环

```java
private void loop() {
    FileInputStream in = new FileInputStream(tun.getFileDescriptor());
    FileOutputStream out = new FileOutputStream(tun.getFileDescriptor());
    byte[] buf = new byte[32767];
    while (running) {
        int n = in.read(buf);
        if (n <= 0) continue;
        IpPacket p = IpPacket.parse(buf, n);
        if (p == null) continue;
        // 1) 记录（协议、五元组、长度、时间）
        // 2) 按需改写（仅明文协议）
        // 3) 通过保护 socket 发出去
        out.write(p.bytes, 0, p.len);
    }
}
```

实际实现要自己维护 **TCP 状态机**（握手、序号、重传），这是 tun 方案最大的工程量。简化路线：

| 路线 | 工程量 | 适用 |
|---|---|---|
| 只做 UDP 转发 | 低 | 多数手游用 UDP（KCP/QUIC/自研） |
| UDP + TCP 完整栈 | 高 | 需要全协议 |
| 用现成库（tun2socks 类） | 中 | 直接复用 |

## 3. 拿到明文的三条路

| 路线 | 前提 | 说明 |
|---|---|---|
| 系统代理 + 用户证书 | 目标信任用户证书 | Android 7+ 多数 app 不信任 |
| 证书装系统区 | root | 覆盖面广（[core/10](../core/10-协议逆向与服务端权威.md) §2） |
| 进程内 hook SSL | 注入 | 最直接，明文在 `SSL_write/read` |

```c
// native 侧 hook（BoringSSL）
int (*orig_SSL_write)(SSL*, const void*, int);
int my_SSL_write(SSL *s, const void *buf, int n) { log_hex("TX", buf, n); return orig_SSL_write(s, buf, n); }
```

## 4. 能做什么

| 功能 | 可行性 | 说明 |
|---|---|---|
| 流量分析 | ✅ | 协议逆向第一步 |
| 明文改包 | ⚠️ | 需先解 TLS；改后要重算签名 |
| 延迟优化 | ⚠️ | 换线路/合并包，收益有限 |
| 加速器 | ✅ | 转发到更优节点（合规产品常见） |
| 断线重连欺骗 | ⚠️ | 需理解会话状态 |
| 透视类 | ❌ | 数据由服务端裁剪，网络层拿不到 |

## 5. 性能与稳定性

| 点 | 建议 |
|---|---|
| 缓冲区 | 32767（tun MTU 上限），太小会丢包 |
| 线程 | 读/写分线程，避免阻塞 |
| 分流 | 只导目标 IP，减少无关流量 |
| 保活 | 前台服务 + 通知，否则被系统杀 |
| 电量 | 全量转发耗电明显，长时间用要提示 |

## 6. 检测面

| 痕迹 | 检测 | 收敛 |
|---|---|---|
| VPN 存在 | `NetworkCapabilities.TRANSPORT_VPN`、`ConnectivityManager` | 无法隐藏，属固有特征 |
| 代理属性 | 系统代理、`http.proxyHost` | 生产期下线代理 |
| 证书异常 | 证书链校验 | 系统区证书 + 指纹一致 |
| 路由劫持 | 检查默认路由 | 只导特定网段 |

结论：VPN 路线**天然可被检测**，适合分析阶段与弱对抗产品，高对抗环境改用进程内 hook。

## 验收

- tun 建立后目标游戏能正常登录与对局（无断流）；
- 能抓到 ≥ 1 个游戏的 UDP 报文并解析出五元组；
- 全量转发时延增量 < 15ms；
- 退出后网络恢复正常（无残留路由）。

## 关联

- 协议分析 → [core/10](../core/10-协议逆向与服务端权威.md)
- 检测 → [core/04](../core/04-反检测与隐蔽工程.md)
- 模板 → `templates/10-vpn-hook`
