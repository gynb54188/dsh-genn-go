§7 检测工程：数据模型本身是会过期的
========================================================================

这一章是全卷信息密度最高的部分，因为它记录了一次"同一份数据、同一段逻辑，
换个字段名结果从 100% 变成 0%"的真实过程。

7.1 ATT&CK 的检测字段已经整体迁移（2026-11 实测）[T1]

E09 对 MITRE 官方 enterprise-attack.json（55,277,605 字节，26,699 个对象）跑了两遍统计。

第一遍用第一卷里常见的写法（读 attack-pattern 的 x_mitre_detection 字段）：

  bundle objects=26699  attack-pattern(active)=706
  [A] v17 字段法 x_mitre_detection 非空: 0/706 = 0.0%

  0%。不是"覆盖很差"，是"字段已经不存在"。

  翻对象类型分布才看明白：
    relationship                 21822
    x-mitre-analytic              1773
    attack-pattern                 867
    malware                        750
    x-mitre-detection-strategy     708
    course-of-action               268
    x-mitre-data-component         109
    x-mitre-data-source             38

  检测相关内容被拆成了三层新对象：detection-strategy（策略）→ analytic（分析逻辑）→
  data-component（日志来源）。attack-pattern 上只剩 name/description/platforms。

第二遍改用关系图（relationship_type == "detects"）：

  [B] 'detects' 关系数 = 706，覆盖到的技术 = 706/706 = 100.0%
      每个技术的检测策略数分布: {1: 706}
      顶层技术覆盖 = 227/227 = 100.0%

  ★ 这里出现了本卷最值得记住的一个反直觉结果：
    100% 覆盖 ≠ 检测做得好。706 个技术各配 1 个策略，正好一对一，
    这说明 v18 的数据是"新模型初始化"，不是"每个技术都有人认真写了检测"。


▍补强 §7.1｜重算命令、数据指纹与"为什么必须写 sha256"
  [T1] 本节命令与其输出均在本机执行过（2026-11-15；Python 3.12.3 / OpenSSL 3.0.13 / gcc 13.3.0）

  完整复现（三条命令，从零到结论）：

    curl -fsS --retry 3 -o enterprise-attack.json \
      https://raw.githubusercontent.com/mitre-attack/attack-stix-data/master/enterprise-attack/enterprise-attack.json
    sha256sum enterprise-attack.json
    python3 scripts/red/v_attack.py --file enterprise-attack.json

  本卷生成时的数据指纹（重跑前先比这三行，不一致就必须重算本章全部数字）：

    bytes   55,277,605
    objects 26,699
    sha256  539a843a7b53ed9749740b2123dddae3726b1a4831841c32aca740b011b910b5

  两个统计口径的对应代码（读 JSON 就行，不需要任何库）：

    # [A] 旧字段法
    techs = [o for o in objs if o["type"] == "attack-pattern"
             and not o.get("revoked") and not o.get("x_mitre_deprecated")]
    with_det = [o for o in techs if (o.get("x_mitre_detection") or "").strip()]

    # [B] 关系图法
    detects = [o for o in objs if o["type"] == "relationship"
               and o.get("relationship_type") == "detects"]

  读结果时三个"不要说出口"的错话：

    ✗ "ATT&CK 的检测覆盖只有 0%"   → 是字段没了，不是覆盖差
    ✗ "现在覆盖 100%，检测很完善"   → 706 个技术各 1 个策略，是模型初始化
    ✗ "data source 有 0 个"        → 是 38 个全部 deprecated，按"有效"才算 0

  第三条是本次补强新增的实测细节（原文只写了"data-source = 0"）：
    data-component 全部 109 / 有效 106；data-source 全部 38 / 有效 0。
    两个数字都对，差别在**有没有过滤 revoked/deprecated**。统计必须写清口径，
    否则两个人对同一份数据会得出不同答案——这本身就是一条检测工程的教训。


