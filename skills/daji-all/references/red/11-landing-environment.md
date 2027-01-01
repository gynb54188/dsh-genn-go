§10 落地环境：先搞清楚自己在哪
========================================================================

10.1 容器边界自检的 8 个判据 [T1]

E13 在本机跑出来的结果：

  /proc/1/cgroup: 0::[已隐藏]
  /proc/self/cgroup: 0::[已隐藏]
  /.dockerenv 存在: False
  /run/.containerenv 存在: False
  /var/run/docker.sock 存在: False
  /sys/fs/cgroup 可写: False
  CapEff: 0000000000000000
  CapBnd: 0000000000000000
  NoNewPrivs: 1
  Seccomp: 0
  CapEff 解码: []

  这 8 项各自的含义：

  判据                        值              说明
  --------------------------  --------------  ------------------------------
  /proc/1/cgroup              被隐藏          无法直接判断是 docker 还是 k8s
  /.dockerenv                 不存在          docker 的经典标志，但可被删
  /run/.containerenv          不存在          podman 的标志
  /var/run/docker.sock        不存在          不能通过 docker API 逃逸
  /sys/fs/cgroup 可写         否              cgroup v2 只读挂载
  CapEff                      0x0             所有 capability 被剥离
  CapBnd                      0x0             边界集也为空，无法通过 execve 提权回来
  NoNewPrivs                  1               禁止 setuid 提权

  ★ 最关键的两个是 CapEff 和 CapBnd 同时为 0。
    CapEff=0 但有 CapBnd 非 0 时，可以通过带 file capabilities 的二进制提权；
    两个都为 0 时，这条路彻底封死。
    实测印证：raw socket 被拒（需要 CAP_NET_RAW）、tcpdump 抓包被拒，
    都是 CapBnd=0 的直接后果。


▍补强 §10.1｜8 个判据的取值命令、以及"CapEff 读法"的三个例子
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

  一条命令拿全（在目标机上跑）：

    python3 scripts/red/v_env.py
    python3 scripts/red/v_env.py --json      # 贴进报告 §1

  八项各自的取法（手工版，便于写进你自己的脚本）：

    # 1) cgroup 路径（被隐藏时无法区分 docker/k8s）
    cat /proc/self/cgroup
    # 2) docker 标志（可被删，只能作为"阳性证据"，不能作为"阴性证据"）
    ls -l /.dockerenv 2>/dev/null
    # 3) podman 标志
    ls -l /run/.containerenv 2>/dev/null
    # 4) docker socket（存在 ≠ 可用，只是"值得一试"）
    ls -l /var/run/docker.sock 2>/dev/null
    # 5) cgroup v2 是否可写
    test -w /sys/fs/cgroup && echo writable || echo readonly
    # 6/7) 能力集
    grep -E 'CapEff|CapBnd|CapPrm|CapInh' /proc/self/status
    # 8) 提权限制
    grep -E 'NoNewPrivs|Seccomp' /proc/self/status

  CapEff 的三种读法（决定后面能做什么，别只看是不是 0）：

    CapEff    CapBnd    含义                                  能做的事
    -------   -------   -----------------------------------   -------------------------
    0x0       0x0       全部剥离且边界为空                      raw socket/ptrace 跨 uid 全不可行
    0x0       非 0      当前没有，但可通过带 file cap 的二进制回提权  找 cap_setuid/setcap 类二进制
    非 0      非 0      直接持有                              逐个 bit 对照 CAP_* 表

  常用 bit（十六进制位，位号 = bit index）：

    位号  名称                    典型用途
    ----  ----------------------  ------------------------------
    10    CAP_NET_BIND_SERVICE    监听 <1024 端口
    12    CAP_NET_ADMIN           改路由/防火墙/抓包相关
    13    CAP_NET_RAW              raw socket、tcpdump
    19    CAP_SYS_PTRACE           attach 其它 uid 的进程
    21    CAP_SYS_ADMIN            挂载、命名空间等（最强）
    39    CAP_BPF                  加载 eBPF（新版内核）

  一条命令解码（不必装工具）：

    python3 -c "v=int(open('/proc/self/status').read().split('CapEff:')[1].split()[0],16);print([i for i in range(64) if v>>i&1])"


10.2 自检命令（可直接复用）

  cat /proc/self/status | grep -E 'Cap|Seccomp|NoNewPrivs'
  cat /proc/self/cgroup
  ls -l /.dockerenv /run/.containerenv /var/run/docker.sock 2>/dev/null
  test -w /sys/fs/cgroup && echo writable || echo readonly
  cat /proc/self/mountinfo | grep -E 'overlay|cgroup'

  ★ 注意：不要读 /proc/1/environ 或任何进程的 environ——那里面是别的进程的
    环境变量，可能含凭据。本卷所有实验都没有读环境变量。


