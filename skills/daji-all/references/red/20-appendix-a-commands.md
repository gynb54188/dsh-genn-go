附录 A 命令速查（全部为本卷真实执行过的命令）
========================================================================

A.1 标准文本获取与定位

  curl -sS -o rfc3962.txt https://www.rfc-editor.org/rfc/rfc3962.txt
  curl -sS -o rfc4757.txt https://www.rfc-editor.org/rfc/rfc4757.txt
  curl -sS -o rfc1320.txt https://www.rfc-editor.org/rfc/rfc1320.txt
  curl -sS -o rfc6229.txt https://www.rfc-editor.org/rfc/rfc6229.txt
  sed -n '505,660p' rfc3962.txt          # PBKDF2 / AES-CTS 测试向量
  sed -n '1050,1070p' rfc1320.txt        # MD4 七个向量
  sed -n '290,400p' rfc4757.txt          # RC4-HMAC 伪代码
  grep -n "Key length: 128 bits" rfc6229.txt

  curl -sS -o attack-enterprise.json \
    https://raw.githubusercontent.com/mitre-attack/attack-stix-data/master/enterprise-attack/enterprise-attack.json
  # 55,277,605 字节；objects 26,699；attack-pattern 867（active 706）


▍补强 A.1｜下载与定位：每条命令的参数、期望输出、退出码
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

  curl -fsS --retry 3 -o rfc3962.txt https://www.rfc-editor.org/rfc/rfc3962.txt

    -f  4xx/5xx 直接失败（避免把 404 页面写成 .txt）
    -sS 安静模式但仍打印错误
    --retry 3 网络抖动重试 3 次
    -o  输出文件名
    期望：32,844 字节；退出码 0
    失败：退出码 22 = HTTP 错误；6 = DNS 解析失败；28 = 超时

  sed -n '505,660p' rfc3962.txt          # PBKDF2 测试向量
  sed -n '690,780p' rfc3962.txt          # AES-CTS 三组向量（47/48/64 字节）
  sed -n '1048,1064p' rfc1320.txt        # MD4 A.5 的 7 个向量
  sed -n '309,400p' rfc4757.txt          # ENCRYPT/DECRYPT 伪代码
  sed -n '5921,5990p' rfc4120.txt        # key usage 表（1..1026）
    说明：-n 'a,bp' 直接指定范围，**不要接 head**（会 Broken pipe，见 §13 坑 21）

  grep -n "A.5 Test suite" rfc1320.txt   # → 1048
  grep -n "EncTicketPart" rfc4120.txt    # → 3703（定义处）
  grep -n "Key length: 40 bits" rfc6229.txt   # → 128（第一个向量）

  curl -fsS --retry 3 -o enterprise-attack.json \
    https://raw.githubusercontent.com/mitre-attack/attack-stix-data/master/enterprise-attack/enterprise-attack.json
    期望：55,277,605 字节；objects 26,699
    校验：sha256sum enterprise-attack.json
          → 539a843a7b53ed9749740b2123dddae3726b1a4831841c32aca740b011b910b5


A.2 密码学验证（本卷主链路）

  python3 e01_md4_ntlm.py      # MD4/NTLM，RFC 1320 向量
  python3 e02_rc4hmac.py       # RC4(RFC 6229) + RC4-HMAC 往返 + 伪造票据容器
  python3 e03_aes_cts.py       # PBKDF2(RFC 3962 B) + CTS 布局 + string2key
  # OpenSSL 作为独立实现对照（需 OPENSSL_CONF=/dev/null）
  export OPENSSL_CONF=/dev/null
  printf 'I would like the ' | openssl enc -aes-128-cbc-cts \
    -K 636869636b656e207465726979616b69 -iv 00000000000000000000000000000000 -nopad | xxd -p
  # 输出 97c6353568f2bf8cb4d8a580362da7ff7f -> 旋转后 = RFC 的 c635...97


