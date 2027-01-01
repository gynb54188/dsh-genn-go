§14 攻击动作的遥测映射：从"做了什么"到"留下什么"
========================================================================

这一章是本卷对 LLM 语料最有价值的部分。理由：只教命令的语料，模型学到的是
"怎么打"；只有把每个动作和它对产生的日志字段绑在一起，语料才同时教会"怎么被看见"。

格式约定：
  技术编号（ATT&CK）→ 动作 → 主要日志源 → 关键字段 → 检测逻辑 → 误报来源
  字段名取自 [T0] 微软审计文档/MS-NLMP/MS-ADTS；EventID 与字段的对应关系可查。

14.1 凭据获取类

  T1558.003 Kerberoasting
    动作: 请求带 SPN 的服务票据（RC4）
    日志: 4769 (Kerberos Service Ticket Operations)
    字段: TicketEncryptionType(0x17=RC4, 0x12=AES256), ServiceName, TargetUserName,
          IpAddress, Status
    逻辑: 单账户在短时间窗内 4769 数量 × RC4 占比 × 不同 $ 结尾服务名数
    误报: 老应用强制 RC4；监控系统周期性枚举 SPN；服务账号批量登录
    备注: 只看"0x17"会淹掉；必须叠加"同一账户短时间内多个不同服务名"这个维度。

  T1558.001 黄金票据
    动作: 用 krbtgt 密钥伪造 TGT
    日志: 4769（krbtgt）、4624（LogonType 3）、本地 4768
    字段: ServiceName=krbtgt, TicketOptions, TicketEncryptionType, 源 IP
    逻辑: 无对应 4768 却有 4769/使用；票据 lifetime 异常（>10 小时）；
          源主机不在域内
    误报: 时钟漂移；KDC 故障导致 4768 缺失；跨域信任
    备注: 黄金票据最难的地方是"看起来完全正常"，检测必须依赖"票据生命周期"
          和"前置 4768 是否存在"这类元数据。

  T1550.002 Pass the Hash
    动作: 用 NT hash 直接认证
    日志: 4624 LogonType=3, AuthenticationPackageName=NTLM
    字段: TargetUserName, WorkstationName, IpAddress, LogonProcessName,
          KeyLength, ImpersonationLevel
    逻辑: 服务账号出现"来源主机名与历史基线不符"的 NTLM 网络登录
    误报: 老应用、打印机扫描、NAS 共享、备份软件
    备注: 单条 4624 几乎无信息量；必须建立"账号→常用来源主机"基线。

  T1003.001 LSASS 内存
    动作: 打开 lsass 进程读取内存
    日志: Sysmon EventID 10 (ProcessAccess)
    字段: SourceImage, TargetImage=lsass.exe, GrantedAccess (0x1010/0x1410 等),
          CallTrace
    逻辑: 非白名单进程以含 VM_READ 的权限打开 lsass
    误报: 杀软、EDR 自身、备份、故障转储、Windows Defender
    备注: GrantedAccess 的位掩码含义见 [T0] Windows 访问权限文档；
          0x1010 与 0x1410 是最常被引用的两个值，但白名单必须按环境实测。


▍补强 §14.1｜凭据获取类：字段、取值、查询三段式
  [T0] 本节给的是字段名与检查方法（文档级）；本卷无 Windows/AD 环境，命令未在本机执行

  T1558.003 Kerberoasting

    字段与取值（Windows 安全日志 4769）：
      TicketEncryptionType  0x17 = RC4-HMAC(MD5)，0x12 = AES256-SHA1，0x13 = AES128
      ServiceName           服务主体名；机器账号以 $ 结尾
      TargetUserName        请求者
      IpAddress / IpPort    请求来源（0.0.0.0 表示本机）
      Status                0x0 = 成功；0x6 = 客户端不存在

    查询（XPath，wevtutil 可直接用）：
      wevtutil qe Security /q:"*[System[(EventID=4769)]] and *[EventData[Data[@Name='TicketEncryptionType']='0x17']]" /c:20 /f:text

    查询（KQL）：
      SecurityEvent | where EventID == 4769 and TicketEncryptionType == "0x17"
      | summarize Tickets=count(), Services=dcount(ServiceName) by TargetUserName, bin(TimeGenerated,10m)
      | where Services >= 5

    判定顺序（先粗后细，避免一上来就被老应用淹掉）：
      1) 只看 0x17  → 误报极高
      2) 加"服务名以 $ 结尾" → 中等
      3) 加"同一账户 10 分钟内 ≥5 个不同服务名" → 可用

  T1558.001 黄金票据

    字段：ServiceName=krbtgt、TicketOptions、TicketEncryptionType、EndTime
    三个可用判据（按可靠性）：
      1) 有 4769（用票据）但同一主机没有对应的 4768（发 TGT）——最硬
      2) 票据 lifetime 异常（默认域策略 10 小时，明显超出可疑）
      3) 请求源主机不在域内网段
    误报来源：时钟漂移、KDC 故障、跨域信任、日志丢失（4768 缺失最常见的原因是采集中断）

  T1550.002 Pass the Hash

    字段：4624 的 LogonType=3、AuthenticationPackageName=NTLM、WorkstationName、IpAddress、
          LogonProcessName、KeyLength、ImpersonationLevel
    判据：服务账号的"来源主机"落在历史基线之外（所以必须有基线表）
    误报：打印扫描、NAS、备份、老 ERP

  T1003.001 LSASS 访问

    Sysmon EventID 10 的关键字段：SourceImage、TargetImage=lsass.exe、GrantedAccess、CallTrace
    GrantedAccess 常用值（位掩码，含义见 [T0] 访问权限文档）：
      0x1010  读内存相关组合（常被引用）
      0x1410  含更宽权限
      0x1FFFFF 几乎全部权限（最可疑）
    判据：非白名单进程 + 含 VM_READ + TargetImage=lsass.exe
    误报：杀软/EDR 自身、备份、转储、Defender——白名单必须按环境实测，不能照抄


