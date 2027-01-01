§13 陷阱实录：22 个本次写作中遇到或核对出来的坑
========================================================================

这一节不是"常见错误汇总"，全部来自本次写作过程：
  一部分是亲历的报错（"现象"行给的是原始报错文本）；
  另一部分是按 RFC 逐行核对实现时确认的隐患（不会报错，但结果一定错）。
两者都保留——后者的危害更大，因为它连报错都没有。

每条格式：现象 → 原因 → 修法 → 通用教训。

01  openssl 任何命令都失败
    现象: Can't open "/usr/lib/ssl/openssl.cnf" for reading
    原因: 容器里缺全局配置文件，不是算法或证书问题
    修法: export OPENSSL_CONF=/dev/null
    教训: 报错里出现 .cnf/.conf 时，先怀疑配置加载，别去怀疑算法。

02  PBKDF2 第一个向量对不上，只差一个字节
    现象: 得到 cdedb528...，期望 cdebb528...
    原因: 凭记忆抄向量时把 ed 写成 eb
    修法: 用 sed 直接从 RFC 原文取 505-660 行，逐字符对照
    教训: 向量必须从原文复制，任何手打都可能错一个字符而全盘皆错。

03  AES-CTS 密文整体错位 r 字节
    现象: 前面一段相同、后面错位，像是密钥错了
    原因: OpenSSL enc 默认输出 CS1，Kerberos 要 CS3
    修法: cs3 = cs1[r:] + cs1[:r] (r = len % 16)
    教训: 同一算法有多种"密文布局"变体时，先确认布局再怀疑密钥。

04  RC4-HMAC 解密出来是乱码，但长度完全正确
    现象: 长度对、checksum 过、明文全乱
    原因: confounder 与 data 各自初始化了一次 RC4（重置了 keystream）
    修法: 同一个 RC4 state 连续加密，先 confounder(8B) 再 data
    教训: "长度对但内容错"通常意味着位置对、密钥流错。

05  RC4-HMAC checksum 校验失败，但密钥确认没错
    原因: usage 号用错（AS-REQ 的 PA-ENC-TIMESTAMP 是 2）
    修法: 按消息类型查 RFC 4757 的 usage 表
    教训: usage 参与 K1 派生，它不是"元数据"，是密钥材料的一部分。

06  Python 3.12 里 hashlib.md4 不存在
    现象: AttributeError: module 'hashlib' has no attribute 'md4'
    原因: OpenSSL 3 把 MD4 移到 legacy provider，hashlib 默认不暴露
    修法: 纯 Python 实现 MD4（约 40 行），并用 RFC 1320 向量验证
    教训: 老算法的"库不可用"不等于"算法不能用"；自己实现 + 向量验证更可靠。

07  ATT&CK 检测覆盖率统计出 0%
    现象: 706 个技术，x_mitre_detection 非空 0 个
    原因: v18 起检测内容迁到 x-mitre-detection-strategy / x-mitre-analytic
    修法: 改走 relationship_type == "detects" 的关系图
    教训: 统计结果为 0 时，先怀疑字段模型，别急着下"覆盖面差"的结论。

08  ATT&CK data-source 数量统计出 0
    现象: data-component=106，data-source=0
    原因: 同一轮模型升级把 data source 对象移除了
    修法: 只用 data-component，或从 analytic 的 log_source_references 反查
    教训: 字段迁移往往一次改多个对象类型，要逐类型打印计数才看得见。

09  第一次跑 E09 脚本时 statistics.median 抛异常
    现象: StatisticsError: no median for empty data
    原因: 上一步的 detlens 是空列表，median 不能处理空序列
    修法: 先判空再统计
    教训: 链式统计脚本要在每一步打印中间计数，否则空集会在很远的地方炸。

10  JA3 两个客户端 raw 看起来一样，hash 却不同
    现象: 前 150 字符完全相同，md5 不同
    原因: 扩展列表的尾部与顺序有差异，被截断隐藏了
    修法: 直接比 md5；要 diff 就按逗号分段比
    教训: 指纹类数据不要肉眼比对字符串，永远比哈希或做结构化 diff。

11  JA3 指纹每次连接都变
    原因: 客户端随机插入 GREASE 值（0x?a?a），未剔除
    修法: 过滤 16 个 GREASE 常量后再拼接
    教训: "指纹不稳定"通常是没做规范化，不是算法有问题。

12  tcpdump 抓不到任何包
    现象: You don't have permission to perform this capture
    原因: 容器 CapEff/CapBnd 全为 0，无 CAP_NET_RAW
    修法: 无法修；改用 socket 返回值判定端口状态，并如实标注
    教训: 权限不足时给替代路径 + 标 [未实测]，比编一段抓包输出强一百倍。

13  raw socket 创建失败
    现象: OSError: [Errno 1] Operation not permitted
    原因: 同上，无 CAP_NET_RAW
    修法: 不做 SYN 扫描；connect 扫描足以验证状态机
    教训: SYN 半开与 connect 的差别在"是否完成三次握手"，不在工具参数。