▍补强 §10.2｜自检脚本的输出字段与"哪一行最关键"
  [T1] 本节命令与其输出均在本机执行过（2026-11-15；Python 3.12.3 / OpenSSL 3.0.13 / gcc 13.3.0）

  本机跑 `python3 scripts/red/v_env.py` 会输出三块：能力、八项判据、可行性结论。

  三块里各自最关键的一行：

    块            关键行                        为什么
    -----------   ---------------------------   --------------------------------
    能力          CapEff 解码 = []              决定"能不能碰网络底层"
    八项判据      /sys/fs/cgroup 可写 = False    决定"能不能改资源限制"
    可行性        ptrace 注入 = 可做/不可做      决定"要不要写内存实验"

  一个容易搞错的点：`/proc/1/cgroup` 显示 `0::/` 或 `0::[已隐藏]` 时，
  **不能据此断定"不在容器里"**。cgroup v2 下宿主机进程也常显示 `0::/`。
  能作为阳性证据的只有：`.dockerenv`、`containerenv`、overlay 根挂载、docker.sock。

  ★ 不要读 /proc/<pid>/environ：那里可能是别人的凭据。
    本卷所有实验都不读它，这是自律，也让报告可以放心公开。


10.3 权限不足时的正确姿势 [T1]

  本机实测到的三类失败，以及对应的正确结论：

  失败现象                                   正确结论
  ----------------------------------------  --------------------------------
  tcpdump: You don't have permission        无 CAP_NET_RAW，抓包不可用
  socket(AF_INET, SOCK_RAW): EPERM           同上
  openssl: Can't open /usr/lib/ssl/openssl.cnf  配置文件缺失，用 OPENSSL_CONF=/dev/null

  ★ 第三类是最好笑的坑：OpenSSL 在这台机器上**所有**命令都失败，
    报错信息看起来像"证书有问题"，实际是缺一个全局配置文件。
    这类问题的通用排查顺序：先跑 openssl version（能过）→ 再跑 openssl req -x509
    （失败）→ 看错误里有没有 .cnf → 有就说明是配置问题，不是算法问题。


▍补强 §10.3｜三类失败的"通用排查顺序"（照这个顺序省一半时间）
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

  顺序         做什么                       命令
    ---------   --------------------------   ------------------------------
  1 环境对不对  uname -srm；python3 -V；openssl version
  2 依赖在不在  which gcc；python3 -c "import cryptography"
  3 配置在不在  ls -l /usr/lib/ssl/openssl.cnf（缺则 OPENSSL_CONF=/dev/null）
  4 权限够不够  grep CapEff /proc/self/status
  5 再谈算法    前面全过才怀疑实现

  三个典型报错与"第一反应应该是什么"：

    报错                                        第一反应
    -----------------------------------------   -----------------------------
    Can't open ".../openssl.cnf" for reading    配置加载问题，不是证书/算法问题
    PermissionError / EPERM                     能力问题，不是代码问题
    ModuleNotFoundError: hashlib.md4            版本问题（OpenSSL 3 移走 legacy）
    段错误 / 结果全 0                            输入问题（长度/编码/端序）

  ★ 这条顺序的价值：**它把"看起来像算法问题"的四类问题挡在前面，
    让你不会在实现里改一天，最后发现是缺一个配置文件。**


10.4 环境能力矩阵（决定你能做什么实验）

  能力            需要什么                     本机  替代方案
  -------------   --------------------------   ----  --------------------------
  抓包             CAP_NET_RAW                  ✗     用 socket 返回值判定状态
  SYN 扫描         CAP_NET_RAW                  ✗     只做 connect 扫描
  ptrace 注入      同 uid / CAP_SYS_PTRACE      ✓     可直接做
  LD_PRELOAD       无                           ✓     可直接做
  raw socket       CAP_NET_RAW                  ✗     不做
  监听 <1024 端口   CAP_NET_BIND_SERVICE         ✗     用高端口
  修改 cgroup      cgroup 可写                  ✗     不做

  ★ 这张表应该在每次红队作业前先跑一遍。知道"我不能做什么"，
    比知道"我能做什么"更能避免写出假的报告。
========================================================================


▍补强 §10.4｜能力矩阵的"替代方案"细节（每种写法都能直接落地）
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

    能力              不可用时怎么写                        替代验证路径
    ---------------   -----------------------------------   ---------------------------
    抓包              写"无 CAP_NET_RAW，未抓包"            用 socket 返回码判定三态
    SYN 扫描          写"未做半开扫描"                      只做 connect 扫描
    ptrace（跨 uid）  写"EPERM，无法 attach 其它用户进程"    改为 attach 自己的子进程
    LD_PRELOAD        通常可用                             用三行 hook 验证 libc 路径
    <1024 端口        写"无 NET_BIND_SERVICE"               用 8080/8443 等高端口
    改 cgroup          写"cgroup 只读"                      不做资源限制类实验
    出网              写"无出网，未验证外部依赖"             只在 127.0.0.1 做协议实验

  一句话纪律：**知道"我不能做什么"，比知道"我能做什么"更能避免写出假报告。**

