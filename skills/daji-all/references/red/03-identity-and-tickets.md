§2 身份与票据：能被数学验证的那一层
========================================================================

这一章回答一个问题：Kerberoasting / NTLM relay / 黄金票据这些"技法"，
剥掉工具外壳之后，剩下的数学前提到底是什么。
所有结论都能用 Python 标准库重算，不需要任何红队工具。

2.1 NTLM 凭据的生成链 [T0/T1]

协议链：
  password --(UTF-16LE)--> bytes --(MD4)--> NT hash --(HMAC-MD5)--> response

E01 实测（纯 Python 实现 MD4，无第三方库）：

  == E01 MD4 vs RFC 1320 A.5 ==
  PASS md4('')                          = 31d6cfe0d16ae931b73c59d7e0c089c0
  PASS md4('a')                         = bde52cb31de33e46245e05fbdbd6fb24
  PASS md4('abc')                       = a448017aaf21d8525fc10ae87aa6729d
  PASS md4('message digest')            = d9130a8164549fe818874806e1c7014b
  PASS md4('abcdefghijklmnopqrstuvwxyz')= d79e1c308aa5bbcdeea8ed63df412da9
  PASS md4('ABCDEFG...0123456789')      = 043f8582f241db351ce627e153e7f0e4
  PASS md4('1234567890'*8)              = e33b4ddc9c38f2199c3e7b164fcc0536
  RESULT 7/7 vectors matched

  == E02 NTLM hash = MD4(UTF-16LE(password)) ==
  PASS NTLM('')         = 31D6CFE0D16AE931B73C59D7E0C089C0
  PASS NTLM('password') = 8846F7EAEE8FB117AD06BDD830B7586C
       NTLM('Passw0rd1234')  = 20ABAF1F733B7E8C19F766292A10340B
       NTLM('Passw0rd12345') = BCB3CD5313F9537196A11FDB9FAD2AC9

  注意第一条：MD4("") 与 NTLM("") 是同一个值。这不是巧合——空密码的 NT hash
  就是 MD4 的空串摘要，所以 RFC 1320 的官方向量同时也验证了 NTLM 的边界情况。

可核验方式：
  1) 抄出 RFC 1320 第 1054-1070 行的 7 个向量，跑任意 MD4 实现，必须逐字节一致。
  2) 用 openssl dgst -md4（若 OpenSSL 启用了 legacy provider）交叉验证。
  3) NT hash 的大小写：工具输出习惯大写，实际是 16 字节二进制，比较时先统一。

实践含义（T1 推导）：
  - NT hash 与 LM hash 的区别不是"算法不同"，而是 LM 把口令切成 7 字节两段、
    全大写、DES 加密固定串。长度 14 是这一切的产物，不是口令策略建议。
  - NT hash 没有 salt。这意味着同一个口令在任何域、任何机器上的 NT hash 完全相同，
    所以"撞库"在 NTLM 世界里是免费的：一个 precomputed 表可跨域复用。
  - 口令长度到 15 位以上时，MD4 的分组处理引入第二个 block，但没有改变"无 salt"这一点。


▍补强 §2.1｜整条链的三条命令、四个偏移、五个错法
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

  复现（一条命令跑完全部官方向量）：

    cd scripts && python3 v_crypto.py
    → "RESULT 7/7 vectors matched" / "31 项检查, 0 项失败"

  链上每一步的**字节级**细节：

    password "Passw0rd1234"
      ↓ 编码 UTF-16LE（每个字符 2 字节，低位在前，无 BOM）
        41 00 73 00 73 00 77 00 30 00 72 00 64 00 31 00 32 00 33 00 34 00   = 22 字节
      ↓ MD4（RFC 1320）：0x80 追加 + 补 0 到 56 + 末尾 8 字节 = 比特数(176 = 0xB0)
      ↓ 输出 16 字节（内部 4 个 LE32 拼成）
        20 ab af 1f 73 3b 7e 8c 19 f7 66 29 2a 10 34 0b
      ↓ HMAC-MD5(K, challenge||...) → response（NTLMv1/NTLMv2 分叉点）

  四个必须记的偏移：
    0x00      明文起点（UTF-16LE 逐字符）
    len*2     0x80 填充字节的位置（注意是 2 倍字符数之后）
    末尾 -8   比特长度字段（LE64）：字符数 × 2 × 8 = 字符数 × 16
    最后 16   摘要（4 个 LE32 顺序输出，不是 BE）

  五种最常见的错法（每一种都实测会得到不同的 hash）：

    错法                        结果特征                     正确做法
    -------------------------   ---------------------------  -----------------------
    用 UTF-8 编码               长度不对，hash 全错          encode('utf-16-le')
    用 UTF-16 带 BOM            多出 FF FE 两字节，hash 错   utf-16-le 不带 BOM
    先转大写（LM 思维）         与 LM 混为一谈               NT hash 大小写敏感
    比特长度写成字节长度         短口令可能碰巧对，超过 55B 必错  末尾写 bitlen
    比较时大小写不统一           十六进制串直接 !=            统一 .lower() 再比

  自检命令（不依赖任何红队工具）：

    python3 -c "import sys;sys.path.insert(0,'scripts');from v_crypto import nt_hash;print(nt_hash('password').hex().upper())"
    → 8846F7EAEE8FB117AD06BDD830B7586C

  ★ 一句话记住：**NT hash 的输入是"UTF-16LE 的字符串"，不是"口令的哈希"。**
    这个"编码"步骤占所有自研实现 bug 的一半。


