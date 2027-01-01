§5 运行时与内存：凭据到底落在哪
========================================================================

5.1 同一 uid 下的内存读取（Linux 侧实证）[T1]

E22 写了一个带明文口令的 C 程序，然后用 ptrace + /proc/pid/mem 读它：

  编译: OK
  target pid = 580 | pid=580 ready
  可读区域命中 7 个（heap/stack/可执行映射）

  在目标进程地址空间里找到:
    0x568c58685008 [/tmp/target] API_TOKEN=eyJhbGciOiJIUzI1NiJ9.fake.sig
    0x568c58686008 [/tmp/target] API_TOKEN=eyJhbGciOiJIUzI1NiJ9.fake.sig
    0x568c6153a2a0 [[heap]]     API_TOKEN=eyJhbGciOiJIUzI1NiJ9.fake.sig
    0x7ffe50e856a0 [[stack]]    DB_PASSWORD=S3cr3t!Passw0rd

  四个地址，三种存储位置：
  - 可执行映射里出现两次：那是 .rodata 里的字符串常量（编译期就写进二进制了）。
  - heap 里一次：运行期 malloc 的副本。
  - stack 里一次：char secret[] 的栈上初始化。

  ★ 这条实验的真正含义不是"能读内存"，而是：
    **同一个秘密在进程里通常有 3-4 份副本**，抹掉一份没有意义。
    这也解释了为什么"安全擦除内存"在 C 里如此难做，以及为什么 LSASS 必须整体保护
    而不是逐个字段清理。


▍补强 §5.1｜读内存的完整可复现步骤（含 /proc/pid/maps 的字段偏移）
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

  五步，每步都有可观测结果；任何一步失败就停在那一层，不要硬往下走：

    步骤                 命令                                          期望
    ------------------   -------------------------------------------   -------------------
    1 造目标              gcc -O0 -g target.c -o target && ./target &   打印 pid 与三份副本
    2 看映射              cat /proc/<pid>/maps                         每行 6 段，见下
    3 attach              ptrace(PTRACE_ATTACH, pid)                    返回 0
    4 读区间              read(/proc/<pid>/mem, 偏移, 8MB)               返回字节数
    5 detach              ptrace(PTRACE_DETACH, pid)                    必须做，否则目标挂起

  /proc/<pid>/maps 每行的六个字段（这是"读哪个区间"的唯一依据）：

    起始-结束      权限   偏移  设备   inode   路径
    568c58684000-568c58685000  r--p  00000000  fd:01  1234  /tmp/target
    └─ 必须解析 start/end（十六进制），权限里的 r 表示可读；路径为空的是 [heap]/[stack]

  读内存的最小实现（关键在"分段 + 容错"，见 §13 坑 18）：

    for line in open("/proc/%d/maps" % pid):
        rng, perms = line.split()[0], line.split()[1]
        if "r" not in perms:
            continue
        start, end = [int(x, 16) for x in rng.split("-")]
        with open("/proc/%d/mem" % pid, "rb") as mem:
            mem.seek(start)
            while start < end:
                chunk = min(8 * 1024 * 1024, end - start)     # 单次上限 8MB
                try:
                    data = mem.read(chunk)
                except (OSError, OverflowError):
                    break                                     # 坏区间跳过，别终止
                ...

  E22 的实测结论（四个地址、三种存储位置）可以直接用这些命令看：

    objdump -s -j .rodata /tmp/target | grep -A2 API_TOKEN   # 可执行映射里为什么有两份
    strings -a -t x /tmp/target | grep API_TOKEN              # 常量在文件里的偏移
    grep -i "\[heap\]\|\[stack\]" /proc/<pid>/maps            # 另两份在哪

  三个判断口径：
    - 出现在可执行映射 → 编译期常量，改代码才消得掉；
    - 出现在 heap → 运行期副本，free 之后不一定被立刻覆盖；
    - 出现在 stack → 局部数组，函数返回后仍然可能残留在栈页里。
  所以"抹掉一份"没有任何意义，这也是 LSASS 必须整体保护的原因。


5.2 决定"能不能读"的是什么 [T0]

  顺序检查（Linux）：
    1) /proc/sys/kernel/yama/ptrace_scope
       0 = 任意同 uid 可 attach；1 = 只能 attach 子进程；2 = 需 CAP_SYS_PTRACE；3 = 禁止
    2) 进程 capabilities（CapEff 是否含 CAP_SYS_PTRACE）
    3) 目标是否 dumpable（/proc/pid/status 的 CoreDumping / PR_SET_DUMPABLE）
    4) seccomp 是否拦截 ptrace 系统调用
    5) 是否同一 uid（不同 uid 需要 CAP_SYS_PTRACE）

  本机实测：CapEff=0x0，但 ptrace attach **成功**了（E21 输出 "PTRACE_ATTACH pid=563 成功"）。
  说明 yama 的 scope 是 0 或 1（因为是子进程），而 capability 不是必要条件。
  这是一个反直觉但重要的点：**"没有 capability"不等于"不能读内存"**，
  父进程对子进程的 ptrace 是内核默认允许的。


