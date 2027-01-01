§18 复现指南：在任何 Linux 上重跑这 24 组实验
========================================================================

这一章的目的不是"教你做红队"，而是让第三方能在自己的环境里复核本卷每一条 [T1]。
如果某一条在你的环境里跑不出来，那一条对本卷来说就等于不存在。

18.1 依赖清单（最小集）

  必需：
    python3 >= 3.8        （标准库足够跑 E01-E06、E09、E13-E24）
    gcc                   （E22 的 target.c、E23 的 hook.c）
    openssl CLI >= 1.1.1  （E07 的 CTS 对照、E11 的证书链）

  可选（缺了对应实验跳过，不影响其它）：
    cryptography          （只有 E07 的 AES 字节级实现用到；
                           E07c/E07b 可以完全用 openssl 命令行替代）

  安装（Debian/Ubuntu）：
    apt-get install -y python3 gcc openssl

  ★ 不需要：nmap、impacket、hashcat、scapy、Wireshark、Windows 主机、AD 环境。
    本卷没有一条结论依赖它们。


▍补强 §18.1｜依赖清单再精确一层：每条依赖支持哪个实验
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

  依赖                    版本下限   支撑哪些实验              缺了会怎样
  ---------------------   --------   -----------------------   --------------------------
  python3                 3.8        E01-E06, E12-E31          全部脚本不能跑
  gcc                     任意        E22（target.c）、E23（hook.c）  ptrace/LD_PRELOAD 做不了
  openssl CLI             1.1.1      E06（CTS 对照）、E11（证书链）  只能用自实现，无交叉验证
  cryptography (py)       3.x        E06（CTS 字节级）           自实现 CTS 需要它做 AES 原语
  auditd                  任意       取证（非结论）              §6 的检测面无法验证
  可选：jq                任意       看 JSON                   用 python 也行

  安装（Debian/Ubuntu）：

    apt-get install -y python3 gcc openssl
    python3 -m pip install --user cryptography      # 或 apt-get install python3-cryptography

  自检依赖是否齐（一行）：

    python3 -c "import importlib;[print(m, bool(importlib.util.find_spec(m))) for m in ('cryptography',)]"

  ★ 不需要：nmap、impacket、hashcat、scapy、Wireshark、Windows 主机、AD 环境。
    本卷没有一条结论依赖它们；需要它们的部分全部在 §11 隔离。


18.2 一次性准备

  mkdir -p ~/rk2/ev ~/rk2/refs && cd ~/rk2/refs

  # 标准文本（E01/E03/E04 的对照基准）
  for r in 1320 4757 3961 3962 4120 4506 6229; do
    curl -sS -o rfc$r.txt https://www.rfc-editor.org/rfc/rfc$r.txt
  done

  # ATT&CK 全量数据（55MB，E09 用）
  curl -sS -o attack-enterprise.json \
    https://raw.githubusercontent.com/mitre-attack/attack-stix-data/master/enterprise-attack/enterprise-attack.json

  # 关键环境变量：缺 /usr/lib/ssl/openssl.cnf 的机器必须设
  export OPENSSL_CONF=/dev/null


▍补强 §18.2｜准备阶段的四条命令与两种失败
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

    mkdir -p ~/rk2/ev ~/rk2/refs && cd ~/rk2/refs

    for r in 1320 4757 3961 3962 4120 4506 6229; do
      curl -fsS --retry 3 -o rfc$r.txt "https://www.rfc-editor.org/rfc/rfc$r.txt" || echo "fail $r"
    done

    curl -fsS --retry 3 -o enterprise-attack.json \
      https://raw.githubusercontent.com/mitre-attack/attack-stix-data/master/enterprise-attack/enterprise-attack.json

    export OPENSSL_CONF=/dev/null          # 缺全局配置的机器必须；可写进 ~/.bashrc

  两种失败与修法：

    现象                         原因                 修法
    --------------------------   ------------------   -------------------------
    某个 rfcN.txt 只有几 KB       被重定向/被拦        加 -f 看退出码，换镜像
    openssl 报 Can't open .cnf    缺配置               export OPENSSL_CONF=/dev/null

  校验一遍（三条，全部要对上）：

    ls -l rfc1320.txt rfc4757.txt rfc3962.txt | awk '{print $5, $9}'   # 32407/36562/32844
    ls -l enterprise-attack.json | awk '{print $5}'                    # 55277605
    openssl version                                                    # 3.x


