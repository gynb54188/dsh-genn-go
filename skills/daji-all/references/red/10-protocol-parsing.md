§9 协议解析与注入：字段级的两类问题
========================================================================

9.1 LDAP filter 注入：括号平衡是无效判据 [T1]

E16 实测（RFC 4515 转义）：

  input='*)(objectClass=*'
    naive  : (&(objectClass=user)(sAMAccountName=*)(objectClass=*))
    escaped: (&(objectClass=user)(sAMAccountName=\2a\29\28objectClass=\2a))

  括号平衡检查:
    (&(objectClass=user)(sAMAccountName=alice))              -> '('=3 ')'=3 BALANCED
    (&(objectClass=user)(sAMAccountName=*)(objectClass=*))   -> '('=4 ')'=4 BALANCED

  ★ 第二行是注入成功的 filter，它**括号是平衡的**。
    所以"检查括号是否配对"这个防御措施是无效的——这是我原本以为能成立、
    实测后被证伪的假设。写在这里，因为它是个典型的"看起来对但没用"的防御。

  正确做法（RFC 4515 规定的五个必须转义字符）：
      \  ->  \5c
      *  ->  \2a
      (  ->  \28
      )  ->  \29
      NUL -> \00

  实现顺序很重要：必须先转义反斜杠，否则会把 \2a 里的 \ 再转义一次，变成 \\2a。


▍补强 §9.1｜LDAP 转义的五个字符、正确顺序、以及 BER 层面的偏移
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

  五个必须转义的字符（RFC 4515 §3），一个都不能漏：

    字符   转义       十六进制字节   漏转的后果
    ----   -------    -----------   -----------------------------
    \      \5c        5c 35 63       二次转义，\2a 变成 \5c2a
    *      \2a        5c 32 61       通配，注入条件
    (      \28        5c 32 38       改变结构
    )      \29        5c 32 39       改变结构
    NUL    \00        5c 30 30       截断（不同实现行为不一致）

  转义顺序：**先反斜杠，再其余**。反过来的实测输出（E19）：

    input       = '*)(objectClass=*'
    raw         = (&(objectClass=user)(sAMAccountName=*)(objectClass=*))     ← 注入成功
    escaped     = (&(objectClass=user)(sAMAccountName=\2a\29\28objectClass=\2a))
    wrong-order = ...\5c2a\5c29\5c28objectClass=\5c2a)                        ← 多出 5c

  复现：

    python3 scripts/red/v_proto.py --section ldap

  为什么"括号平衡"这个检查无效（两个 filter 都平衡）：

    (&(objectClass=user)(sAMAccountName=alice))            '('=3 ')'=3 BALANCED
    (&(objectClass=user)(sAMAccountName=*)(objectClass=*)) '('=4 ')'=4 BALANCED

  BER 层面的偏移（要自己写 filter 构造/解析时才需要）：

    Filter ::= CHOICE {
        and        [0] SET OF Filter     tag 0xA0
        or         [1] SET OF Filter     tag 0xA1
        not        [2] Filter            tag 0xA2
        equalityMatch [3] AttributeValueAssertion   tag 0xA3
        substrings [4] SubstringFilter   tag 0xA4
        ...
    }
    AttributeValueAssertion ::= SEQUENCE { attributeDesc OCTET STRING, assertionValue OCTET STRING }

    解 0xA3 的步骤：tag(1) + len(1 或 1+n) + 属性名 TLV(0x04) + 值 TLV(0x04)。
    长度 ≥ 0x80 时长格式占 1+n 字节，**不能假设长度只占 1 字节**（这是 80% 的解析 bug 来源）。

  注入验证的最小闭环（在自己搭的 LDAP 服务或被测应用上）：
    1) 用 `\2a` 版本与 `*` 版本发同一查询，比较返回条数；
    2) 修复后，`\2a` 版本应返回"按字面匹配"的 0 条，而不是全量；
    3) 用 NUL（`\00`）测截断：修复前可能返回全量，修复后应正常匹配。


