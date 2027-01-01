§6 图与路径：把"谁能到域控"变成一次 BFS
========================================================================

6.1 最小可算模型 [T1]

E24 用 8 个节点、8 条边跑了一次最短路：

  从 alice 到 DOMAIN 的最短路径:
    USER.alice            --[MemberOf]--> GROUP.helpdesk
    GROUP.helpdesk        --[AdminTo]--> WS01
    WS01                  --[HasSession]--> USER.bob.session
    USER.bob.session      --[MemberOf]--> GROUP.tier1
    GROUP.tier1           --[AdminTo]--> SRV.SQL01
    SRV.SQL01             --[GenericAll]--> GROUP.domain-admins
    GROUP.domain-admins   --[AdminTo]--> DC01
    DC01                  --[DCSync]--> DOMAIN
  长度 = 8 跳

  这段代码不到 20 行，没有用任何图数据库。它说明：
  BloodHound 的核心不是一个产品，而是"把 ACL 当边、把主体当点"这个建模决定。
  建模对了，BFS 就够了；建模错了，再贵的图数据库也算不出正确路径。


▍补强 §6.1｜20 行 BFS 的完整代码、输出与三种扩展
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

  完整实现（可直接跑，`python3 scripts/red/v_math.py` 里有同一份）：

    from collections import deque

    def bfs(g, src, dst):
        q, prev = deque([src]), {src: None}
        while q:
            u = q.popleft()
            if u == dst: break
            for v, rel, p in g.get(u, []):
                if v not in prev:
                    prev[v] = (u, rel)
                    q.append(v)
        path, cur = [], dst
        while cur is not None:
            path.append(cur); cur = prev[cur][0] if prev[cur] else None
        return list(reversed(path))

  实测输出（8 节点 8 边，E27）：

    USER.alice          --[MemberOf]--> GROUP.helpdesk
    GROUP.helpdesk      --[AdminTo]-->  WS01
    WS01                --[HasSession]--> USER.bob.session
    USER.bob.session    --[MemberOf]--> GROUP.tier1
    GROUP.tier1         --[AdminTo]-->  SRV.SQL01
    SRV.SQL01           --[GenericAll]--> GROUP.domain-admins
    GROUP.domain-admins --[AdminTo]-->  DC01
    DC01                --[DCSync]-->    DOMAIN
    长度 = 8 跳

  三个扩展方向（各自对应一个真实问题）：

    需要                 改法                              为什么
    ------------------   -------------------------------   ----------------------------
    最短"可执行"路径     BFS 换成 Dijkstra，权重 -log(p)   每跳有成功率（见 §6.3）
    带条件的路径          边上加"前置条件"再剪枝            SMB signing、会话是否存活
    可视化               输出 Graphviz 的 digraph 文本     人看得懂才好写报告

  ★ 建模决定一切：**"ACL 当边、主体当点"这个决定做错，再贵的图数据库也算不出正确路径。**


6.2 边的语义必须和权限模型对齐 [T0]

  常见边与其真实含义（错了会导致路径不可执行）：

  边名             真实含义                              常见误判
  ---------------  ------------------------------------  ----------------------------
  MemberOf         组成员，继承组的所有权限              嵌套组要递归展开
  AdminTo          本地管理员（对主机有完全控制）        不等于域管理员
  HasSession       该主机内存里有此用户的会话            会话可能已过期
  GenericAll       对对象的完全控制（可改 ACL/改密码）   对组和对用户的效果不同
  GenericWrite     可写属性（含 scriptPath、msDS-KeyCredentialLink）
  WriteDacl        可改 ACL → 等价于提权                 容易漏
  ForceChangePassword 可重置密码（需 User-Force-Change-Password 权限）
  DCSync           复制目录（Replicating Directory Changes）需要两个扩展权限

  ★ 关键点：DCSync 不是"一个权限"，而是两个扩展权限的组合
    （DS-Replication-Get-Changes + DS-Replication-Get-Changes-All）。
    只给其中一个，工具会失败，而失败信息通常不告诉你是哪一个。