14  LD_PRELOAD 注入 /bin/echo 完全没反应
    现象: 输出正常，hook 未被调用
    原因: coreutils 的 echo 走 write(2)，不经 libc 的 puts
    修法: 换成真正调用 puts 的 C 程序，立刻生效
    教训: 注入是否生效取决于目标的调用路径，不取决于环境变量是否设置成功。

15  以为"括号平衡"能防御 LDAP 注入
    现象: 注入后的 filter 括号仍然配平
    原因: 注入的本质是添加条件，不是破坏结构
    修法: 按 RFC 4515 转义 \ * ( ) NUL 五个字符，且先转义反斜杠
    教训: 结构完整性检查防不住语义注入。

16  fuzz 5000 次 0 崩溃，误以为解析器健壮
    现象: 5000 次变异全部"正常解析"
    原因: 解析器只按固定偏移读，不做任何边界校验，所以永远不会"异常"
    修法: 手动把长度字段改成 0xffff，验证它确实不校验
    教训: "没崩"和"没校验"是同一件事的两面，fuzz 结论必须结合代码假设。

17  ptrace attach 失败时的排查顺序
    顺序: yama ptrace_scope → CapEff 是否含 SYS_PTRACE → 目标是否 dumpable → seccomp
    实测: CapEff=0 但 attach 成功，因为目标是自己的子进程，yama scope 允许
    教训: "没有 capability"不等于"不能 ptrace"，父子关系是另一条通路。

18  /proc/pid/mem 读取抛 OverflowError
    现象: 某些地址 seek 后 read 抛溢出
    原因: 地址空间里有超大空洞，read 长度超过文件大小限制
    修法: 按区间分段读，单次上限 8MB，异常就跳过
    教训: 遍历地址空间必须容错，一个坏区间不该终止整个扫描。

19  第一次签发证书时 SAN 没写进去
    原因: 只用 CSR 里的 -addext，签发时没给 -extfile
    修法: 签发阶段显式 -extfile ext.cnf，把 SAN 再写一遍
    教训: CSR 里的扩展只是"请求"，最终以签发时的扩展文件为准。

20  脚本里子进程失败但被忽略，导致后续全部错
    现象: 前面 openssl 失败，后面报"文件不存在"，看起来像路径问题
    原因: 没检查 returncode
    修法: 每个 subprocess 后检查 code，非 0 立刻退出并打印 stderr
    教训: 流水线脚本必须在每一步断言成功，否则错误会在三步之后以另一种面貌出现。

21  sed 读大文件时 Broken pipe
    现象: sed: Broken pipe (os error 32)
    原因: 管道下游 head 提前关闭
    修法: 用 sed -n 'a,bp' 限定范围，不接 head
    教训: 处理 300KB 以上的文本时，先用行号定位再取段。

22  自实现 CTS 加密与 RFC 向量持续不符
    现象: 前一块对、后一块错，试了 5 种构造都不对
    原因: 我最初的推导（用后 16-r 字节填充）是错的，正确的是"尾块零填充 + 与前密文异或"
    修法: 用 RFC 输出反推：逐一枚举候选构造，命中后再回去核对原文
    教训: 算法细节记不清时，用官方向量反推比凭直觉写快十倍——
          但反推出来的实现必须再用另一组向量验证，否则只是拟合了一组数据。

========================================================================

========================================================================
§13.1 每条坑的"三行复现"（现象 → 命令 → 判定）
========================================================================

  下面这张表把 §13 的 22 条坑逐条绑定到一条可执行命令。
  凡是标"无命令"的，说明那条坑是"设计层面的错"，只能靠对照向量/规范发现。

  编号  一条命令                                    判定
  ----  -----------------------------------------  -------------------------------
  01    openssl req -x509 -newkey rsa:2048 -nodes \
          -keyout k -out c -subj /CN=t                报 .cnf 就 export OPENSSL_CONF=/dev/null
  02    sed -n '690,780p' rfc3962.txt               向量必须从原文取，不手打
  03    python3 scripts/red/v_crypto.py | sed -n '/E06/,/E07/p'
                                                    6/6 + 64/64 全过
  04    python3 -c "import sys;sys.path.insert(0,'scripts');import v_crypto as c;\
          k=c.nt_hash('x');b=c.rc4hmac_encrypt(k,2,b'abc');print(len(b))"
                                                    长度 = 24 + 明文，不是 24 + 明文 + 8
  05    python3 scripts/red/v_crypto.py | sed -n '/wrong usage/p'
                                                    "PASS wrong usage 被检出"
  06    python3 -c "import hashlib;hashlib.md4"      AttributeError → 用本卷内置实现
  07    python3 scripts/red/v_attack.py --file enterprise-attack.json | grep "\[A\]"
                                                    0.0% = 字段没了，不是覆盖差
  08    同上 | grep -A4 "\[D\]"                      全部 38 / 有效 0
  09    同上（内部会打印中间计数）                   空列表不能进 median
  10    python3 scripts/red/v_ja3.py | grep -c ja3       必须 3 个不同 md5
  11    同上，连跑两次比 md5                          同一配置两次必须相同
  12    python3 scripts/red/v_env.py | grep "raw socket"  False = 无 CAP_NET_RAW
  13    同上，看"实验可行性"段                        不可做就写"未测"
  14    ldd /bin/echo；strace -e write /bin/echo hi  证明它不走 puts
  15    python3 scripts/red/v_proto.py --section ldap    两个 filter 都 BALANCED
  16    python3 scripts/red/v_ntlmssp.py --fuzz 5000      朴素 0 拒绝 / 严格 >0
  17    python3 scripts/red/v_env.py | sed -n '/实验可行性/,$p'
                                                    父子 ptrace 与 capability 无关
  18    （写脚本时）分段读，单次 ≤8MB，"except 跳过"  坏区间不终止扫描
  19    openssl x509 -in esc1.crt -noout -ext subjectAltName
                                                    输出 "No extensions" = 签发没带 -extfile
  20    （写脚本时）每个 subprocess 检查 returncode   非 0 立刻退出并打印 stderr
  21    sed -n 'a,bp' file（不接 head）               避免 Broken pipe
  22    python3 scripts/red/v_crypto.py | sed -n '/E06b/p'
                                                    64/64 只能证明自洽，必须叠加官方向量

  ★ 这张表的用法：遇到任何"结果对不上"，先按编号找到对应的那条坑，
    跑那一条命令。80% 的情况三分钟内能定位，比通读代码快一个数量级。