7.2 从"覆盖率"到"可用性"的三个读数 [T1]

  [C] analytic 对象 = 1773；平台分布:
      Windows 476, Linux 359, macOS 353, ESXi 107, PRE 97, IaaS 86
      带 log_source_references 的 analytic = 1723/1773 = 97.2%

  [D] data-component = 106，data-source = 0

      ★ data-source 归零又是一个字段迁移：v18 把 data source 对象移除了，
        只剩 data component。任何按"data source 数量"做统计的脚本，今天跑出来都是 0。

  [E] 被引用最多的日志源（前 10）:
      WinEventLog:Sysmon            872
      macos:unifiedlog              542
      auditd:SYSCALL                482
      WinEventLog:Security          340
      NSM:Flow                      247
      AWS:CloudTrail                142
      macos:osquery                 104
      m365:unified                   90
      linux:syslog                   83
      WinEventLog:PowerShell         67

  这张表比"ATT&CK 有多少技术"有用得多。它直接告诉你：
  你的日志管道如果没有 Sysmon，就覆盖不到 872 条分析逻辑；
  没有 auditd，就覆盖不到 482 条；没有 NetFlow，就少 247 条。

  换句话说：**检测能力的天花板由日志源决定，不由规则数量决定。**
  买一百条 Sigma 规则，但没开 Sysmon，命中率仍然是 0。


▍补强 §7.2｜从"日志源"到"能不能采到"的落地检查（每一行都有命令）
  [T0] 本节给的是字段名与检查方法（文档级）；本卷无 Windows/AD 环境，命令未在本机执行

  分布表告诉你"缺哪个源会少几百条逻辑"，落地时还要再问一句"这个源采得到吗"：

    日志源                    启用方式（示例）                        自检
    -----------------------   -------------------------------------   -----------------------------
    WinEventLog:Sysmon        装 Sysmon + 配置（SwiftOnSecurity 等）    Get-Service Sysmon64
    WinEventLog:Security      审计策略（对象访问/登录/账户管理）          auditpol /get /category:*
    auditd:SYSCALL            auditd + 规则（-a always,exit -S ...）    auditctl -l
    macos:unifiedlog          默认开启，用 log show 验证                log show --last 1m
    NSM:Flow                  交换机/防火墙 NetFlow/sFlow 导出          看采集器有没有 flow 记录
    AWS:CloudTrail            开 trail（多区域）                        aws cloudtrail describe-trails

  Linux 侧最小 auditd 规则（覆盖 ptrace 与 exec，两条就够支撑 §6 的实验取证）：

    -a always,exit -F arch=b64 -S ptrace -k ptrace_use
    -a always,exit -F arch=b64 -S execve -k exec_use
    auditctl -l                       # 确认已加载
    ausearch -k ptrace_use -ts today  # 取数

  Windows 侧两条最小审计项（只给"开哪一项"，不给"输出长什么样"）：

    auditpol /set /subcategory:"Process Creation" /success:enable
    auditpol /set /subcategory:"Audit Process Creation" /success:enable   # 4688 命令行

  ★ 判据仍然是那句话：**检测能力的天花板由日志源决定，不由规则数量决定。**
    买一百条规则但没开 Sysmon，命中率仍然是 0。区别只是"你不知道它是 0"。


7.3 三个平台的分析深度不对等 [T1]

  Windows 476 条 analytic，Linux 359，macOS 353，看似均衡。
  但结合日志源看：
    - Windows 侧主力是 Sysmon（872 次引用），这是第三方组件，需要额外部署。
    - Linux 侧主力是 auditd:SYSCALL（482 次），这是内核审计，规则写不好会拖垮性能。
    - macOS 侧主力是 unifiedlog（542 次），这个日志默认开启但格式极不稳定。

  ★ 结论：三平台的"可落地程度"排序是 Windows > Linux > macOS，
    与 analytic 数量排序（476 > 359 > 353）不一致。
    原因是"日志可得性"而不是"检测思路多少"。


▍补强 §7.3｜三平台"可落地程度"的验证方法（别只看条数）
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

  三个平台各抽一条真实日志，验证字段是否真的在（这是唯一可靠的判定）：

    # Windows：随便取一条 4688，看有没有 CommandLine
    # Linux：取一条 auditd SYSCALL，看 a0-a3 与 syscall 号
    ausearch -k exec_use -ts today | head -5
    # macOS：看 unifiedlog 里 processImagePath 与 subsystem 是否稳定
    log show --last 5m --predicate 'process == "sshd"' | head -5

  判读矩阵（哪一列是空的，就说明该平台的检测只能停在纸面）：

    平台      日志默认开    格式稳定性   需要额外组件   结论
    -------   -----------   ----------   ------------   ------------------------
    Windows   部分（需配）  高           Sysmon 必要   可落地，但要先补管道
    Linux     auditd 需配   中           无             可落地，规则要控性能
    macOS     默认开        低（会变）    无             能采但难稳定解析

  性能风险（Linux 侧）：
    auditd 对 SYSCALL 全量审计在高 IO 机器上可能吃掉可观 CPU。
    上线前用 `auditctl -s` 看 backlog 与 lost 计数，lost 持续增长就必须收窄规则。