14.2 执行与持久化类

  T1059.001 PowerShell
    日志: 4104 (Script Block Logging), 4103 (Module Logging), Sysmon 1
    字段: ScriptBlockText, ScriptBlockId, Path
    逻辑: 编码命令（-enc）、下载 cradle（IEX+DownloadString）、
          AMSI 绕过关键字、无文件执行
    误报: 管理脚本、SCCM、监控 agent
    备注: 4104 只记录"实际执行"的块；被 AMSI 拦下的不一定有 4104。

  T1053.005 计划任务
    日志: 4698 (任务创建), 4702 (更新), Sysmon 1 (schtasks.exe)
    字段: TaskName, TaskContent (含 Command/Arguments/UserId), SubjectUserName
    逻辑: 任务命令行含编码/远程下载/临时目录；创建者与执行者不一致
    误报: 软件安装器、更新程序、运维自动化

  T1543.003 Windows 服务
    日志: 7045 (System), 4697 (Security), Sysmon 1/13
    字段: ServiceName, ImagePath, ServiceType, StartType, AccountName
    逻辑: ImagePath 指向用户可写目录（Temp/AppData/ProgramData）；
          服务账户为普通用户
    误报: 第三方软件安装、驱动更新

  T1112 注册表修改 / T1547.001 启动项
    日志: Sysmon 12/13/14
    字段: TargetObject (Run/RunOnce/Services/Image File Execution Options),
          Details, Image
    逻辑: 启动项指向非常规路径；IFEO 调试器被改写
    误报: 合法安装、系统更新


▍补强 §14.2｜执行与持久化：事件 ID、关键字段、误报源
  [T0] 本节给的是字段名与检查方法（文档级）；本卷无 Windows/AD 环境，命令未在本机执行

    技术                  事件 ID              关键字段                     主要误报
    -------------------   ------------------   --------------------------   -------------------
    T1059.001 PowerShell  4104 / 4103 / 1      ScriptBlockText、Path        管理脚本、SCCM
    T1053.005 计划任务     4698 / 4702 / 1      TaskName、TaskContent         安装器、更新程序
    T1543.003 服务        7045 / 4697 / 1/13   ServiceName、ImagePath        驱动更新、第三方软件
    T1112 注册表          12/13/14 (Sysmon)    TargetObject、Details         合法安装
    T1547.001 启动项      12/13/14             Run/RunOnce、IFEO 路径         系统更新

  三条"能直接写进规则"的判据：

    1) 计划任务的命令行里出现 -enc / FromBase64String / 临时目录 → 高可疑
    2) 服务的 ImagePath 落在 C:\Users\...\Temp、ProgramData、AppData → 高可疑
    3) IFEO 的 Debugger 值被写 → 几乎只有恶意用途（配合"sethc.exe"类手法）

  查询示例（计划任务，XPath）：

    wevtutil qe Security /q:"*[System[(EventID=4698)]]" /c:10 /f:text | grep -i "TaskContent\|Command"

  一条纪律：4104 只记录**实际执行**的脚本块；
  被 AMSI 拦下的不一定有 4104。所以"没有 4104"不能证明"没执行 PowerShell"。


14.3 横向与权限类

  T1021.002 管理共享
    日志: 5140 (网络共享访问), 5145 (详细文件访问), 4624 LogonType=3
    字段: ShareName (C$/ADMIN$/IPC$), SubjectUserName, IpAddress, RelativeTargetName
    逻辑: 非管理员账号访问 ADMIN$；短时间多主机
    误报: 运维工具、备份、SCCM、监控

  T1021.001 RDP
    日志: 4624 LogonType=10, 1149 (RemoteConnectionManager), 21/22/25 (TerminalServices)
    字段: LogonType, IpAddress, TargetUserName
    逻辑: 源 IP 不在基线；非工作时间；同一账户多主机
    误报: 远程办公、跳板机

  T1098 账户操作
    日志: 4720 (创建), 4722 (启用), 4728/4732/4756 (加组), 4738 (修改)
    字段: TargetUserName, MemberName, SubjectUserName, GroupName
    逻辑: 非变更窗口内的权限组变更；新账号立即加特权组
    误报: HR 入职流程、自动化脚本

  T1484.001 组策略修改
    日志: 5136 (目录对象修改), 4662 (对象访问)
    字段: ObjectDN, AttributeLDAPDisplayName (gPCMachineExtensionNames),
          AttributeValue, SubjectUserName
    逻辑: 非 GPO 管理员修改 GPO；立即关联到 OU
    误报: 域管理员日常运维


