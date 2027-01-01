附录 C 实验编号与脚本对照
========================================================================

  E 编号   脚本                      验证对象                      通过依据
  ------   -----------------------   ---------------------------   ------------------
  E01      e01_md4_ntlm.py           MD4 实现                      RFC 1320 7/7
  E02      同上                      NTLM hash                     公开常量 2/2
  E03      e02_rc4hmac.py            RC4 keystream                 RFC 6229 2/2
  E04      同上                      RC4-HMAC 加解密/篡改检测      往返 + 篡改检出
  E05      同上                      伪造 EncTicketPart 容器       解回后字段可见
  E06      同上                      解释器 MD4 吞吐               40,825/s 实测
  E07      e03_aes_cts.py            PBKDF2                        RFC 3962 6/6
  E08      e03_aes_cts.py (E07b)     AES-CTS CS1/CS3 布局          RFC 向量 2/2
  E09      e04_attack_cov.py         ATT&CK 检测覆盖率            全量数据重算
  E10      e05_ja3.py                JA3 指纹可分性                3 客户端 3 指纹
  E11      e06_cert_esc1.py          ESC1 证书侧条件               链校验通过
  E12      e07_tcpscan.py           端口状态判定 open/closed        三态可区分
  E13      e08_misc.py               容器边界自检                  CapEff=0 实测
  E14      e08_misc.py               喷洒速率模型                  纯计算
  E15      e08_misc.py               DNS 隧道容量                  按 RFC 1035 推算
  E16      e08_misc.py               LDAP 注入/转义                RFC 4515 五字符
  E17      e08_misc.py               Sigma 规则匹配器              正/负样本
  E18      e08_misc.py               事件字段提取                  构造样本
  E19      e09_ntlm_fuzz.py          NTLMSSP flags 与 relay 前提   字段级构造
  E20      同上                      变异 fuzz                     5000 次
  E21      同上                      ptrace 能力探测               attach 成功
  E22      e10_mem.py                进程内存凭据                  堆/栈/bss 四处命中
  E23      同上                      LD_PRELOAD 生效               输出被改写
  E24      同上                      攻击路径最短路                BFS 8 跳

========================================================================

========================================================================
附录 C.1 实验全集（E01-E31）：脚本、判据、本机实测状态
========================================================================

  编号  脚本                  验证对象                          判据/实测值
  ----  -------------------   -------------------------------   ------------------------------
  E01   v_crypto.py           MD4 实现                          RFC 1320 7/7
  E02   v_crypto.py           NT hash = MD4(UTF-16LE)            2 个公开常量对上
  E03   v_crypto.py           RC4 keystream                     RFC 6229 ks[0:32] 对上
  E04   v_crypto.py           RC4-HMAC 加解密/篡改/usage          3 个 usage 往返 + 两负例检出
  E05   v_crypto.py           解释器 MD4 吞吐                    36,736/s
  E06   v_crypto.py           AES-CTS（CS3）                     RFC 向量 6/6 + 64/64
  E07   v_crypto.py           PBKDF2                           RFC 3962 4/4
  E08   v_crypto.py           string2key 参数                    32 字节，salt=realm||principal
  E09   v_ticket.py           EncTicketPart DER 构造             139 字节，头 63 81 88 a0 07
  E10   v_ticket.py           逐字段偏移                         8 个标签位置全部打印
  E11   v_ticket.py           etype 23/18 封装                   往返 True；24B + DER
  E12   v_ntlmssp.py          Type1/2/3 构造                    32/162/… 字节，可解析
  E13   v_ntlmssp.py          解析回验                          flags/用户/域/主机名全对
  E14   v_ntlmssp.py          relay 清位                        0xE28A8235 → 0xE28A0205
  E15   v_ntlmssp.py          fuzz 对照                         朴素 0 拒绝 / 严格 1901 拒绝
  E16   v_ntlmssp.py          手工越界（Len=0xffff）              严格解析器拦住
  E17   v_ntlmssp.py          结论输出                          无断言，纯文本
  E18   v_ja3.py              ClientHello 抓取 + JA3             3 客户端 3 指纹
  E19   v_proto.py            LDAP 转义/括号平衡                  raw 注入成功且 BALANCED
  E20   v_proto.py            DNS 头/QNAME + 容量                 6 字段偏移 + 158B/查询
  E21   v_proto.py            SMB2 头                            64 字节，StructureSize=0x0040
  E22   v_proto.py            Sigma-lite 回放                    4 事件 × 3 规则全 OK
  E23   v_math.py             喷洒速率                           521 天 / 30min 触达 1000 账户
  E24   v_math.py             离线成本                           889 天 vs 28.2 秒
  E25   v_math.py             etype 23/18 成本差                  ×4096
  E26   v_math.py             DNS 容量                           158.1 B/查询 @100QPS
  E27   v_math.py             最短路 BFS                         8 跳
  E28   v_math.py             概率排序                           整链 0.246
  E29   v_math.py             边语义                             8 条边逐条定义
  E30   v_math.py             通用式                             三个式子
  E31   v_attack.py           ATT&CK 双口径                      [A]=0.0% / [B]=100.0%

  一键复跑：

    cd scripts && python3 run_all.py --attack-file ../refs/enterprise-attack.json

========================================================================
附录 C.2 编号规则（为什么有的编号跨文件）
========================================================================

  - 一个 E 编号 = 一个**可独立判定的验证点**，不是一个脚本。
    所以同一个脚本里可以有 E09/E10/E11 三个编号（分别是"构造成功""偏移正确""封装往返"）。
  - 跨文件共用编号时（如 E05 既指 RC4 又指吞吐），以"脚本 + 判据"为准，编号只是索引。
  - 新增实验的编号规则：递增，不复用；被证伪的实验保留编号并在 §11.4 标注。
  - 报告里引用必须写成 `[T1] E28（v_math.py，整链 0.246）`，
    只写 `E28` 不写脚本名，别人复跑时找不到。

  ★ 编号的价值只在于"能被指到"，不在于"整齐"。
    为了整齐去重排编号，会让所有历史报告失效——那是最不划算的整理。