2.2 Kerberos etype 23（RC4-HMAC）的完整结构 [T0/T1]

RFC 4757 给出的伪代码，逐行翻成可执行代码后：

  K1 = HMAC_MD5(K, little_endian_4byte(usage))
  K2 = K1
  checksum = HMAC_MD5(K2, confounder || plaintext)
  K3 = HMAC_MD5(K1, checksum)
  RC4(K3): 先加密 confounder(8B)，再用同一条 keystream 继续加密 plaintext

E03 实测：

  == E03 RC4 vs RFC 6229 ==
  PASS key=0102030405       ks[0:16]=b2396305f03dc027ccc3524a0a1118a8
  PASS key=ebb46227c6cc8b37 ks[0:16]=720c94b63edf44e131d950ca211a5a30

  == E04 RC4-HMAC (etype 23) round-trip ==
  ciphertext len = 78  header(checksum16+confounder8) = 8b600cf4...
  round-trip  : PASS
  tamper test : PASS (翻转 1 bit 即触发 CHECKSUM ERROR)
  wrong usage : CHECKSUM ERROR（usage 参与 K1 派生）

  三个必须记住的点（都来自实测，不是转述）：
  (1) 头部是 16 字节 checksum + 8 字节 confounder，共 24 字节。任何"密文长度对不上"
      的排错，先减去 24。
  (2) confounder 与 data 用的是**同一条 RC4 keystream**（连续调用，不重置）。
      实现里如果两个 RC4 各自初始化，解密出来是乱码但长度正确——这是最常见的自研实现 bug。
  (3) usage 号参与 K1 派生。AS-REQ 的 PA-ENC-TIMESTAMP 是 2，TGS-REP 的
      EncTicketPart 也是 2，而 KRB-PRIV/KRB-CRED 各有自己的值。usage 错 → checksum 必然错。


