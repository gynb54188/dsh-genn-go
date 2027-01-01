§3 证书与 PKI：ADCS 的数学条件，不是工具条件
========================================================================

3.1 ESC1 的全部条件，用 OpenSSL 复现 [T1]

坊间描述 ESC1 时通常说"模板允许 enrollee supplies subject"。
这句话等价于什么？E11 用纯 OpenSSL 把它跑了一遍：

  CA 生成: 0
  == E11 ADCS ESC1 条件复现 ==
  签发返回码: 0 | 错误输出: Certificate request self-signature ok
  subject=CN = lowpriv-user

  签发出来的证书关键字段:
      Issuer: CN = CORP-ROOT-CA, DC = corp, DC = local
      Not After : Nov  7 08:17:50 2027 GMT
      Subject: CN = lowpriv-user
      CA:FALSE
      X509v3 Extended Key Usage: clientAuth, serverAuth
      X509v3 Subject Alternative Name:
      DNS:dc01.corp.local, DNS:ca01.corp.local, IP Address:10.0.0.10

  链校验: 0 esc1.crt: OK
    esc1.crt   -> subject=CN = lowpriv-user
                  SAN: DNS:dc01.corp.local, DNS:ca01.corp.local, IP:10.0.0.10
    nosan.crt  -> subject=CN = dc01.corp.local | No extensions in certificate

  这三行说完了 ESC1 的全部：
  (1) 请求者的 Subject 是 CN=lowpriv-user（低权身份），
  (2) 但 SAN 里写着 dc01.corp.local（域控），
  (3) 而证书链校验通过（openssl verify 返回 0）。

  "证书合法"与"证书主体身份正确"是两件事。检测方如果只看"证书是否由企业 CA 签发"，
  这一整类攻击全部漏掉。


▍补强 §3.1｜ESC 系列的判定位与 OpenSSL 的逐条复现
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

  ESC1 的"全部条件"，拆成四个必须同时成立的位（少一个就不成立）：

    条件                          查法                              危险值
    ---------------------------   --------------------------------  -----------------
    模板允许请求者提供 Subject     模板 msPKI-Certificate-Name-Flag   0x00010000
                                 （CT_FLAG_ENROLLEE_SUPPLIES_SUBJECT）
    模板允许客户端认证 EKU         模板 pKIExtendedKeyUsage           clientAuth
    无审批（不需要 CA 管理员签）   模板 mspki-Enrollment-Flag         0x00000000
    低权用户对该模板有 Enroll 权限  模板 ACL                           有 Enroll

  四个位的来源是 AD 里的两个对象（[T0]，属性名照抄，别记中文）：
    CN=Certificate Templates,CN=Public Key Services,CN=Services,CN=Configuration,DC=...
    msPKI-Certificate-Name-Flag / pKIExtendedKeyUsage / mspKI-Enrollment-Flag / nTSecurityDescriptor

  证书侧的最小复现（三条命令，可完整重跑；退出码 0 才算过）：

    export OPENSSL_CONF=/dev/null                     # 本机缺全局配置时必须（见 §13 坑 01）

    openssl req -x509 -newkey rsa:2048 -nodes -days 3650 \
      -keyout ca.key -out ca.crt \
      -subj "/CN=CORP-ROOT-CA/DC=corp/DC=local" \
      -addext "basicConstraints=critical,CA:TRUE" \
      -addext "keyUsage=critical,keyCertSign,cRLSign"

    openssl req -newkey rsa:2048 -nodes -keyout req.key -out req.csr \
      -subj "/CN=lowpriv-user" \
      -addext "subjectAltName=DNS:dc01.corp.local,IP:10.0.0.10"

    printf 'subjectAltName=DNS:dc01.corp.local,DNS:ca01.corp.local,IP:10.0.0.10\n' > ext.cnf
    openssl x509 -req -in req.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
      -days 365 -out esc1.crt -extfile ext.cnf

    openssl verify -CAfile ca.crt esc1.crt            # → esc1.crt: OK（退出码 0）
    openssl x509 -in esc1.crt -noout -ext subjectAltName   # → 必须看到 dc01.corp.local

  参数逐个解释（这些是"命令能不能跑通"的关键，不是可选项）：

    -nodes                 私钥不加密（脚本里必须，否则会卡在输入口令）
    -addext                CSR 里"请求"扩展；**签发时不生效**
    -extfile ext.cnf       签发时真正写进证书的扩展；SAN 靠这一条
    -CAcreateserial        首次签发自动生成 .srl，缺了会报错
    -ext subjectAltName    只打印 SAN，比 -text 干净，适合 grep 判定


3.2 可执行的最小复现步骤（无 AD 环境也能验证）

  关键只有一条：签发时用 -extfile 把请求者提供的 SAN 原样写入。

  openssl req -newkey rsa:2048 -nodes -keyout req.key -out req.csr \
      -subj "/CN=lowpriv-user" \
      -addext "subjectAltName=DNS:dc01.corp.local,IP:10.0.0.10"
  openssl x509 -req -in req.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
      -days 365 -out esc1.crt -extfile ext.cnf

  这一步在真实 ADCS 里对应的是模板标志位 CT_FLAG_ENROLLEE_SUPPLIES_SUBJECT
  （值 0x00010000）。判断一个模板是否危险，看的就是这个位 + 审批要求 + 模板 ACL。


