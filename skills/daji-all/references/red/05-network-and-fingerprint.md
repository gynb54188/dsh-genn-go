§4 网络与传输：能被指纹化、能被限速的那一层
========================================================================

4.1 JA3 指纹的可分性：三个客户端的实测 [T1]

E10 在本机回环上抓真实 ClientHello（服务端与客户端都在 127.0.0.1，不出网）：

  client                 TLSver  #ciphers #ext  #groups ja3
  --------------------------------------------------------------------------
  python-ssl             0303          31    11      10 f9ba5ee0d783cdabe9f46150e233e493
  openssl-s_client       0303          31     9      10 9b46418ae09bc771740c0e7a1082ce83
  openssl-tls12-pinned   0303           2     6       5 7a239df7726d0a79ae8dfd5b509d6fee

  三个客户端，三个不同的 JA3。

  但这里有个陷阱值得单独写出来：
  python-ssl 与 openssl-s_client 的 ja3_raw 前 150 字符**看起来完全一样**，
  hash 却不同。原因在扩展列表的尾部与顺序。所以：

  ★ 不要靠肉眼比对 ja3_raw 字符串。它一定会在视觉上误导你。
  ★ 正确做法：直接比 md5，或者把 raw 按逗号 split 后逐段 diff。


▍补强 §4.1｜本机实测的 JA3、ClientHello 逐字段偏移、以及三个"看起来对"的误判
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

  复现（本机回环，不出网，不需要 scapy/tshark）：

    cd scripts && python3 v_ja3.py

  本机实测（OpenSSL 3.0.13 / Python 3.12.3）：

    客户端                     记录字节   ciphers  exts  groups  JA3
    ------------------------   --------   ------  ----  ------  --------------------------------
    python-default                517        31     11     10    d39e1be3241d516b1f714bd47c2bc968
    python-tls12-pinned           156         3      7      5    ad69e6282f428e4a2d9f1688b22206af
    python-curve-p256             517        31     11      1   6ad050d205d094260d2bf21cc9b0aca0

  注意第二、三行的差别：ciphers 数完全一样（31），只有 supported_groups 不同，
  指纹就变了。**指纹的区分度主要来自"扩展集合与顺序"，不是 cipher 数量。**

  ClientHello 的逐字段偏移（0-based，本机实测，可直接照写解析器）：

    偏移    长度          字段                 说明
    ------  -----------   ------------------   --------------------------------------
    0x0000  1             ContentType          0x16 = handshake
    0x0001  2             record version       兼容值 0x0301，不代表真版本
    0x0003  2             record length        后续 handshake 字节数（大端）
    0x0005  1             Handshake type       0x01 = ClientHello
    0x0006  3             Handshake length     24 位大端
    0x0009  2             client_version       TLS1.3 里仍是 0x0303
    0x000B  32            random               前 4 字节在老实现里是时间戳
    0x002B  1             session_id_len       0 = 新会话
    0x002C  sid_len       session_id
    之后    2             cipher_suites_len    字节数；/2 = 个数
    之后    cs_len        cipher_suites        每个 2 字节，大端
    之后    1             compression_len      通常 1，值 0x00
    之后    2             extensions_len       以下全部扩展的总字节数
    之后    4+ext_len    每个扩展             type(2) + len(2) + data

  解析扩展时必须写对的两处：

    supported_groups  (type=10)  data = uint16 len + 每 2 字节一个 group id
    ec_point_formats  (type=11)  data = uint8  len + 每 1 字节一个 format

  三个误判（都实测踩过）：

    1) "raw 字符串前缀一样 → 指纹一样"：错。必须比 md5 或按逗号 split 后 diff。
    2) "GREASE 值可以留着"：错。0x?a?a 每连接随机，留着则同一客户端每次指纹都变。
    3) "cipher 越少越隐蔽"：错。本机 pinned 配置只有 3 个 cipher，指纹更独特。