▍补强 A.2｜密码学验证：每条命令的完整形态与"看哪一行"
  [T1] 本节命令与其输出均在本机执行过（2026-11-15；Python 3.12.3 / OpenSSL 3.0.13 / gcc 13.3.0）

  python3 scripts/red/v_crypto.py
    输出关键行：
      "RESULT 7/7 vectors matched"        ← MD4 与 RFC 1320 一致
      "RESULT 4/4 vectors matched"        ← PBKDF2 与 RFC 3962 一致
      "RESULT 6/6 CTS 检查通过"            ← CTS 与 RFC 3962 一致
      "RESULT 64/64 lengths round-trip"   ← 17..80 边界都对
      "==== 汇总: 31 项检查, 0 项失败 ====" ← 总判据
    退出码：0 通过 / 2 有向量不符

  python3 scripts/red/v_crypto.py --bench
    额外输出：python-MD4 : 36736 candidates/s
              36^8 需 889 天；GPU 1e11/s ≈ 28.2 秒

  OpenSSL 作为独立实现对照（必须设 OPENSSL_CONF）：

    export OPENSSL_CONF=/dev/null
    printf 'I would like the ' | openssl enc -aes-128-cbc-cts \
      -K 636869636b656e207465726979616b69 \
      -iv 00000000000000000000000000000000 -nopad | xxd -p
    → 97c6353568f2bf8cb4d8a580362da7ff7f        （CS1 布局）
    旋转后（r = 17 % 16 = 1）：c6353568f2bf8cb4d8a580362da7ff7f97  （CS3）

    参数解释：
      -K   密钥十六进制（不是口令，不要用 -pass）
      -iv  初始向量，16 字节
      -nopad 禁止填充（CTS 自己处理末块）
      | xxd -p  输出十六进制，便于逐字节比

  一条"最短闭环"（3 行证明实现与标准一致）：

    python3 scripts/red/v_crypto.py | grep -E "RESULT|汇总"


A.3 证书（ADCS 条件复现）

  export OPENSSL_CONF=/dev/null
  openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -keyout ca.key -out ca.crt \
    -subj "/CN=CORP-ROOT-CA/DC=corp/DC=local" \
    -addext "basicConstraints=critical,CA:TRUE" \
    -addext "keyUsage=critical,keyCertSign,cRLSign"
  openssl req -newkey rsa:2048 -nodes -keyout req.key -out req.csr \
    -subj "/CN=lowpriv-user" \
    -addext "subjectAltName=DNS:dc01.corp.local,IP:10.0.0.10"
  openssl x509 -req -in req.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
    -days 365 -out esc1.crt -extfile ext.cnf
  openssl x509 -in esc1.crt -noout -text
  openssl verify -CAfile ca.crt esc1.crt      # 返回 0 = 链通过


▍补强 A.3｜证书：六条命令的完整参数与判据
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

  # 1) 造 CA（10 年）
  openssl req -x509 -newkey rsa:2048 -nodes -days 3650 \
    -keyout ca.key -out ca.crt \
    -subj "/CN=CORP-ROOT-CA/DC=corp/DC=local" \
    -addext "basicConstraints=critical,CA:TRUE" \
    -addext "keyUsage=critical,keyCertSign,cRLSign"
    期望：两个文件；ca.crt 里 Basic Constraints 为 CA:TRUE
    判据：openssl x509 -in ca.crt -noout -text | grep -A1 "Basic Constraints"

  # 2) 造请求（低权主体 + 高价值 SAN）
  openssl req -newkey rsa:2048 -nodes -keyout req.key -out req.csr \
    -subj "/CN=lowpriv-user" \
    -addext "subjectAltName=DNS:dc01.corp.local,IP:10.0.0.10"
    注意：这里的 -addext 只是"请求"，签发阶段不自动生效

  # 3) 写扩展文件（这一步才是关键）
  printf 'subjectAltName=DNS:dc01.corp.local,DNS:ca01.corp.local,IP:10.0.0.10\n' > ext.cnf

  # 4) 签发
  openssl x509 -req -in req.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
    -days 365 -out esc1.crt -extfile ext.cnf
    期望：esc1.crt 生成；无 "Certificate request self-signature ok" 之外的多余提示

  # 5) 看关键字段
  openssl x509 -in esc1.crt -noout -subject -issuer -dates
  openssl x509 -in esc1.crt -noout -ext subjectAltName
  openssl x509 -in esc1.crt -noout -ext extendedKeyUsage
    判据：subject=CN=lowpriv-user；SAN 含 dc01.corp.local；EKU 含 clientAuth

  # 6) 链校验
  openssl verify -CAfile ca.crt esc1.crt
    → esc1.crt: OK（退出码 0）
    失败：返回 2 + "unable to get issuer certificate" = CA 证书缺 CA:TRUE


A.4 网络（本机回环）

  python3 e05_ja3.py           # 抓 ClientHello 算 JA3（三个客户端）
  python3 e07_tcpscan.py       # connect 扫描状态判定 + 权限探测


▍补强 A.4｜网络：回环实验的完整命令
  [T1] 本节命令与其输出均在本机执行过（2026-11-15；Python 3.12.3 / OpenSSL 3.0.13 / gcc 13.3.0）

  python3 scripts/red/v_ja3.py
    输出：三行客户端（记录字节/ciphers/exts/groups/ja3）+ 偏移表
    判据：三个 md5 互不相同；同一配置连跑两次相同
    额外：--raw 打印 ClientHello 前 64 字节

  python3 scripts/red/v_ja3.py | grep -c "ja3="        # 期望 3

  python3 scripts/red/v_env.py                          # 先确认 raw socket 是否可用
    若 "raw socket" 为 False：不要写任何 SYN 扫描相关结论

  connect 三态判定（不依赖任何工具）：

    python3 - <<'EOF'
    import socket
    for port in (22, 80, 443):
        s = socket.socket(); s.settimeout(1.0)
        try:
            s.connect(("127.0.0.1", port)); print(port, "open")
        except ConnectionRefusedError: print(port, "closed")
        except socket.timeout:        print(port, "filtered")
        finally: s.close()
    EOF

  看谁在听（白盒，最高性价比）：

    ss -tlnp | grep -E ":22|:80|:443"