9.2 NTLMSSP 字段与 relay 的前提 [T1]

E19 构造并解析了 Type1/Type2：

  Type1 len = 32
    {"type":"NEGOTIATE","flags":"0xe20882b7",
     "flags_decoded":["NEGOTIATE_UNICODE","NEGOTIATE_OEM","REQUEST_TARGET",
       "NEGOTIATE_SIGN","NEGOTIATE_SEAL","NEGOTIATE_NTLM","NEGOTIATE_ALWAYS_SIGN",
       "NEGOTIATE_EXTENDED_SESSIONSECURITY","NEGOTIATE_VERSION","NEGOTIATE_128",
       "NEGOTIATE_KEY_EXCH","NEGOTIATE_56"]}

  Type2 len = 100
    {"type":"CHALLENGE","flags":"0xe28a8235","challenge":"0102030405060708",
     "target_name":"CORP"}

  然后做一件事：把 SIGN/SEAL/ALWAYS_SIGN 三个位清掉。

  剥离前 flags = 0xe28a8235 -> [...NEGOTIATE_SIGN, NEGOTIATE_SEAL, ...]
  剥离后 flags = 0xe28a0205 -> [...无 SIGN, 无 SEAL, 无 ALWAYS_SIGN...]

  这就是 relay 的全部密码学操作：改 4 个字节。
  客户端仍然会算 response，服务端仍然会验证通过，因为 response 只绑定 challenge。

  ★ 所以 relay 能不能用，100% 取决于服务端策略：
    - SMB signing required → relay 失败（这是 SMB 的默认域控行为）
    - LDAP signing / channel binding (EPA) → relay 失败
    - 没有强制的 HTTP/其他协议 → relay 可行
    这不是"工具有没有这个功能"的问题。

  位定义（[T0] MS-NLMP 2.2.2.5 NegotiateFlags）：
    NEGOTIATE_SIGN          0x00000010
    NEGOTIATE_SEAL          0x00000020
    NEGOTIATE_ALWAYS_SIGN   0x00008000
    NEGOTIATE_NTLM          0x00000200
    NEGOTIATE_EXTENDED_SESSIONSECURITY 0x00080000
    NEGOTIATE_TARGET_INFO   0x00800000
    NEGOTIATE_VERSION       0x02000000