▍补强 §3.2｜从"我签出来了"到"我知道它为什么危险"的四步判定
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

  按顺序做，每步都有可观测输出，任何一步失败就停在那里：

    步骤              命令/检查                                通过判据
    ---------------   -------------------------------------   -------------------------
    1 链有效          openssl verify -CAfile ca.crt esc1.crt   退出码 0，输出 OK
    2 主体是低权      openssl x509 -noout -subject             CN = lowpriv-user
    3 SAN 是高价值    openssl x509 -noout -ext subjectAltName  含 dc01 / IP 10.0.0.10
    4 EKU 可用于认证   openssl x509 -noout -ext extendedKeyUsage 含 clientAuth

  四个都成立 = ESC1 的证书侧条件成立。缺第 3 步，这只是一张普通证书。

  失败处置（实测过的四种）：
    现象                                  原因                        修法
    -----------------------------------   --------------------------  ---------------------
    verify 返回 2，报 unable to get       CA 证书没有 CA:TRUE          重建 CA 时加 basicConstraints
      issuer certificate
    证书里没有 SAN                        CSR 的 -addext 不是"最终扩展" 签发时加 -extfile
    签发报 Can't open .../openssl.cnf     容器缺全局配置               export OPENSSL_CONF=/dev/null
    -ext subjectAltName 输出 No extensions 签发时没带 -extfile          重签，别改 CSR

  ★ 第 2、3 步的组合是这个漏洞的全部：**链合法 ≠ 主体正确。**
    检测如果只判"证书由企业 CA 签发"，这一类全漏。


3.3 检测侧的落点（按可靠性排序）[T0]

  1) CA 审计日志：证书请求里 SAN 与请求者身份不一致。这是唯一直接证据。
  2) 模板属性导出：certipy/PSPKI 都能读，但前提是你有读权限；这一项是"预防"不是"检测"。
  3) 证书本身：有效期异常长、EKU 同时含 clientAuth+serverAuth、SAN 含多个高价值主机名。
     这三项组合的误报率仍然很高（正常的 web 服务器证书也长这样）。

  E11 的证书指纹（可对照）：
    sha256 = 0C:0E:F4:F6:B2:C0:7B:DE:78:61:A1:BF:72:AD:CB:E6:
             87:EE:39:14:59:B2:D8:F0:0D:6B:41:5C:76:BA:CD:8D
    serial = 5812EFF530E1E744B0A2E73CDCCE3A8742D14EE7


▍补强 §3.3｜检测侧的三条落点，各给一个可执行的取数方式
  [T0] 本节给的是字段名与检查方法（文档级）；本卷无 Windows/AD 环境，命令未在本机执行

  优先级 1：CA 的审计日志（唯一直接证据）

    事件      含义                     关键字段
    -------   ----------------------   ------------------------------------------
    4886      证书服务收到证书申请      RequesterName、Attributes、RequestID
    4887      证书服务批准并颁发证书    RequestID、SubjectName、SAN 相关内容

    取数（在 CA 主机上）：
      wevtutil qe Security /q:"*[System[(EventID=4886 or EventID=4887)]]" /c:50 /f:text

    判定：证书 Subject 或 SAN 中出现"与 RequesterName 不一致"的高价值主机名。

  优先级 2：模板属性（这是"预防"，不是"检测"）
    取数：certutil -v -template          # 在 CA 上导出全部模板属性
    判定：msPKI-Certificate-Name-Flag & 0x00010000 且 无审批 且 有 clientAuth

  优先级 3：证书本身（误报率高，只能当线索）
    三个特征组合：有效期异常长 + EKU 同时含 clientAuth/serverAuth + SAN 多主机名
    取数：Get-ChildItem Cert:\LocalMachine\My | Format-List Subject,NotAfter,Extensions

  ★ 三者关系：1 能证明"发生了什么"，2 能证明"为什么会发生"，3 只能提示"可能发生了"。
    报告里把 3 写成结论，是最常见的过度断言。


3.4 一个容易忽略的限制 [T0]

  PKINIT（用证书换 TGT）要求 KDC 信任这张证书的签发链，并且证书要有
  id-pkinit-KPKdc EKU 或至少 clientAuth。E11 里签发的证书只带
  serverAuth+clientAuth，所以它能通过 TLS 客户端认证，但**不一定**能换到 TGT。
  这两件事在文档里常被混为一谈，实际是两个独立条件。

========================================================================


▍补强 §3.4｜PKINIT 的两个独立条件（附 OID 速查）
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

  "证书能换 TGT"需要同时满足：

    条件                       判定位置                      不满足的表现
    ------------------------   ---------------------------   -------------------------
    KDC 信任签发链             KDC 的 NTAuthCertificates    KDC_ERR_CERTIFICATE_MISMATCH
                               （AD 对象，非文件）
    证书带认证类 EKU           证书 extensions              KDC_ERR_CLIENT_REVOKED
                                                            或 KDC_ERR_POLICY

  EKU OID 速查（写脚本时用 OID，不要用显示名）：

    clientAuth                 1.3.6.1.5.5.7.3.2
    serverAuth                 1.3.6.1.5.5.7.3.1
    smartcardLogon             1.3.6.1.4.1.311.20.2.2
    id-pkinit-KPKdc            1.3.6.1.5.2.3.5

  一条命令看 OID（比看名字可靠）：

    openssl x509 -in esc1.crt -noout -ext extendedKeyUsage
    openssl x509 -in esc1.crt -noout -text | grep -A1 "Extended Key Usage"

  ★ 所以"能通过 TLS 客户端认证"和"能换 Kerberos TGT"是两个结论，
    报告里必须分开写，否则会得出"这张证书可以直接打域控"的错误推断。


