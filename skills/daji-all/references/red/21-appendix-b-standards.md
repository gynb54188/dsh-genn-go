附录 B 外部标准索引（本卷引用的条款位置）
========================================================================

  RFC 1320  §A.5               MD4 七个测试向量
  RFC 4757  §3, §4, 附录       RC4-HMAC 伪代码、K1/K2/K3 派生、usage 语义
  RFC 3961  §5                 Kerberos 加密框架、n-fold、PBKDF2 定义
  RFC 3962  §A, §B             string2key 参数（iter=4096, salt=realm||principal）、测试向量
  RFC 3962  §7                 etype 17/18 的编号分配
  RFC 4120  §5.3, §5.4         Ticket / EncTicketPart / EncryptedData 的 ASN.1 定义
  RFC 4506  §4                 XDR（PAC 的编码基础）
  RFC 4515  §3                 LDAP filter 的五个必须转义字符
  RFC 6229  §2                 RC4 keystream 测试向量
  RFC 1035  §2.3.4             QNAME/label 长度限制（DNS 隧道容量推导依据）
  MS-NLMP   2.2.2.5            NegotiateFlags 位定义
  MS-NLMP   3.2.5.1            NTLMv2 response 的构造
  MS-PAC    2.4                PAC 的 NDR 结构
  MS-SMB2   3.3.5.2            SMB2 NEGOTIATE 与签名协商
  MS-ADTS   3.1.1.5            DCSync 所需的两个复制扩展权限
  MITRE ATT&CK STIX 2.1        x-mitre-detection-strategy / x-mitre-analytic /
                               x-mitre-data-component 三类对象（v18+ 模型）

========================================================================

========================================================================
附录 B.1 条款位置的"可核对形态"：文件 + 行号 + 一条 sed 命令
========================================================================

  附录 B 给的是章节号，下面把它变成"一条命令就能落到原文"：

  条款                 文件          行号(实测)   核对命令
  ------------------   -----------   ----------   --------------------------------------
  RFC 1320 §A.5        rfc1320.txt   1048-1064    sed -n '1048,1064p' rfc1320.txt
  RFC 4757 §3 伪代码     rfc4757.txt   309-400      sed -n '309,400p' rfc4757.txt
  RFC 3961 n-fold       rfc3961.txt   576-640      sed -n '576,640p' rfc3961.txt
  RFC 3962 CTS          rfc3962.txt   133-215      sed -n '133,215p' rfc3962.txt
  RFC 3962 向量          rfc3962.txt   690-780      sed -n '690,780p' rfc3962.txt
  RFC 4120 EncTicketPart rfc4120.txt  3703-3740    sed -n '3703,3740p' rfc4120.txt
  RFC 4120 key usage     rfc4120.txt   5921-5990    sed -n '5921,5990p' rfc4120.txt
  RFC 4506 XDR           rfc4506.txt   §4           grep -n "4.  XDR" rfc4506.txt
  RFC 6229 向量          rfc6229.txt   128-200      sed -n '128,200p' rfc6229.txt

  下载地址（统一前缀 https://www.rfc-editor.org/rfc/rfcN.txt）：

    1320 4757 3961 3962 4120 4506 6229

  为什么给行号：章节号只能定位到"段"，行号能定位到"行"。
  核对 ASN.1 定义时，一行之差不影响；核对测试向量时，一行之差可能就是另一组向量。

========================================================================
附录 B.2 MS-* 文档的定位方式（无本地副本时）
========================================================================

  本卷引用的是微软 Open Specifications，这些文档以"节号"定位，不给行号
  （它们的 HTML/PDF 版本会重排）：

    MS-NLMP 2.2.2.1  NEGOTIATE_MESSAGE        → Type1 字段布局
    MS-NLMP 2.2.2.2  CHALLENGE_MESSAGE        → Type2 字段布局
    MS-NLMP 2.2.2.3  AUTHENTICATE_MESSAGE     → Type3 字段布局
    MS-NLMP 2.2.2.5  NegotiateFlags           → 位定义
    MS-NLMP 3.2.5.1  NTLMv2 response          → response 构造
    MS-PAC  2.4      PAC 的 NDR 结构           → 黄金票据的边界
    MS-SMB2 3.3.5.2  SMB2 NEGOTIATE/签名       → relay 的判定条件
    MS-ADTS 3.1.1.5  复制扩展权限               → DCSync 的两个 GUID

  核对方式（节号是稳定的，标题文字可能翻译不同）：
    搜 "2.2.2.2" + "CHALLENGE_MESSAGE"，能同时命中节号与标题即为同一段。

  ★ 这三个来源（RFC / MS-* / STIX）覆盖了本卷 90% 的 [T0]；
    剩下 10% 是各产品自己的审计文档，那部分本卷只给"字段名"，不给"默认值"。