▍补强 §2.2｜密文布局、K1/K2/K3 实测值、usage 表勘误
  [T1] 本节命令与其输出均在本机执行过（2026-11-15；Python 3.12.3 / OpenSSL 3.0.13 / gcc 13.3.0）

  密文布局（etype 23，字节偏移，全部 0-based）：

    偏移    长度   字段        取值来源
    -----   ----   ---------   ------------------------------------------
    0x00     16    Checksum    HMAC-MD5(K2, confounder || plaintext)
    0x10      8    Confounder  随机；与明文共用同一条 RC4 keystream
    0x18      3+N  Ciphertext  RC4(K3, confounder||plaintext) 从第 8 字节开始

    总长 = 24 + len(plaintext)。任何"密文长度对不上"的排错，先减 24。

  K 派生（RFC 4757 §3，逐行可算）：

    K1 = HMAC-MD5(K, LE32(usage))      # usage 是 4 字节小端，不是 ASCII
    K2 = K1
    checksum = HMAC-MD5(K2, confounder || plaintext)
    K3 = HMAC-MD5(K1, checksum)
    ciphertext = RC4(K3, confounder || plaintext)[8:]

  用手上的真实值对一遍（明文 "20261115025500Z"，confounder = 11×8）：

    K (NT hash of Passw0rd1234) = 20abaf1f733b7e8c19f766292a10340b
    usage=1 → K1 = 562f247e258eecb6553481a1f5505511
    usage=2 → K1 = e1d2990d85f16b3aaec2a7f83699e9e3
    usage=3 → K1 = 7c3909e921e376c8e9a26e2a7e202558
    usage=2 时：checksum = 0aacabf75da194aadbc227cbadee86f2
               ciphertext(15B) = f5440e03a9f74c9c9d38019697bc07
               K3 = 777eb0d77bdb6bdbf36ee19c75d50429

  要点：**usage 一变，K1 全变，checksum 必然不匹配。**这不是"元数据"，是密钥材料。

  ★ 勘误（按 RFC 4120 §7.5.1，rfc4120.txt 第 5921-5990 行逐条核对）：
    原文这里写"AS-REQ 的 PA-ENC-TIMESTAMP 是 2"，是把 **padata-type=2** 与
    **key usage=1** 混了。规范里的对照是：

      key usage 1  = AS-REQ PA-ENC-TIMESTAMP padata（客户端密钥）
      key usage 2  = AS-REP Ticket / TGS-REP Ticket（服务密钥）
      key usage 3  = AS-REP encrypted part（客户端密钥）
      key usage 4/5= TGS-REQ AuthorizationData
      key usage 7  = TGS-REQ PA-TGS-REQ Authenticator
      key usage 8/9= TGS-REP encrypted part
      key usage 11 = AP-REQ Authenticator
      key usage 13/14 = KRB-PRIV / KRB-CRED

    "usage 必须对"这个结论不变，只是号要按消息类型查表，不能记成 2。

  校验命令：

    python3 scripts/red/v_crypto.py | sed -n '/E04/,/E05/p'
    → 三行 "usage= 2/3/9 round-trip PASS" + 篡改检出 + wrong usage 检出


2.3 etype 18（AES256-CTS-HMAC-SHA1-96）的两个坑 [T0/T1]

E07 实测：

  == E07a PBKDF2-HMAC-SHA1 vs RFC 3962 Appendix B ==
  PASS iter=    1 dkLen=16 cdedb5281bb2f801565a1122b2563515
  PASS iter=    2 dkLen=16 01dbee7f4a9e243e988b62c73cda935d
  PASS iter= 1200 dkLen=16 5c08eb61fdf71e4e4ec3cf6ba1f5512b
  PASS iter= 1200 dkLen=32 5c08eb61fdf71e4e4ec3cf6ba1f5512b a7e52ddbc5e5142f708a31e2e62b1e13
  PASS iter= 1200 dkLen=16 139c30c0966bc32ba55fdbf212530ac9
  PASS iter= 1200 dkLen=16 9ccad6d468770cd51b10e6a68721be61
  RESULT 6/6 vectors matched

  == E07b AES-CTS: OpenSSL(CS1) 输出 vs RFC 3962 ==
  L=17 r= 1 cs1=97c6353568f2bf8cb4d8a580362da7ff7f
          cs3=c6353568f2bf8cb4d8a580362da7ff7f97 PASS
  L=31 r=15 cs1=97687268d6ecccc0c07b25e25ecfe5fc00783e0efdb2c1d445d4c8eff7ed22
          cs3=fc00783e0efdb2c1d445d4c8eff7ed22 97687268d6ecccc0c07b25e25ecfe5
          （RFC 输出前 16 字节 fc00783e0efdb2c1d445d4c8eff7ed22 完全一致）

坑 1：CS1 与 CS3 的布局差
  OpenSSL 的 -aes-128-cbc-cts 默认输出 CS1（NIST 风格）：把"最后 r 字节"放在最前面。
  Kerberos 用 CS3：把同样的 r 字节放在最后面。
  两者只差一次旋转，但如果直接拿 OpenSSL 的输出去比对 Kerberos 密文，
  会看到"前面一段相同、整体错位"，很容易误判成"密钥错了"。

  实测规则（可代码化）：
      cs1 = openssl_enc(data)
      r = len(data) % 16
      cs3 = cs1[r:] + cs1[:r] if r else cs1

  64 个长度（17..80）全部往返正确，见 E07c 输出 "RESULT 64/64"。