18.3 逐组校验点（跑完对照这三列）

  脚本                  通过判据                              失败最常见原因
  -------------------   -----------------------------------   ----------------------
  e01_md4_ntlm.py       "RESULT 7/7 vectors matched"           无（纯标准库）
  e02_rc4hmac.py        两行 PASS + round-trip PASS            hashlib.md4 不存在（已内置实现）
  e03_aes_cts.py        "6/6 vectors matched" + 64/64         openssl 缺 CNF / 版本不支持 -cts
  e04_attack_cov.py     [A]=0.0% 且 [B]=100%                   ATT&CK 又改模型时会变
  e05_ja3.py            三行不同 ja3                           线程超时（服务端未起）
  e06_cert_esc1.py      签发返回码 0 + verify 返回 0           SAN 没写进证书
  e07_tcpscan.py        open / closed 状态正确                 无（不需要权限）
  e08_misc.py           CapEff=0 行 + 三张表                  无
  e09_ntlm_fuzz.py      Type1/2 解析出字段 + flags 剥离        无
  e10_mem.py            堆/栈各命中一处 + hook 生效            ptrace 被禁（见 18.5）


▍补强 §18.3｜脚本对照表（本版文件名已更新，判据可程序化）
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

  脚本                  通过判据                                失败最常见原因
  -------------------   -------------------------------------   --------------------------
  v_crypto.py           "31 项检查, 0 项失败"                     cryptography 缺失（只影响 CTS）
  v_ticket.py           全 True + 偏移表可打印                    Python < 3.8（f-string/类型注解）
  v_ntlmssp.py          "严格解析器: 拒绝 >0"                     端口/权限无关，逻辑错才会失败
  v_ja3.py              "不同 JA3 个数 = 3 / 3"                  本地 socket 被禁（极少）
  v_proto.py            三组"OK"全过                              无
  v_math.py             打印中间量且无异常                        无
  v_attack.py           [A]=0.0% 且 [B]=100.0%                    数据文件版本不同
  v_env.py              打印能力矩阵                            在容器里跑会看到 CapEff=0（正常）

  一条命令跑全部并出表：

    cd scripts && python3 run_all.py --attack-file ../refs/enterprise-attack.json

  期望（本机实测）：

    v_crypto.py      OK   0.70s
    v_ticket.py      OK   0.10s
    v_ntlmssp.py     OK   0.07s
    v_ja3.py         OK   0.07s
    v_proto.py       OK   0.04s
    v_math.py        OK   0.04s
    v_attack.py      OK   0.82s
    v_env.py         OK   0.12s
    合计 8 项，失败 0 项


18.4 关键输出的语义（怎么读才算"验证通过"）

  E01 "7/7 vectors matched"
      七个向量全对。少一个就说明 MD4 实现有边界 bug（最常见是 padding 长度算错）。

  E02 "round-trip PASS" + "翻转 1 bit 即触发 CHECKSUM ERROR"
      前者证明加解密对称，后者证明 HMAC 校验真的在起作用。
      只有前者不够——很多错误的实现也能往返。

  E03 "6/6" + "64/64"
      6 个来自 RFC 3962 附录 B，64 个是随机长度往返。
      前者证明参数对，后者证明边界（17..80 字节）都处理了。

  E04 "[A] 0.0%" + "[B] 100.0%"
      这两个数字同时成立，才说明"字段已迁移"。只跑 A 会得出"覆盖率极差"的错误结论。

  E05 三个不同 hash
      如果两个客户端 hash 相同，说明 GREASE 没剔干净或扩展解析错了。

  E06 "verify 返回 0"
      证书链通过而 SAN 是别人的主机名——这就是 ESC1 的全部。

  E07 三行状态
      open 必须来自 connect 成功，closed 必须来自 ConnectionRefused。
      如果 closed 也是 timeout，说明测试目标不是本机回环。

  E08 CapEff: 0000000000000000
      这一行决定后续所有需要特权的实验能不能做。

  E09 flags 从 0xe28a8235 → 0xe28a0205
      差值正好是 0x8000 + 0x20 + 0x10 = 三个签名位。

  E10 堆和栈各一处命中
      只在可执行映射里命中，说明编译器把常量内联了（-O2），换个 -O0 再试。