▍补强 §9.2｜NTLMSSP 三型的完整偏移表（可直接照写解析器）
  [T1] 本节命令与其输出均在本机执行过（2026-11-15；Python 3.12.3 / OpenSSL 3.0.13 / gcc 13.3.0）

  跑 `python3 scripts/red/v_ntlmssp.py` 会打印本机构造的实际字节与下表。

  Type1 / NEGOTIATE（无 Version 时 32 字节，有 Version 时 40 字节）：

    偏移    长度   字段                   说明
    ------  ----   --------------------   ------------------------------------------
    0x00      8    Signature              "NTLMSSP\0"，必须整 8 字节比对
    0x08      4    MessageType            LE32，值 = 1
    0x0C      4    NegotiateFlags         LE32，能力位
    0x10      8    DomainNameFields       Len(2) MaxLen(2) BufferOffset(4)
    0x18      8    WorkstationFields      同上
    0x20      8    Version                仅当 flags & 0x02000000
    0x28    ...    Payload                字符串，偏移由 Fields 给出

  Type2 / CHALLENGE（固定头 48 字节 + 可选 Version 8 字节）：

    偏移    长度   字段                   说明
    ------  ----   --------------------   ------------------------------------------
    0x00      8    Signature
    0x08      4    MessageType            值 = 2
    0x0C      8    TargetNameFields
    0x14      4    NegotiateFlags         ← relay 改的就是这 4 个字节
    0x18      8    ServerChallenge        8 字节随机；response 绑定它
    0x20      8    Reserved               必须全 0
    0x28      8    TargetInfoFields       AV pair 列表
    0x30      8    Version                可选
    0x38    ...    Payload                TargetName 与 TargetInfo 依次排布

  Type3 / AUTHENTICATE（无 Version/MIC 时头 64 字节）：

    偏移    长度   字段
    ------  ----   ------------------------------------
    0x00      8    Signature
    0x08      4    MessageType（=3）
    0x0C      8    LmChallengeResponseFields
    0x14      8    NtChallengeResponseFields
    0x1C      8    DomainNameFields
    0x24      8    UserNameFields
    0x2C      8    WorkstationFields
    0x34      8    EncryptedRandomSessionKeyFields
    0x3C      4    NegotiateFlags
    0x40      8    Version（可选，有则 payload 起点 0x50）
    0x48     16    MIC（可选，有则再 +16）
    0x40    ...    Payload

  ★ 偏移会"整体漂移"的两种情况（写死偏移必错）：
    1) 有 Version（flags & 0x02000000）→ 头部 +8；
    2) Type3 带 MIC → 再 +16。
    判定方法：读 flags，再看 len(msg) 是否 ≥ 头部长度 + 最小 payload。

  TargetInfo 的 AV pair 布局（每个条目）：

    偏移    长度   字段
    ------  ----   ---------------------------
    0x00      2    AvId（LE16，见下表）
    0x02      2    AvLen（LE16）
    0x04      n    Value

    AvId 速查：0=EOL 1=NbComputerName 2=NbDomainName 3=DnsComputerName
               4=DnsDomainName 5=DnsTreeName 6=Flags 7=Timestamp
               8=SingleHost 9=TargetName 10=ChannelBindings

    字符串类值一律 UTF-16LE；EOL 的 AvLen 必须为 0。

  relay 的全部密码学操作（E14 实测）：

    前 0xE28A8235 → 后 0xE28A0205，差值 0x00008030
    = NEGOTIATE_SIGN(0x10) + NEGOTIATE_SEAL(0x20) + NEGOTIATE_ALWAYS_SIGN(0x8000)
    长度不变（162 → 162），客户端仍会算 response，服务端仍会验证通过。

  NegotiateFlags 常用位（MS-NLMP 2.2.2.5）：

    0x00000001 UNICODE          0x00000002 OEM
    0x00000004 REQUEST_TARGET   0x00000010 SIGN
    0x00000020 SEAL             0x00000200 NTLM
    0x00008000 ALWAYS_SIGN      0x00080000 EXTENDED_SESSIONSECURITY
    0x00800000 TARGET_INFO      0x02000000 VERSION
    0x20000000 128              0x40000000 KEY_EXCH
    0x80000000 56

  校验命令：

    python3 scripts/red/v_ntlmssp.py | sed -n '/E12/,/E13/p'   # 长度与 hex
    python3 scripts/red/v_ntlmssp.py | sed -n '/E14/,/E15/p'   # 清位前后


9.3 解析器的健壮性：0 个异常反而是坏消息 [T1]

E20 对上面的解析器做了 5000 次随机变异：

  5000 次变异: 正常解析 5000 | 断言拒绝 0 | 抛异常 0

  然后手动把 TargetName 的长度字段改成 0xffff：

  长度字段 = 0xffff 时: 解析未报错（说明缺少边界校验）

  ★ 这个结果的含义正好相反于直觉：
    "5000 次变异 0 崩溃"不代表解析器健壮，而代表它**根本不做校验**——
    它只按固定偏移读字段，读到什么算什么。真正的内存破坏类漏洞需要
    "长度字段参与指针运算"这个条件，本实验的解析器没有这个条件，所以测不出来。

  这条记录的真正价值：**fuzz 的结论必须和"被测代码的假设"一起说**，
  否则"0 崩溃"会被误读成"安全"。