坑 2：string2key 的参数
  etype 18 的密钥不是"口令的哈希"，而是：
      salt = realm || principal（UTF-8 拼接，无分隔符）
      key  = PBKDF2-HMAC-SHA1(password, salt, iterations=4096, dkLen=32)

  E07d 实测：
      salt = CORP.LOCALsvc_sql
      etype18 key = f45be2bb2d66bab3cedebbee9058a37e6d8f9b3386c74b7d316c8d5d883bc9dd

  注意 salt 里没有 "@" 也没有 "."，就是域名 + 账号名的裸拼接。写错一个字符，
  离线破解的 hash 就永远对不上，而工具通常不会告诉你"你的 salt 错了"。


▍补强 §2.3｜PBKDF2 参数、CS1/CS3 的旋转公式与实测量
  [T1] 本节命令与其输出均在本机执行过（2026-11-15；Python 3.12.3 / OpenSSL 3.0.13 / gcc 13.3.0）

  string2key 的四个参数，错一个就永远对不上：

    参数        取值                          常见错法
    ---------   ----------------------------  ----------------------------
    password    UTF-8 编码的口令              UTF-16（Windows 习惯）→ 全错
    salt        realm || principal（裸拼）    加 @ 或 . → 全错
    iterations  4096                          写成 1 或 1200（那是测试向量）
    dkLen       32（etype 18）/ 16（etype 17） 固定 32 → etype 17 长度不符

  盐的字节布局（一个真实例子）：

    realm = "CORP.LOCAL"，principal = "svc_sql"
    salt  = "CORP.LOCALsvc_sql"              （11 + 7 = 18 字节）
    hex   = 43 4f 52 50 2e 4c 4f 43 41 4c 73 76 63 5f 73 71 6c

  复现：

    python3 scripts/red/v_crypto.py | sed -n '/E07/,/汇总/p'
    → salt hex 与 etype18 key 两行，可与自己的实现逐字节比

  CS1 ↔ CS3 的旋转（这是"前面一段对、后面错位"的唯一原因）：

    r   = len(ciphertext) % 16
    CS1 = openssl enc -aes-128-cbc-cts 的输出（NIST 风格，末段在前）
    CS3 = CS1[r:] + CS1[:r]      （Kerberos 风格，末段在后）

  实测样例（明文 "I would like the "，17 字节 → r=1）：

    openssl 输出 CS1 = 97c6353568f2bf8cb4d8a580362da7ff7f
    旋转得到 CS3     = c6353568f2bf8cb4d8a580362da7ff7f97
    与 RFC 3962 的 33 字节向量同一段前 16 字节完全一致（E06）

  完整验证：

    export OPENSSL_CONF=/dev/null
    printf 'I would like the ' | openssl enc -aes-128-cbc-cts \
      -K 636869636b656e207465726979616b69 \
      -iv 00000000000000000000000000000000 -nopad | xxd -p
    → 97c6353568f2bf8cb4d8a580362da7ff7f

    python3 scripts/red/v_crypto.py | sed -n '/E06/,/E07/p'
    → "RESULT 6/6 CTS 检查通过" + "RESULT 64/64 lengths round-trip"

  ★ 三个边界（都会让"看起来实现对了"变成"其实错"）：
    1) r == 0（长度为 16 的整数倍）时 RFC 3962 仍要求交换最后两块——不能直接退化成 CBC；
    2) 17..80 全长度往返只能证明自洽，证明不了与标准一致，必须叠加官方向量；
    3) 自实现与 openssl 的差是"布局"而非"算法"，比错方向会白改一天。


2.4 票据容器的构造：黄金票据到底伪造了什么 [T1]

E05 实测（用 etype 23 加密一个手写 DER 的 EncTicketPart）：

  fake EncTicketPart DER len = 77
  DER head = 304ba00703050040e10000a20c1b0a46
  KRB-encrypted (etype 23) len = 101  header = cc765aa3...
  decrypt back, TGT crealm 可见: True

  结构（按 RFC 4120 的 ASN.1 定义手搓）：
    SEQUENCE {
      [0] flags        BIT STRING  (0x40E10000: forwardable|proxiable|renewable|pre-authent)
      [2] crealm       GeneralString "FAKE.LOCAL"
      [3] cname        PrincipalName { name-type=500, name-string="Administrator" }
      [5] transited    TransitedEncoding
      [7] endtime      GeneralizedTime
    }

  这说明的边界（重要，避免夸大）：
  - 伪造"票据主体"只需要两样东西：一个能被目标服务接受的**长密钥**，和正确的 DER 布局。
    没有 KDC 参与，没有网络交互，纯本地运算。
  - 但真正能用的票据还需要 PAC（权限属性证书），PAC 是 NDR 编码的嵌套结构，
    字段极多。E05 只验证了"加密容器"这一层，没有声称能生成可用的 PAC。
    这条边界必须写清楚，否则"本机验证了黄金票据"就是假的。