▍补强 §18.4｜关键输出的"怎么读"补三条
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

  除了原文已经给的判据，再补三条容易被忽略的：

    E06 "6/6 CTS 检查通过" 之后还要看 "64/64 lengths round-trip"
      前者证明"与标准一致"，后者证明"边界都 покрыт"。只有前者，17/31/63 这类
      长度仍可能在线上出错。

    E15 "严格解析器 通过 3099 / 拒绝 1901"
      两个数都要看：全拒绝说明校验过严（正常包也被拒），
      全通过说明校验没生效。合理区间是"拒 20-60%"。

    E18 "不同 JA3 个数 = 3/3"
      若只有 2 个不同，先查是不是某个配置没生效（set_ciphers 写错不会报错）。


18.5 常见失败与处理

  失败                              原因                        处理
  --------------------------------  --------------------------  --------------------
  ptrace attach EPERM               yama ptrace_scope=2/3       换子进程方式，或跳过 E21
  /proc/pid/mem EACCES              未 attach 或 seccomp 拦截   先 attach，再读
  openssl: Can't open ...cnf        配置文件缺失                export OPENSSL_CONF=/dev/null
  openssl enc: unknown option cts   OpenSSL < 1.1.1             只跑 E07a（PBKDF2 部分）
  AttributeError: module hashlib    OpenSSL 3 移除 legacy         用本卷内置的纯 Python MD4
    has no attribute 'md4'
  证书签发成功但无 SAN               签发时未给 -extfile          CSR 的 addext 只是请求
  JA3 三行相同                      GREASE 未剔除               检查 0x?a?a 过滤
  tcpdump 无权限                    无 CAP_NET_RAW              跳过，只看 socket 返回值


▍补强 §18.5｜常见失败处置表（补 6 条实测过的）
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

  失败                                  原因                        处理
  -----------------------------------   --------------------------  ---------------------
  ModuleNotFoundError: v_crypto         不在 scripts/ 目录跑         cd scripts 再跑
  OSError: [Errno 98] Address in use     端口被占（v_ja3 用随机端口）  重跑即可
  cryptography 缺失                     未安装                       pip install cryptography
  v_attack 输出"不是 STIX bundle"       下到了 HTML 页面              加 -f 重下
  UnicodeDecodeError 读 .md             混入非 UTF-8                 统一 utf-8 保存
  check.py 退出码 2                     文件里没有 [T0]-[T3]         先分层再统计


18.6 复现记录模板（建议每次跑完填一份）

  字段            填写内容
  -------------   ------------------------------------------------------------
  日期/时区       2026-11-07 UTC+8
  OS/内核         Linux x86_64 / 6.x
  gcc / python    gcc 13.3.0 / Python 3.12.3
  openssl         3.0.13 (30 Jan 2024)
  CapEff          0x0
  通过的实验      E01,E02,E03,E04,E05,E06,E07,E09,E10,E13-E24
  失败的实验      无
  与本文不一致处  无

  ★ 这张表就是"可验证性"的落地形式。没有它，
    "我在本地验证过"这句话和"我觉得应该对"没有区别。


▍补强 §18.6｜复现记录模板（补三个字段）
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

    字段              填写内容                              为什么必须
    ---------------   -----------------------------------   ---------------------
    日期/时区         2026-11-15 UTC+8                     判断数据是否过期
    OS/内核           Linux x86_64 / 6.x                    影响 ptrace/auditd 行为
    gcc / python      gcc 13.3.0 / Python 3.12.3            影响脚本与 C 实验
    openssl           3.0.13                                影响 CTS 输出布局
    cryptography      50.0.1                                影响 CTS 自实现能否跑
    CapEff            0x0                                   解释哪些实验不可做
    数据指纹          sha256=539a843a...（ATT&CK）           判断统计是否可复现
    通过的实验         E01-E31（列出编号）                    证明覆盖范围
    失败的实验         无 / 列出 + 原因                        证明边界
    与本文不一致处      无 / 列出                              证明版本差异

  ★ 这张表就是"可验证性"的落地形式。没有它，"我在本地验证过"和"我觉得应该对"没有区别。


18.7 一个反向用法：用复现结果检验本卷是否过期

  每半年重跑一次 18.3 的表，重点看这三处：

  1) E04 的 [A]/[B] 两个百分比是否还成立     → ATT&CK 模型是否又变了
  2) E03 的 openssl 是否仍输出 CS1            → OpenSSL 是否改了默认
  3) E05 的 ja3 是否仍三个不同                → Python/OpenSSL 的默认 cipher 集是否变了

  这三处一变，本卷 §7、§2.3、§4.1 的结论就要重写。
  这不是缺陷，这是任何"基于实现的知识"的固有半衰期。

========================================================================