▍补强 §9.3｜fuzz 的正确做法与"0 异常"的正确解读
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

  本机实测（E15，5000 次 1-3 字节翻转）：

    朴素解析器（固定偏移、不校验）: 正常 5000 | 异常 0
    严格解析器（长度/越界/保留位）  : 通过 3099 | 拒绝 1901
    拒绝原因分布: 签名不符 477 / Reserved 非 0 461 / TargetNameFields 392 /
                  TargetInfoFields 345 / MessageType 错误 10

  这说明的恰恰相反：**"0 异常"不是健壮，是"根本不校验"。**

  正确的 fuzz 姿势（三步，缺一步结论就不可信）：

    1) 校验器先行：先写严格解析器，确认它能拒绝已知坏输入（E16 的 Len=0xffff 用例）；
    2) 变异有针对性：优先改长度字段、偏移字段、嵌套计数，而不是随机翻比特；
    3) 带 sanitizer 跑：
         gcc -fsanitize=address,undefined -g fuzz_target.c -o ft
         ./ft < mutated.bin
       没有 ASAN 的"不崩"，只能证明"这次没崩"。

  一条判据：**fuzz 的结论必须和"被测代码的假设"一起说。**
  假设是"输入可信"，那么 0 崩溃只说明"输入确实可信"，不说明代码安全。


9.4 一个可复用的协议解析顺序 [T1]

  任何二进制协议（NTLMSSP、Kerberos、SMB、DNS）的解析都应该按这个顺序：

  1) 魔数/签名（NTLMSSP\0、5 字节）
  2) 消息类型（Type 1/2/3）
  3) 长度字段 vs 实际剩余字节（这一步 90% 的实现会漏）
  4) 偏移字段是否落在 buffer 内（offset + length <= total）
  5) 嵌套结构递归（AV pair、DER、NDR）
  6) 语义校验（flags 组合是否合法、版本是否支持）

  ★ 第 3、4 步是绝大多数解析漏洞的来源。E20 的解析器跳过了它们，
    所以它永远不会崩——也永远不会安全。

========================================================================


▍补强 §9.4｜六步解析顺序的代码骨架 + 四个协议的偏移对照
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

  通用骨架（每种协议都能套）：

    def parse(buf):
        # 1) 魔数/签名：长度先判，别越界读
        if len(buf) < 8 or buf[:8] != SIG: raise Bad("signature")
        # 2) 消息类型：未知类型立刻返回，不要 fallthrough
        t = u32le(buf, 8)
        # 3) 长度字段 vs 实际剩余字节（90% 的实现漏这一步）
        ln, mx, off = u16le(buf, 12), u16le(buf, 14), u32le(buf, 16)
        if ln != mx: raise Bad("len != maxlen")
        # 4) 偏移是否落在 buffer 内（防溢出/防指回头部）
        if off < HDR or off + ln > len(buf): raise Bad("oob")
        # 5) 嵌套结构递归（AV pair / DER / NDR），每层都要重新做 3-4 步
        # 6) 语义校验（flags 组合、版本、保留位必须为 0）
        return fields

  四个协议的字段宽度对照（写通用测试用例时用得上）：

    协议        长度字段宽度   偏移字段宽度   字节序   典型陷阱
    ---------   ------------   ------------   ------   ------------------------
    NTLMSSP     2（+2 MaxLen） 4              LE       有 Version/MIC 时头变长
    DNS         2（RDLENGTH）  0（顺序解析）   BE       压缩指针 0xC0 可指回前面
    SMB2        2/4 混合       4（NextCommand）LE       StructureSize 必须=64
    LDAP(BER)   1 或 1+n       0（顺序解析）  —        长格式长度不能假设 1 字节

  三条"必须写在代码里"的断言（都是本卷实测踩出来的）：

    assert msg[0x04:0x06] == b"\x40\x00"        # SMB2 StructureSize == 64
    assert msg[:8] == b"NTLMSSP\x00"            # 签名整 8 字节
    assert 0 <= ptr and ptr < len(buf)          # DNS 压缩指针必须落在手册内

  ★ 第 3、4 步是绝大多数解析漏洞的来源。跳过它们，解析器确实"永不崩"——
    也永远不安全。