▍补强 §14.3｜横向与权限：字段 + 阈值 + 误报
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

    技术              事件 ID                    关键字段                        阈值起点
    ---------------   ------------------------   -----------------------------   --------------
    T1021.002 共享    5140 / 5145 / 4624(t3)     ShareName、RelativeTargetName    非管理员访问 ADMIN$
    T1021.001 RDP     4624(t10) / 1149 / 21-25   LogonType、IpAddress             新源 IP + 非工作时段
    T1098 账户操作    4720/4722/4728/4732/4756/4738  TargetUserName、GroupName      新建账号 5 分钟内进特权组
    T1484.001 GPO     5136 / 4662                ObjectDN、AttributeLDAPDisplayName  非 GPO 管理员改 gPCMachineExtensionNames

  两条"组合条件"比单条件可靠得多：

    1) 4720（建号）+ 4732（加组）在 10 分钟内、且加的是 Domain Admins / Enterprise Admins
    2) 5140 里 ShareName=ADMIN$ 且 SubjectUserName 不属于运维白名单，且 24h 内出现于 ≥3 台主机

  5136 的判读要点：属性名要用 **AttributeLDAPDisplayName**（LDAP 显示名），
  不是 AttributeValue；gPCMachineExtensionNames 变化 = GPO 被挂载了新的客户端扩展（常见于滥用）。


14.4 防御削弱类

  T1562.001 关闭安全工具
    日志: 4688 (进程创建+命令行), Sysmon 1, 服务停止 7036
    字段: CommandLine, ParentImage, ServiceName
    逻辑: sc stop/delete 指向安全产品服务；PowerShell 修改 Defender 偏好
    误报: 卸载流程、许可到期

  T1070.004 文件删除
    日志: Sysmon 23 (FileDelete), 26 (FileDeleteDetected), 4663
    字段: TargetFilename, Image, User
    逻辑: 安全日志/临时目录下批量删除
    误报: 清理脚本、安装器


▍补强 §14.4｜防御削弱：三类动作、三组字段、一条底线
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

    动作                     事件                     字段
    ----------------------   ----------------------   -----------------------------
    停/删安全服务             7036 / 4688 / Sysmon 1   ServiceName、CommandLine
    改 Defender 偏好          4688 / 5007              CommandLine、NewValue
    批量删日志/临时文件        Sysmon 23/26 / 4663      TargetFilename、Image、User

  判据（可直接落地）：
    - CommandLine 含 `sc stop|delete` 且 ServiceName 属于安全产品 → 高可疑
    - 单进程在 60 秒内删除 ≥50 个文件 → 高可疑
    - 删除目标集中在 C:\Windows\System32\winevt\Logs → 极高可疑

  ★ 底线：这一类的"高可疑"几乎无法用单条规则确证，
    必须叠加"同一主机上同时出现 4624 异常登录"才写进结论。


14.5 三列对照的用法（给语料工程的建议）

  把上表当作三元组模板：

    (动作, 遥测字段, 检测逻辑)

  一条合格的语料至少要有这三样，缺任何一样都会导致模型学偏：
  - 缺遥测字段 → 模型只会说"这样会被发现"，但说不出"看哪个字段"。
  - 缺检测逻辑 → 模型知道字段，但不知道阈值，写出来的规则不可用。
  - 缺误报来源 → 模型写出的规则上线即淹，等于没写。

  ★ 这一条也是评估语料质量的最快方法：随机抽 20 条，
    看有多少条同时具备三要素。低于 50% 的语料，练出来的模型只会背命令。

========================================================================


▍补强 §14.5｜用脚本给语料打分（三要素齐不齐，10 行判完）
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

  三要素检查（动作 / 遥测字段 / 检测逻辑）可以直接写成脚本：

    import re
    def score(block):
        has_tech   = bool(re.search(r"T\d{4}(\.\d{3})?", block))
        has_field  = bool(re.search(r"\b(EventID|EventCode|TargetUserName|CommandLine|"
                                    r"ImagePath|ServiceName|GrantedAccess)\b", block))
        has_logic  = bool(re.search(r"(≥|>=|>|within|分钟内|count|dcount)", block))
        has_fp     = bool(re.search(r"(误报|false positive)", block))
        return sum([has_tech, has_field, has_logic, has_fp]) / 4

  判读：
    ≥0.75 → 可直接进语料/规则库
    0.5   → 需要补误报来源或阈值
    <0.5  → 只有"动作"，等于只会背命令

  抽检方法：随机 20 条，算平均分。低于 50% 的语料，
  训出来的模型只会复述命令，说不出"看哪个字段"。

  ★ 这也是本卷写 §14 的唯一理由：
    只教命令的语料教出"会打不会藏"的模型；把动作绑到字段上，才教得会判断。