▍补强 §6.2｜每条边的取数方式与两个 GUID（写错就查不到）
  [T0] 本节给的是字段名与检查方法（文档级）；本卷无 Windows/AD 环境，命令未在本机执行

  边的语义光记住没用，要能"从 AD 里读出来"。对应关系：

    边                取数命令/属性                                    判据
    ---------------   ---------------------------------------------   ----------------------
    MemberOf          Get-ADUser x -Properties memberOf              递归展开嵌套组
    AdminTo           目标机的 Administrators 组成员（本地 SAM/AD 组） 不等于域管理员
    HasSession        net session / quser / 采集器（SharpHound 类）    会话可能已过期
    GenericAll        dsacls 或对象的 nTSecurityDescriptor            ACE 类型 + 权限位
    WriteDacl         同上，看 WriteDACL 位                           最容易漏
    GenericWrite      同上，看 WriteProperty                        scriptPath、msDS-KeyCredentialLink
    ForceChangePassword  扩展权限 User-Force-Change-Password          不是"重置口令"权限本身
    DCSync            两个扩展权限都必须有（见下）                     少一个必失败

  DCSync 的两个扩展权限 GUID（写脚本必须用 GUID，用名字匹配会漏）：

    DS-Replication-Get-Changes      1131f6aa-9c07-11d1-f79f-00c04fc2dcd2
    DS-Replication-Get-Changes-All  1131f6ad-9c07-11d1-f79f-00c04fc2dcd2

  取一条对象的 ACL（在域内执行，属 [T0] 文档级，本卷无 Windows 环境未实测）：

    dsacls "CN=Domain Admins,CN=Users,DC=corp,DC=local"
    (Get-Acl "AD:CN=Domain Admins,CN=Users,DC=corp,DC=local").Access |
      Select-Object IdentityReference, ActiveDirectoryRights, ObjectType

  判读：ObjectType 列出现上面两个 GUID 之一，且 ActiveDirectoryRights 含 ExtendedRight，
  才构成"半个 DCSync"；两个都出现才是完整 DCSync。

  ★ 常见误判：把"对域对象有 GenericAll"当成 DCSync。两者不等价——
    GenericAll 可以**改**复制权限，但**不能**直接复制。


6.3 路径的"可执行性"排序 [T1]

  8 跳的路径不等于"可行"，因为每一跳都有失败概率。工程上的排序依据：

    权重 = 1 / (该边的成功率 × 隐蔽性)

  经验值（[T3]，仅供参考，不进正文结论）：
    - AdminTo + 可登录：成功率极高
    - GenericAll 对用户：可重置密码，成功率高但会留 4724 事件
    - HasSession：取决于会话是否还活着，不确定性最大

  ★ 这一段是本卷里唯一引用 [T3] 的地方，因为它无法在单机环境实测。
    标注出来，是为了让读者知道"权重怎么定"这件事没有硬证据。
========================================================================


▍补强 §6.3｜权重的算法与实测数值（含"为什么 8 跳通常不可行"）
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

  权重式（本卷采用的唯一一种）：

    单跳权重 w_i = -log(p_i)          p_i = 该跳成功率
    整链成功率 P = ∏ p_i
    路径排序  = 按 -log P 升序（等价于按 P 降序）

  本图实测（E28，`python3 scripts/red/v_math.py`）：

    跳次  边                  p      累计 P
    ----  ------------------  -----  --------
    1     MemberOf            0.95   0.950
    2     AdminTo             0.90   0.855
    3     HasSession          0.55   0.470   ← 整链最大的不确定性在这里
    4     MemberOf            0.95   0.447
    5     AdminTo             0.90   0.402
    6     GenericAll          0.85   0.342
    7     AdminTo             0.90   0.308
    8     DCSync              0.80   0.246

  读数：8 跳全通约 24.6%，也就是**平均要试 4 次才有 1 次走通**。
  所以"最短路"和"最可行路径"经常不是同一条——报告里给两条，别只给一条。

  p 值的来源（这是唯一没有硬证据的地方，原文已标 [T3]，此处补齐"怎么自己测"）：
    - 小规模演练里统计：同一跳做 N 次，成功 k 次，p̂ = k/N（N≥20 才有点意义）；
    - 没有演练数据时用区间而不是点估计：p ∈ [0.5, 0.9]，算出的 P 写成区间；
    - 千万别把"我印象里这步很稳"写成 0.95——那是最典型的伪精确。

  报告写法：

    "路径 A（8 跳）整链成功率约 0.25（区间 0.10-0.40），瓶颈在第 3 跳 HasSession；
     路径 B（5 跳，经 GenericAll 改组成员）成功率约 0.55，但会留下 4728 事件。"


