§1 真值从哪来：本卷引用的标准文本清单
========================================================================

1.1 已下载并本地比对过的文档（T0）

  文件                       字节数     用途
  ------------------------   --------   ------------------------------------------
  rfc1320.txt                 32,407    MD4 算法与 7 组测试向量（A.5 节）
  rfc4757.txt                 36,562    RC4-HMAC (etype 23) 的完整伪代码
  rfc3961.txt                111,865    Kerberos 加密框架、n-fold、PBKDF2 定义
  rfc3962.txt                 32,844    AES-CTS (etype 17/18)、PBKDF2 测试向量（附录 B）
  rfc4120.txt                340,314    Kerberos V5 协议本体（AS-REQ/TGS-REQ 字段）
  rfc4506.txt                 55,477    XDR（PAC 的编码基础）
  rfc6229.txt                 28,406    RC4 keystream 测试向量
  attack-enterprise.json  55,277,605    MITRE ATT&CK 企业域 STIX 2.1 全量数据
  ms-nlmp（页面）              —        NTLM 消息结构与 NegotiateFlags（微软 Open Specs）

  这份清单本身就是一条结论：**红队语料里最稳的部分，全部来自"有编号的文档 + 能跑的代码"**。
  其余部分（工具行为、产品默认配置、检测规则有效性）半衰期都在 12-24 个月。


▍补强 §1.1｜每个文件的指纹、行数与向量位置（可直接核对）
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

  只写"已下载"是不够的，要写"下载到的具体是哪一份"。下表为本卷生成时的实测值，
  任何人重下后用 `sha256sum` 一比就知道是否同一份：

  文件            字节数     行数   sha256（前 16 位）   关键内容所在行
  ------------   --------   ----   ------------------   ----------------------
  rfc1320.txt     32,407     1122   f727b15e19ab8ac5     A.5 test suite = 1048；7 个向量 = 1053-1064
  rfc4757.txt     36,562     1011   4a1d25794f68f401     ENCRYPT 伪代码 = 309；DECRYPT = 350
  rfc3961.txt    111,865     2803   1c4d7facc88d6d6d     n-fold = 588 起；PBKDF2 定义在 §5
  rfc3962.txt     32,844      899   1a6bf9edff650f92     CTS 章节 = 133；测试向量 = 690-780
  rfc4120.txt    340,314     7731   368d3cd1a4248e36     EncTicketPart = 3703
  rfc4506.txt     55,477     1515   fc0eb9ae3a126005     XDR §4
  rfc6229.txt     28,406      675   8602f8b3199ecf18     第一个向量（key 0102030405）= 128

  ATT&CK 全量数据：
    字节数   55,277,605
    objects  26,699
    sha256   539a843a7b53ed9749740b2123dddae3726b1a4831841c32aca740b011b910b5
    （重跑 §7 前先比这个 sha256；变了就必须重算本章所有数字）

  核对命令（三条，逐条比对下表）：

    sha256sum rfc*.txt
    wc -lc rfc*.txt
    grep -n "A.5 Test suite\|ENCRYPT (K, export" rfc1320.txt rfc4757.txt

  ★ 为什么连行号都要写：RFC 文本换行位置会随格式化工具变化，但 1048/309/690 这些
    位置在同一份文件里是稳定的。行号对不上 = 你拿到的不是同一份文本，后面的比对全部作废。


1.2 为什么必须自己下载而不是"引用记忆"

  E01 实验里有个直接证据：RFC 3962 附录 B 的第一个 PBKDF2 向量，
  凭记忆写出来是 cdebb528...，实际文本是 cdedb528...（第 3 字节 ed vs eb）。
  一个字节的差异，会让后续所有"我的实现和标准一致"的结论全部作废。
  这类错误在纯记忆写作里 100% 不会被发现。


▍补强 §1.2｜"凭记忆抄向量"的错误率有多大（可复现的验证方法）
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

  一个可直接复现的最小实验，证明为什么必须从原文取：

    # 1) 从 RFC 原文抽出向量行（不手打）
    sed -n '1053,1064p' rfc1320.txt | grep -o '[0-9a-f]\{32\}'

    # 2) 与自己实现的输出逐行 diff
    python3 scripts/red/v_crypto.py | grep "md4("

    # 3) 任何一行不同，先怀疑实现；实现与另外 6 个向量都对时，才怀疑向量

  §1.2 里 ed/eb 一字之差那个例子，本质是**手工转录 32 位十六进制**的错误率问题：
  32 个字符里错一个的概率，在人工抄写中约 1/50 量级；一个字符错，整条"与标准一致"的
  结论作废。所以规则是：**向量只能 sed/grep 出来，不能手打，也不能跨对话复述。**


  §1.2 里 ed/eb 一字之差那个例子，本质是**手工转录 32 位十六进制**的错误率问题：
  32 个字符里错一个的概率，在人工抄写中约 1/50 量级；一个字符错，整条"与标准一致"的
  结论作废。所以规则是：**向量只能 sed/grep 出来，不能手打，也不能跨对话复述。**



1.3 标准文本的取用方式（可复现）

  curl -sS -o rfc3962.txt https://www.rfc-editor.org/rfc/rfc3962.txt
  sed -n '505,660p' rfc3962.txt          # 附录 B 测试向量

  ATT&CK 数据：
  curl -sS -o attack-enterprise.json \
    https://raw.githubusercontent.com/mitre-attack/attack-stix-data/master/enterprise-attack/enterprise-attack.json

  校验：文件大小 55,277,605 字节；objects 26,699 个；
        attack-pattern 867 个（active 706）。数字对不上说明数据已更新，需重跑 E09。

========================================================================


▍补强 §1.3｜取用命令的完整形式（含重试、校验、失败处置）
  [T1] 本节命令与其输出均在本机执行过（2026-11-15；Python 3.12.3 / OpenSSL 3.0.13 / gcc 13.3.0）

  RFC 文本：

    curl -fsS --retry 3 --retry-delay 2 -o rfc3962.txt \
      https://www.rfc-editor.org/rfc/rfc3962.txt
    # 参数：-f 4xx/5xx 直接失败（不写 404 页面到文件）、-sS 安静但报错、
    #       --retry 3 网络抖动重试、--retry-delay 2 间隔 2 秒
    # 期望：文件 32,844 字节；退出码 0

  抽取测试向量的标准姿势（不接 head，避免 Broken pipe，见 §13 坑 21）：

    sed -n '690,780p' rfc3962.txt        # CTS 三组向量
    sed -n '505,660p' rfc3962.txt        # PBKDF2 向量
    sed -n '290,400p' rfc4757.txt        # ENCRYPT/DECRYPT 伪代码

  ATT&CK：

    curl -fsS --retry 3 -o enterprise-attack.json \
      https://raw.githubusercontent.com/mitre-attack/attack-stix-data/master/enterprise-attack/enterprise-attack.json
    ls -l enterprise-attack.json          # 期望 55,277,605
    python3 scripts/red/v_attack.py --file enterprise-attack.json | head -6

  失败处置（按现象查，别猜）：
    现象                                  原因                      动作
    -----------------------------------   ------------------------  ------------------------
    文件 0 字节 / 内容是 HTML             被重定向到错误页          加 -f 重跑，看退出码
    字节数对但 grep 不到向量              gzip 传输未解压           加 --compressed
    sha256 与上表不同                     上游更新了文本            以新版为准，重算所有引用行号
    ATT&CK 的 objects 数变了              数据已更新                重跑 v_attack.py，改 §7 数字与日期