========================================================================
§13.2 补强过程中新撞到的 8 个坑（编号 23-30，保留原样不改）
========================================================================

23  把 `python3 xx.py` 的工作目录当成"任意目录都可跑"
    现象: ModuleNotFoundError: No module named 'v_crypto'
    原因: 脚本之间互相 import，必须 cd 到 scripts/ 再跑（或设 PYTHONPATH）
    修法: cd scripts && python3 v_ticket.py
    教训: 交付物里的相对 import 要写进 README 的第一行，否则下一个人一定踩。

24  统计"有效对象"时忘了过滤 revoked/deprecated
    现象: 同一份 ATT&CK 数据，一个人算出 data-source=38，另一个人算出 0
    原因: 38 个对象全部被标记 deprecated，过滤后才是 0
    修法: 统计函数一律带 live() 语义，并把"全部/有效"两列都打出来
    教训: **数字不同往往不是谁错了，是谁都没写口径。** 口径先写，数字后谈。

25  usage 号记成了 padata-type
    现象: 按"PA-ENC-TIMESTAMP = 2"算 K1，checksum 永远错
    原因: padata-type=2 是"数据类型编号"，key usage=1 才是加密参数
    修法: 查 RFC 4120 §7.5.1 的 key usage 表，别查 padata-type 表
    教训: 同名不同义的两个编号，是最难自查的一类错误。

26  CS1/CS3 只做"旋转"不做"整块交换"
    现象: 长度是 16 的整数倍时，前 n-2 块全对，最后两块顺序反了
    原因: r=0 时 RFC 3962 仍要求交换最后两块，不能退化成普通 CBC
    修法: 在 r==0 分支里交换最后 32 字节的两段
    教训: "特殊情况"往往就是最常被跳过的那条分支。

27  fuzz 用随机比特，覆盖率极低
    现象: 跑了 10 万次没发现任何问题
    原因: 随机翻转几乎不改变长度/偏移字段，而漏洞都长在那里
    修法: 定向变异长度、偏移、嵌套计数、枚举值；再用 ASAN 跑
    教训: **变异的"方向"比变异的"数量"重要。**

28  把 "ConnectionRefused" 当成 "端口被过滤"
    现象: 报告写"目标端口被防火墙过滤"，实际对方回了 RST
    原因: RST = 明确关闭；timeout 才是过滤
    修法: 分别捕获 ConnectionRefusedError / socket.timeout
    教训: 网络三态必须分开写，混写会得出反向结论。

29  用 `head` 截断 sed 的输出
    现象: sed: Broken pipe (os error 32)
    原因: 下游提前关闭管道
    修法: `sed -n 'a,bp'` 直接限定范围，不接 head/tail
    教训: 大文件先定行号，再取段；流式截断在管道里是反模式。

30  把"脚本跑通"当成"结论成立"
    现象: 脚本 exit 0，报告直接引用数字
    原因: 跑通只说明没抛异常，不说明向量对上、口径正确
    修法: 每个脚本自带断言与通过判据（本卷 8 个脚本都有），失败返回非 0
    教训: **可执行 ≠ 可验证。** 有判据的脚本才是证据，没判据的只是跑了。

========================================================================
§13.3 坑的分类：哪一类最值得写下来
========================================================================

  按"危害 × 复现难度"排，前三类最值得沉淀：

    类别            例子            为什么值得写
    -------------   -------------   ------------------------------------------
    静默错误        字段名拼错、       不报错、结果错、看起来一切正常
                    usage 记错
    布局/顺序        CS1 vs CS3、      现象像"密钥错了"，排查方向全错
                    隐式标签 0xA0
    环境假设         缺 openssl.cnf、   换台机器就复现，但报错指向别处
                    工作目录依赖

  "会报错的坑"反而不值得写：报错信息本身就指向答案。
  **真正贵的是那些不报错、但结果已经错了的坑。**