▍补强 §5.2｜五步排查各自一条命令（顺序不能换）
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

    # 1) yama 范围（决定"能不能 attach 非子进程"）
    cat /proc/sys/kernel/yama/ptrace_scope      # 0=任意同 uid；1=仅子进程；2=需 CAP；3=禁止

    # 2) 能力集（决定"能不能 attach 别的 uid"）
    grep -E 'CapEff|CapBnd' /proc/self/status   # CapEff 含 CAP_SYS_PTRACE(bit19)?

    # 3) 目标是否可 dump（有的服务自己 PR_SET_DUMPABLE=0）
    grep -E 'Dumpable|CoreDumping' /proc/<pid>/status 2>/dev/null || echo "无 Dumpable 字段"

    # 4) seccomp 是否拦 ptrace
    grep Seccomp /proc/self/status              # 2 = filter 模式，可能直接返回 EPERM

    # 5) 是否同 uid
    id -u; stat -c %U /proc/<pid>               # 不同 uid 才需要 CAP_SYS_PTRACE

  判读表（把现象映射到结论，避免瞎试）：

    现象                       结论                              下一步
    ------------------------   --------------------------------  ------------------------
    attach 返回 0              可行，与 CapEff 无关（父子/同 uid）  直接读 mem
    EPERM + scope=3            内核硬禁止                        换子进程方式或放弃
    EPERM + scope=2 + 无 CAP   需要 CAP_SYS_PTRACE               不能在容器内做
    ESRCH                      进程已退出 / pid 不对              重新取 pid
    读 mem 得到 EIO            该页不可读（guard page / 未映射）    跳过继续

  一条命令把判断全跑一遍（在目标机上执行，输出贴进报告）：

    python3 scripts/red/v_env.py

  ★ 反直觉但重要：**"没有 capability"不等于"不能读内存"**。
    父进程 attach 自己的子进程，在 yama scope<=1 时不需要任何 capability（E21 实测）。


5.3 LD_PRELOAD：不需要任何特权的注入路径 [T1]

E23 实测：

  未注入: hello from victim
  LD_PRELOAD: [hook] hello from victim

  hook 源码（3 行）：
      #include <stdio.h>
      int puts(const char*s){return printf("[hook] %s\n",s);}

  注意第一次失败的经历（E21 里）：用 /bin/echo 测 LD_PRELOAD 没有生效，
  因为 coreutils 的 echo 走 write(2) 而不是 puts(3)。换成一个真正调用 puts 的程序后立刻生效。

  ★ 这是一个非常典型的"检测规则误判来源"：
    同样一条 LD_PRELOAD 环境变量，对静态链接程序、直接用系统调用的程序、
    走 libc 的程序，效果完全不同。写检测规则时如果不区分这三类，
    要么漏报（只盯 libc）要么误报（所有 LD_PRELOAD 都告警）。


▍补强 §5.3｜LD_PRELOAD 的三行代码、两条命令、一个必踩的坑
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

  hook 源码（完整，能直接编译）：

    // hook.c
    #include <stdio.h>
    int puts(const char *s) { return printf("[hook] %s\n", s); }

  编译与验证：

    gcc -shared -fPIC -o hook.so hook.c
    gcc -O0 -o victim victim.c
    ./victim                          # → hello from victim
    LD_PRELOAD=./hook.so ./victim     # → [hook] hello from victim

  /bin/echo 为什么没反应（§13 坑 14 的根因，用两条命令证明）：

    ldd /bin/echo | grep libc          # 有 libc，但……
    strace -e trace=write /bin/echo hi # 直接 write(1, ...)，不经 puts

  三类程序的行为差异，决定了检测规则要不要按调用路径分流：

    程序类型                 是否受 LD_PRELOAD 影响     原因
    ----------------------   ------------------------   ----------------------------
    静态链接（-static）       不受                       没有动态符号解析
    直接系统调用（write）     不受                       不经过 libc 符号
    走 libc（puts/printf）    受                         符号解析被劫持

  因此检测规则写"出现 LD_PRELOAD 就告警"必然误报（运维也在用），
  写成"非白名单进程 + LD_PRELOAD + 目标进程随后发起出网连接"才可用。


5.4 三条路径的对照表 [T1]

  路径           需要特权            留痕位置                  检测难度
  ------------   -----------------   -----------------------   ----------------
  ptrace         同 uid 或 CAP       auditd/ptrace 调用         中（需 audit 规则）
  /proc/pid/mem  同 uid（attach 后）  同上                      中
  LD_PRELOAD     无                 进程环境变量、加载器审计   低（字段直接可见）
  直接读文件     取决于文件权限      文件访问审计              低

  这张表的价值：它把"进程注入"从"一种技术"拆成"四种资源访问"，
  每一种的检测面完全不同。红队报告里写"使用了进程注入"是没有信息量的，
  写"通过 LD_PRELOAD 在用户态劫持 libc 符号解析"才是可检测的描述。

========================================================================


▍补强 §5.4｜四条路径各自的"最小可观测证据"
  [T0/T2] 本节为规范条款与文档级推导；未在本机执行的结论已标明出处

  把"进程注入"拆成四种资源访问之后，每种都有对应的取证位置：

    路径             需要什么                 留下的最直接证据
    --------------   ----------------------   --------------------------------------
    ptrace           同 uid 或 CAP_SYS_PTRACE auditd: SYSCALL 记录 ptrace(PTRACE_ATTACH)
    /proc/pid/mem    同上（先 attach）        同一条 ptrace 记录 + 后续 openat(/proc/*/mem)
    LD_PRELOAD       无                       进程 environ 里的 LD_PRELOAD（可被读）
    直接读文件       文件权限                 openat 记录 + 用户身份

  取证命令（有 auditd 时）：

    ausearch -sc ptrace -ts today | tail -20
    ausearch -f /proc/ -ts today | tail -20      # 读 mem 的痕迹

  写报告时的表述对照：

    ✗ "使用了进程注入"                          → 无信息量，不可检测
    ✓ "通过 LD_PRELOAD 在用户态劫持 libc 的 puts，进程环境变量可见"
    ✓ "以 PTRACE_ATTACH 读 580 号进程的 heap，auditd 可见 ptrace 调用"

  ★ 判据始终是同一条：**能不能指出"看哪个日志的哪个字段"**。
    指不出来的，就不是检测，是描述。