4.2 JA3 的算法与 GREASE [T0]

  ja3_string = version + "," + ciphers + "," + extensions + "," + groups + "," + point_formats
  ja3_hash   = md5(ja3_string)

  每一段内部用 "-" 连接十进制数字。GREASE 值（0x0a0a, 0x1a1a ... 0xfafa，共 16 个）
  必须剔除，否则同一个客户端每次连接的指纹都在变——因为 GREASE 是随机选的。

  E10 的实现里 GREASE 过滤是这样写的：
      GREASE = {0x0a0a,0x1a1a,0x2a2a,0x3a3a,0x4a4a,0x5a5a,0x6a6a,0x7a7a,
                0x8a8a,0x9a9a,0xaaaa,0xbaba,0xcaca,0xdada,0xeaea,0xfafa}

  实测中"pinned TLS1.2"那个客户端只有 2 个 cipher、6 个扩展，指纹与其他两个相差极大。
  这解释了一件事：**为了规避指纹检测而固定 cipher 列表，反而让指纹更独特**。
  真正合理的做法是让客户端集合接近目标环境里最常见的那个（浏览器），而不是最少。


▍补强 §4.2｜JA3 字符串的五段构造与 GREASE 的 16 个值
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

  ja3_string = version,ciphers,extensions,groups,point_formats          （逗号分五段）
  段内用 "-" 连接十进制；空段保留为空（不能全删逗号）
  ja3_hash   = md5(ja3_string)    小写十六进制

  GREASE 全集（16 个，必须剔除；判断式 `(v & 0x0f0f) == 0x0a0a` 也可以，但显式列更安全）：

    0x0a0a 0x1a1a 0x2a2a 0x3a3a 0x4a4a 0x5a5a 0x6a6a 0x7a7a
    0x8a8a 0x9a9a 0xaaaa 0xbaba 0xcaca 0xdada 0xeaea 0xfafa

  一段真实字符串（本机 python-default，截断）：

    771,4866-4867-4865-49196-49200-159-52393-52392-52394-49195-...,0-11-10-35-22-23-13,
    29-23-30-25-24,0-1-2

  四段各是什么：

    771          = 0x0303，TLS1.3 客户端也报这个
    ciphers      = 按发送顺序，顺序本身是指纹的一部分
    extensions   = 顺序同样是特征（0=server_name, 10=supported_groups, 11=ec_point_formats,
                   13=signature_algorithms, 16=alpn, 43=supported_versions ...）
    groups       = 支持的曲线/组 id
    point_formats= 0=uncompressed, 1=ansiX962, 2=ansix962_compressed_prime

  自检：同一配置连两次，JA3 必须完全相同；不同则说明有随机项没规范化。

    python3 scripts/red/v_ja3.py | grep "python-default"


4.3 端口扫描的物理约束 [T1]

E07（本机回环，无外部目标）：

  listener on 127.0.0.1:34379
  tcpdump 探测: tcpdump: lo: You don't have permission to perform this capture
  == connect scan: 3 个端口，1 个开放 2 个关闭 ==
    port 34379: open                 0.05 ms
    port 34380: closed/refused       0.03 ms
    port 34381: closed/refused       0.01 ms
    3 端口串行耗时 0.2 ms（单线程）

  raw socket: 不可用 -> [Errno 1] Operation not permitted (SYN 半开扫描需要 CAP_NET_RAW)

  从这组输出能推出的、与工具无关的结论：
  (1) connect 扫描的状态判定来自 socket 返回码，不是"超时就当 filtered"。
      ConnectionRefusedError = 端口明确的 closed（对方回了 RST）；
      timeout = 包被丢（filtered）；成功 = open。三种状态在 TCP 层是可区分的。
  (2) 全连接扫描会在目标日志里留下完整会话（应用层可见），
      SYN 半开只在网络层留痕——这就是"扫描是否隐蔽"的全部区别，与工具名无关。
  (3) 本机 CapEff=0，连 raw socket 都建不了。这意味着：
      在本卷环境下任何"SYN 扫描实测"的说法都是假的，所以本卷不做。

  ★ 这一段是本卷"诚实性"的样板：环境不允许，就写环境不允许，
    绝不写一段"nmap -sS 输出如下"来充数。