可核验方式：
  拿 E05 输出的 DER 十六进制，用 openssl asn1parse -inform DER 解一遍，
  应能看到 flags/crealm/cname 三个标签；再用 E04 的 rc4_hmac_decrypt 解回。


▍补强 §2.4｜DER 的真实偏移表（由脚本打印，不靠背）
  [T1] 本节命令与其输出均在本机执行过（2026-11-15；Python 3.12.3 / OpenSSL 3.0.13 / gcc 13.3.0）

  跑 `python3 scripts/red/v_ticket.py`，得到本机实测（短格式长度会让所有偏移整体前移 2 字节，
  所以**永远不要硬编码偏移**，先打印再解析）：

    offset  tag    len   含义
    ------  ----   ---   ----------------------------------------------
    0x0000  0x63   136   [APPLICATION 3] EncTicketPart（不是 0x30！）
    0x0003  0xa0     7   [0] flags → BIT STRING（content[0]=unused bits）
    0x000c  0xa1    27   [1] key   → SEQUENCE{ [0]keytype, [1]keyvalue }
    0x0029  0xa2    12   [2] crealm→ GeneralString
    0x0037  0xa3    26   [3] cname → name-type + name-string SEQUENCE OF
    0x0053  0xa4    16   [4] transited
    0x0065  0xa5    17   [5] authtime（GeneralizedTime，15 字节）
    0x0078  0xa7    17   [7] endtime

  三个只看代码会写错的地方（脚本里已断言）：

    1) [APPLICATION 3] 的 tag 是 0x63，不是 0x30。用 0x30 解会整体错位。
    2) BIT STRING 的第 1 个 content 字节是 unused-bits（必须 0x00），
       直接 `int.from_bytes(content)` 会把 0x40E10000 读成 0x0040E100。
    3) 0xA0..0xA7 是**隐式标签**：它替换掉内层 SEQUENCE 的头，
       所以 [3] cname 的 content 直接从 INTEGER 开始，不再有 0x30。

  外层 EncryptedData（RFC 4120 §5.2.9）的偏移：

    SEQUENCE {
      [0] etype  INTEGER       ← 23/18/17
      [1] kvno   INTEGER 可选   ← 缺省时"用哪个密钥"要靠上下文推断
      [2] cipher OCTET STRING   ← etype23 内含 24B header；etype18 无 header
    }

  边界（重申，避免夸大）：本脚本只到"加密容器 + DER 布局"。
  真正可用的 TGT 还要 PAC（MS-PAC，NDR 编码，字段极多），本卷不生成 PAC，
  也不声称能生成。E05 的"解回后 crealm 可见"只说明容器正确，不说明票据可用。


2.5 离线爆破的成本结构 [T1]

E06 实测（纯 Python 解释器）：

  python-MD4: 40,825 candidates/s
  8 位小写+数字(36^8=2.82e12) 单核耗时 ≈ 800 天
  单张高端 GPU(NTLM≈1e11/s) ≈ 28.2 秒

  这组数字的意义不是"多久能破"，而是告诉你在什么规模上该换策略：
  - 8 位全字符集在 GPU 上是秒级 → 长度不是防线，字符集也不是。
  - 真正的成本来自"字典 + 规则"的选择质量，而规则的质量取决于目标组织的口令习惯。
  - 因此红队报告里"口令强度不足"这句话，必须附带"在多少 attempts 内命中"才有意义。

  E14（见 §8.2）给出另一半：即使口令足够长，锁定策略也会把在线爆破的速率压死，
  但压不死"喷洒"，因为喷洒利用的是账户数量这个维度。