7.4 Sigma 规则的四类静默失效 [T1]

E17 写了一个最小匹配器（不到 30 行），喂了 4 条事件、2 条规则：

  {"EventID": 4769, "TicketEncryptionType": "0x17", "ServiceName": "MSSQLSvc/db01$"}
    -> ['Kerberoasting: RC4 服务票据请求']
  {"EventID": 4769, "TicketEncryptionType": "0x12", ...}
    -> NO MATCH      （AES 票据，正确不命中）
  {"EventID": 4769, "TicketEncryptionType": "0x17", "ServiceName": "krbtgt"}
    -> NO MATCH      （krbtgt 不匹配 endswith "$"，这是规则设计的边界）
  {"EventID": 4625, "TargetUserName": "svc_a", "IpAddress": "10.0.0.9"}
    -> ['密码喷洒: 同一源 IP 多账户失败']

  然后是关键的演示——字段名拼错一个字母：

    rule 字段 TicketEncryptType 对事件 4769
    -> 永不命中（字段不存在，规则静默失效）

  ★ 这是检测工程里最贵的错误：拼错的字段名不会报错，不会告警，
    只会让这条规则永久返回 0。而"0 告警"看起来和"没有攻击"完全一样。

  四类静默失效（按发现难度排序）：
  1) 字段名拼写错误           —— 永不命中，无任何提示
  2) 字段类型不匹配（数字 vs 字符串）—— 同上
  3) 日志源根本没采集         —— 规则正确但永远没数据
  4) 时间窗口/聚合缺失        —— 单条规则永远抓不到跨事件的模式

  唯一可靠的验证方式：**用样本事件回放**。每条规则必须带至少一个"应命中"的样本
  和一个"不应命中"的样本，否则它只是文档，不是检测。


▍补强 §7.4｜一条"能上线"的规则长什么样（含正负样本与回归）
  [T1] 本节命令与其输出均在本机执行过（2026-11-15；Python 3.12.3 / OpenSSL 3.0.13 / gcc 13.3.0）

  规则的最小契约（缺任何一项，它就只是文档，不是检测）：

    1) 一条"应命中"的样本事件
    2) 一条"不应命中"的样本事件（同字段、差一点）
    3) 字段存在性证明（该日志源真的产出这些字段）
    4) 误报基线（干净环境 24h 的告警量）

  一个可回放的规则（Sigma 风格，字段名照抄）：

    title: Kerberoasting - RC4 service ticket
    logsource: { product: windows, service: security }
    detection:
      sel:
        EventID: 4769
        TicketEncryptionType: '0x17'
        ServiceName|endswith: '$'        # 机器账号服务
      condition: sel
    falsepositives: [legacy apps forcing RC4, monitoring tools enumerating SPNs]

  回放（不需要 SIEM，20 行就够）：

    python3 scripts/red/v_proto.py --section sigma
    → 4 条事件 × 3 条规则全部 OK；第三条规则 4 个事件全 no match

  四类静默失效，各给一个"能自动发现的检查"：

    失效类型              自动检查方式                        命中后的修法
    -------------------   ---------------------------------   --------------------------
    字段名拼错           对日志源打一条真实事件，逐字段比对    用真实事件的字段名反向写规则
    类型不匹配(number/str) 用严格类型比较跑样本                 统一在解析层做类型转换
    日志源没采集          过去 24h 该 EventID 计数 > 0？        先补采集，别改规则
    缺时间窗/聚合        用两条 ±1 分钟的事件测是否命中        加 window 与 count 条件

  ★ "0 告警"是二义的：可能是"没有攻击"，也可能是"规则从来没跑过"。
    唯一能区分两者的办法就是样本回放——所以每条规则必须随规则交付一对样本。


7.5 单事件规则抓不到什么 [T1]