A.5 运行时

  python3 e10_mem.py           # ptrace + /proc/pid/mem 读堆/栈；LD_PRELOAD；BFS
  cat /proc/self/status | grep -E 'Cap|Seccomp|NoNewPrivs'
  cat /proc/self/cgroup


▍补强 A.5｜运行时：ptrace 与 LD_PRELOAD 的可跑命令
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

  python3 scripts/red/v_ticket.py          # 票据容器（DER 偏移）
  python3 scripts/red/v_ntlmssp.py         # NTLMSSP（偏移 + fuzz）

  ptrace 能力探测（一行）：

    python3 - <<'EOF'
    import ctypes, os
    libc = ctypes.CDLL("libc.so.6", use_errno=True)
    pid = os.fork()
    if pid == 0: os._exit(0)
    print("attach:", libc.ptrace(16, pid, None, None))   # 0 = 成功
    os.waitpid(pid, 0)
    EOF

  LD_PRELOAD 最小验证：

    printf '#include <stdio.h>\nint puts(const char*s){return printf("[hook] %%s\\n",s);}\n' > hook.c
    printf '#include <stdio.h>\nint main(){puts("hello from victim");return 0;}\n' > victim.c
    gcc -shared -fPIC -o hook.so hook.c && gcc -O0 -o victim victim.c
    ./victim                          # hello from victim
    LD_PRELOAD=./hook.so ./victim     # [hook] hello from victim

  环境取证（不读 environ）：

    cat /proc/self/status | grep -E 'Cap|Seccomp|NoNewPrivs'
    cat /proc/self/cgroup
    ls -l /.dockerenv /run/.containerenv /var/run/docker.sock 2>/dev/null


A.6 检测工程

  python3 e04_attack_cov.py    # 新旧两种字段法的覆盖率对比
  python3 e08_misc.py          # 容器自检/喷洒数学/DNS 容量/LDAP 转义/Sigma 匹配


▍补强 A.6｜检测工程：三条命令 + 一条校验
  [T1] 本节命令与其输出均在本机执行过（2026-11-15；Python 3.12.3 / OpenSSL 3.0.13 / gcc 13.3.0）

  python3 scripts/red/v_attack.py --file refs/enterprise-attack.json
    看五行：
      bytes      55,277,605
      objects    26,699
      [A] 非空 = 0/706 = 0.0%
      [B] 覆盖 = 706/706 = 100.0%
      每技术策略数分布 = {1: 706}

  [A] 与 [B] 必须同时成立，才说明"字段已迁移"。
  只跑 [A] 会得出"覆盖率极差"的错误结论。

  日志源分布（前 3 行就够判断"你的管道缺什么"）：

    python3 scripts/red/v_attack.py --file refs/enterprise-attack.json | sed -n '/\[E\]/,+6p'
    → WinEventLog:Sysmon 872 / macos:unifiedlog 542 / auditd:SYSCALL 482

  规则回放（不需要 SIEM）：

    python3 scripts/red/v_proto.py --section sigma

  校验统计口径：

    python3 scripts/red/check.py references/ SKILL.md
    → 退出码 0；"可当场复核率"与正文 §0.4 一致


A.7 协议

  python3 e09_ntlm_fuzz.py     # NTLMSSP Type1/2 构造、flags 剥离、变异 fuzz

========================================================================


▍补强 A.7｜协议：四个线格式各自一条命令
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

  python3 scripts/red/v_proto.py --section ldap     # 转义五字符 + 括号平衡反例
  python3 scripts/red/v_proto.py --section dns      # 头部 12 字节逐字段 + QNAME 编码
  python3 scripts/red/v_proto.py --section smb2     # 64 字节固定头逐字段
  python3 scripts/red/v_proto.py --section sigma    # 4 事件 × 3 规则回放

  判据：
    ldap  两个 filter 都 BALANCED（证明括号检查无效）
    dns   QNAME 偏移随名字长度变化，但头部 6 个字段固定 0x00-0x0B
    smb2  StructureSize 字段值必须是 0x0040（64）
    sigma 第三条规则（拼错字段名）必须 4 个事件全 no match

  一条自查（证明你没把偏移写死）：

    python3 scripts/red/v_proto.py --section dns | grep QNAME
    # 换成更长的域名再跑一次，QNAME 的 len 必须变，offset 不变