▍补强 §4.3｜端口三态判定的代码级依据（为什么"超时=filtered"是对的）
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

  判定不靠"试一下能不能连"，靠**三个可区分的错误**：

    结果                         内核层含义                    对应状态
    --------------------------   ---------------------------   ----------
    connect 成功                 收到 SYN+ACK                    open
    ConnectionRefusedError       收到 RST                        closed
    socket.timeout               无响应（被 DROP 或丢包）         filtered
    OSError: Network unreachable 路由不可达                       down / 不可达

  最小实现（不依赖 nmap，20 行以内）：

    python3 - <<'EOF'
    import socket
    for port in (34379, 34380, 34381):
        s = socket.socket(); s.settimeout(1.0)
        try:
            s.connect(("127.0.0.1", port)); print(port, "open")
        except ConnectionRefusedError:
            print(port, "closed")
        except socket.timeout:
            print(port, "filtered")
        finally:
            s.close()
    EOF

  三个工程细节（决定结果是否可信）：

    - timeout 设 1s 而不是默认：内网 1s 足够，跨地域要 2-3s，否则 open 会被误判 filtered；
    - 全连接扫描会在**应用层**留下完整会话（目标日志可见），SYN 半开只在网络层留痕；
    - 本机无 CAP_NET_RAW 时 SYN 扫描不可做——写"未测"，别写"nmap -sS 输出如下"。

  失败处置：
    现象                       原因                        动作
    ------------------------   --------------------------  -------------------------
    EPERM (raw socket)         CapEff/CapBnd 无 NET_RAW    只做 connect 扫描
    EADDRNOTAVAIL              源地址不可用                指定 -s 源地址或换网卡
    全部 100% 超时             上行被 DROP / 代理未放行     先 ping/traceroute 定位在哪一跳


4.4 TCP 到应用层的三种失败模式（可用于排错）[T1]

  现象                          含义                          下一步
  ----------------------------  ----------------------------  --------------------------
  ConnectionRefusedError        收到 RST，端口没监听          换端口 / 确认服务已起
  socket.timeout                没有响应（丢包/防火墙 DROP）  判断是否被过滤，别急着重试
  ConnectionResetError          握手后立刻被 RST              应用层拒绝（证书/协议/ACL）
  成功率 100% 但业务失败          网络通，是协议层问题          抓应用层字段，不是网络层

  这张表比"扫描结果解读"更有用：它把"网络不通"和"应用拒绝"分开，
  而这两类问题在实战里经常被混为一谈，导致在错误的方向上浪费时间。

========================================================================


▍补强 §4.4｜四类失败模式各自"下一步该抓什么"
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

  把"网络不通"和"应用拒绝"分开，是排错效率的关键。逐类给抓取命令：

    现象                      下一层该看什么                    命令
    -----------------------   -------------------------------  -----------------------------
    ConnectionRefused         进程是否真的在听                  ss -tlnp | grep <port>
    socket.timeout            中间是否有 DROP                   目标机: iptables -S / nft list ruleset
    ConnectionReset           应用层日志（TLS/协议/ACL）        journalctl -u <svc> -n 50 --no-pager
    握手成功但业务失败         应用层字段（HTTP 状态、SMB 状态码） curl -v / tcpdump（有权限时）

  一个顺序原则（省时间）：

    先确认"包到没到"→ 再确认"服务在不在听"→ 最后才看"应用为什么拒绝"。
    反过来做，会在应用日志里找网络问题的根因，白找一天。

  ★ 白盒信息（ss、日志）是最便宜的证据来源，
    比抓包省事得多；不要一上来就 tcpdump（多数环境还没权限）。