E18 解析了一条构造的 4624 事件（字段名依据微软审计文档）：

  {"TargetUserName": "svc_backup", "LogonType": "3", "IpAddress": "10.0.0.77",
   "AuthenticationPackageName": "NTLM", "WorkstationName": "WS-0231",
   "EventID": "4624", "TimeCreated": "2026-11-07T02:11:03.123Z"}

  三条检测逻辑的成本对比：
    [HIT]  LogonType=3 且 包=NTLM 且 IpAddress 非空            ← 单事件可判，误报高
    [HIT]  服务账号 + 来源是主机名而非 IP                        ← 单事件可判，中等
    [n/a]  30 分钟内同一 IP 出现 >20 个不同用户名              ← 需聚合，单条日志做不到

  ★ 第三项才是真正能抓横向移动/喷洒的规则，而它需要跨事件状态。
    这解释了为什么"部署了 SIEM 但没告警"是常态：
    大部分组织只上线了单事件匹配规则。


▍补强 §7.5｜单事件 vs 跨事件：两种查询的写法与成本
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

  同一件事的三种写法，成本递增、准确率递增：

    写法                        语法要点                          误报/漏报
    -------------------------   --------------------------------  -----------------
    单事件字段匹配               LogonType=3 AND NTLM AND IP!=空   误报很高
    单事件 + 主体画像            服务账号 + 来源是主机名            中等
    跨事件聚合（30 分钟窗口）     按 IP 聚合去重用户名 count        低，但要有状态

  KQL（Microsoft Sentinel / Defender 风格）：

    SecurityEvent
    | where EventID == 4625
    | summarize Accounts = dcount(TargetUserName), Failures = count()
        by IpAddress, bin(TimeGenerated, 30m)
    | where Accounts > 20

  SPL（Splunk 风格）：

    index=win EventCode=4625
    | bin _time span=30m
    | stats dc(TargetUserName) as accounts count as fails by IpAddress, _time
    | where accounts > 20

  两个实现层面的坑（跟产品无关）：
    - `bin`/`span` 的边界对齐会漏掉"跨窗口"的事件：15:29 与 15:31 落在两个桶里。
      要么用滑动窗口，要么把阈值下调一档再人工看。
    - `dcount` 是近似算法（HLL），在低基数下准确，高基数下会偏小 1-2%。判定用阈值时留余量。

  ★ "部署了 SIEM 但没告警"的常态原因：只上了第一类规则。
    第三类规则才抓得到横向移动与喷洒，而它需要跨事件状态与基线。


7.6 检测工程的可执行检查清单 [T1]

  每次改规则后必须跑这五步（每一步都有可观测的输出）：

  1) 样本回放：至少 1 正 1 负，看是否命中预期。
  2) 字段存在性：对日志源打一条真实事件，确认规则里每个字段都在。
  3) 数据到达性：确认该 EventID 在过去 24 小时有 >0 条记录（否则规则是空转）。
  4) 误报基线：在干净环境跑 24 小时，记录告警数；>50 条/天说明阈值有问题。
  5) 覆盖率对账：把规则映射回 ATT&CK technique ID，看覆盖了哪些、漏了哪些。

  ★ 第 5 步需要 7.1 里的新模型（detection-strategy 关系），
    旧字段法在今天跑出来是 0，映射会全部丢失。

========================================================================


▍补强 §7.6｜五步检查的判据、命令与"不通过怎么办"
  [T1] 本节命令与其输出均在本机执行过（2026-11-15；Python 3.12.3 / OpenSSL 3.0.13 / gcc 13.3.0）

    步骤           命令/动作                          通过判据            不通过怎么办
    ------------   --------------------------------   -----------------   ---------------------
    1 样本回放     跑规则对 ± 样本                    期望命中全对        改规则，不改样本
    2 字段存在性   打印真实事件的 key 集合             规则里每个 key 都在 换字段名或换数据源
    3 数据到达性   过去 24h 该 EventID 计数            > 0                 先修采集链路
    4 误报基线     干净环境跑 24h                      < 50 条/天          调阈值或加白名单
    5 覆盖率对账   规则 → technique ID → detects 关系  能映射到 active 技术 用新模型（§7.1）重映射

  一条命令看第 3 步（Linux 侧举例）：

    ausearch -ts today -m SYSCALL | wc -l        # = 0 说明规则在空转

  第 5 步的自动化思路（不改 SIEM，只做映射）：

    python3 scripts/red/v_attack.py --file enterprise-attack.json | grep "\[B\]"
    # 再用规则里写的 technique ID 与 detects 关系做集合比较

  ★ 这五步的顺序不能换：先证明"规则能命中"，再证明"有数据"，最后才谈覆盖率。
    反过来做，会在一个根本采不到数据的源上优化规则，纯浪费时间。