▍补强 §2.5｜吞吐实测的方法与复算（不接受"感觉很快"）
  [T1] 本节命令与其输出均在本机执行过（2026-11-15；Python 3.12.3 / OpenSSL 3.0.13 / gcc 13.3.0）

  复现：

    python3 scripts/red/v_crypto.py --bench
    → python-MD4 : 36736 candidates/s（20000 次 / 0.54s）
    → 36^8 = 2.821e+12；单核解释器 ≈ 889 天；GPU 1e11/s ≈ 28.2 秒

  成本式的三个乘数，缺一个数就没法比：

    cost = 候选空间 / (每秒尝试次数 × 并行度)

    候选空间：字符集^长度。36^8 = 2.82e12；62^8 = 2.18e14（差 77 倍）
    每秒次数：本机解释器 3.7e4；GPU 按 1e11（数量级，未测，标 [T2]）
    并行度  ：单卡 1、8 卡 8；解释器多进程另算

  为什么"长度"比"字符集"更值钱（同一算法下）：

    8 位小写+数字   36^8  = 2.82e12
    10 位纯小写     26^10 = 1.41e14   ← 多 50 倍
    12 位纯小写     26^12 = 9.54e16   ← 多 33,800 倍

  所以口令建议的优先序是：**长度 > 随机性 > 字符集复杂度**。
  报告里写"口令强度不足"必须附"在多少 attempts 内命中"，否则这句话没有信息量。


2.6 三件事的交叉点：为什么 relay 与 Kerberos 是两种不同的失败 [T0]

  NTLM relay 的可行性，取决于**服务端是否强制签名**（SMB signing、LDAP signing、
  EPA/channel binding），而不是 NTLM 协议本身有没有漏洞。
  E19 实测（§9.1）演示了 relay 工具唯一要做的事：把 CHALLENGE 消息里的
  SIGN/SEAL 位清掉，客户端仍会完成认证，但后续"已签名"的保证不成立。

  Kerberoast 的可行性，取决于**服务账号是否用 RC4（etype 23）**以及
  **服务账号的口令是否在字典里**。前者是策略问题（msDS-SupportedEncryptionTypes），
  后者是口令问题。

  两者共同的根因是同一个：**认证凭据在传输/存储时没有绑定到"这
  次会话"上**。NTLM 的 response 绑定的是 challenge，Kerberos 的票据绑定的是
  ticket lifetime。理解这一点，比记住 20 个工具的参数更有用。
========================================================================


▍补强 §2.6｜relay 与 Kerberoast 的判定条件（附可执行的检查项）
  [T0] 本节给的是字段名与检查方法（文档级）；本卷无 Windows/AD 环境，命令未在本机执行

  NTLM relay 能不能用，只看服务端三条策略（与工具无关）：

    协议        判定字段 / 位置                                判定为"不可 relay"
    ---------   -------------------------------------------   ------------------
    SMB         RequireSigning                                 True
    LDAP        LdapEnforceChannelBinding（注册表）              1 或 2
                HKLM\SYSTEM\CurrentControlSet\Services\NTDS\Parameters
    HTTP/其他   是否要求 EPA / CBT（IIS 的 SSL 设置）           强制 EPA
    RPC         Packet Privacy（签名+加密）                      要求 privacy

  Windows 侧核对命令（在**目标域内**执行；本卷无 Windows 环境，未实测，属 [T0] 文档级）：

    Get-SmbServerConfiguration | Select-Object RequireSigning, EnableSecuritySignature
    Get-ItemProperty "HKLM:\SYSTEM\CurrentControlSet\Services\NTDS\Parameters" |
      Select-Object LdapEnforceChannelBinding

  Kerberoast 的可行性拆成两个独立问题，混在一起就会误判：

    条件 A（加密类型）：服务账号是否允许 RC4（etype 23）。
      查：账号对象的 msDS-SupportedEncryptionTypes；域策略"网络安全: 配置 Kerberos 允许的加密类型"。
      若强制 AES（etype 18），攻击成本 ×4096（见 §8.3），但**不是不可行**。
    条件 B（口令质量）：该账号口令是否在字典+规则的可达范围内。
      查：用 §8 的两个式子算 attempts，再看字典覆盖。

    ★ 常见误判："域里禁了 RC4，所以 Kerberoast 打不动" —— 只对了一半：
      成本上升 4096 倍，仍在 GPU 的可行域内（见 §8.3 的算式）。

  两者共同的根因仍然是一句话：**凭据没有绑定到"这一次会话"**。
  NTLM 绑定到 challenge，Kerberos 绑定到 ticket lifetime；绑定物一旦可被复用，
  剩下的就只是策略问题。


