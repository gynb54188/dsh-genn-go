#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v_math.py —— 把"快慢/可行"变成可算的数，并给攻击路径排序

对应 references/09-math-and-rate.md 与 references/07-graph-and-path.md。
全部是封闭式公式，不需要任何外部工具；每个数字都打印中间量，方便第三方重算。

用法：
  python3 v_math.py
  python3 v_math.py --spray-accounts 5000 --dict 200000
"""
import heapq
import sys


# ================================================================ 速率模型
def spray_model(threshold=5, window_min=30, accounts=1000, dictionary=100000):
    """在线喷洒：锁定策略把'每账户每窗口'压到 threshold-1 次。"""
    per_window = threshold - 1
    windows_per_hour = 60 / window_min
    per_account_per_day = per_window * windows_per_hour * 24
    total_per_day = per_account_per_day * accounts
    total_attempts = dictionary * accounts
    days = total_attempts / total_per_day
    # 深挖：一个账户一个账户跑
    windows_needed = dictionary / per_window
    deep_days = windows_needed * window_min / 60 / 24
    return {
        "per_account_per_day": per_account_per_day,
        "total_per_day": total_per_day,
        "total_attempts": total_attempts,
        "days_full_dict": days,
        "deep_days_one_account": deep_days,
        "spray_accounts_per_window": accounts,
        "deep_accounts_per_window": 1,
    }


def offline_model(space=36 ** 8, rate=1e11, label="GPU 1e11/s"):
    sec = space / rate
    return {"space": space, "rate": rate, "seconds": sec,
            "days": sec / 86400, "label": label}


def kerberoast_cost(dict_size=1_000_000, hash_rate_etype23=1e10, hash_rate_etype18=1e10):
    """
    etype 18 的每一次猜测都要做 4096 轮 PBKDF2（RFC 3962），
    所以同硬件下 etype18 的成本 ≈ etype23 × 4096。
    """
    t23 = dict_size / hash_rate_etype23
    t18 = dict_size / (hash_rate_etype18 / 4096)
    return {"etype23_sec": t23, "etype18_sec": t18, "ratio": t18 / t23}


def detection_threshold(accounts=1000, window_min=30, fail_threshold=5):
    """从检测侧反推：按'失败/成功比'比按账户数更稳，因为它对账户规模不敏感。"""
    return {
        "per_account_alert_at": fail_threshold,
        "spray_alerts_at": "同一源 IP 在 %d 分钟内失败涉及 >%d 个不同账户"
                           % (window_min, max(3, accounts // 100)),
    }


# ================================================================ 图与路径
EDGES = [
    ("USER.alice", "GROUP.helpdesk", "MemberOf", 0.95),
    ("GROUP.helpdesk", "WS01", "AdminTo", 0.90),
    ("WS01", "USER.bob.session", "HasSession", 0.55),
    ("USER.bob.session", "GROUP.tier1", "MemberOf", 0.95),
    ("GROUP.tier1", "SRV.SQL01", "AdminTo", 0.90),
    ("SRV.SQL01", "GROUP.domain-admins", "GenericAll", 0.85),
    ("GROUP.domain-admins", "DC01", "AdminTo", 0.90),
    ("DC01", "DOMAIN", "DCSync", 0.80),
]

EDGE_MEANING = {
    "MemberOf": "组成员，继承组权限；嵌套组必须递归展开",
    "AdminTo": "本地管理员（对主机完全控制），不等于域管理员",
    "HasSession": "该主机内存里有此用户会话；会话可能已过期，不确定性最大",
    "GenericAll": "对对象完全控制（改 ACL / 改密码）；对组和对用户效果不同",
    "GenericWrite": "可写属性，含 scriptPath、msDS-KeyCredentialLink",
    "WriteDacl": "可改 ACL，等价于提权，最容易漏",
    "ForceChangePassword": "可重置密码（需要 User-Force-Change-Password）",
    "DCSync": "复制目录，需要两个扩展权限的组合，只给一个会失败",
}


def build_graph(edges):
    g = {}
    for s, d, rel, p in edges:
        g.setdefault(s, []).append((d, rel, p))
        g.setdefault(d, [])
    return g


def bfs_path(g, src, dst):
    from collections import deque
    q, prev = deque([src]), {src: None}
    while q:
        u = q.popleft()
        if u == dst:
            break
        for v, rel, _ in g.get(u, []):
            if v not in prev:
                prev[v] = (u, rel)
                q.append(v)
    if dst not in prev:
        return None
    path, cur = [], dst
    while cur is not None:
        path.append(cur)
        link = prev[cur]
        cur = link[0] if link else None
    path.reverse()
    hops = []
    for a, b in zip(path, path[1:]):
        rel = [r for d, r, _ in g[a] if d == b][0]
        hops.append((a, b, rel))
    return hops


def dijkstra_weighted(g, src, dst):
    """权重 = -log(p)；p 是单跳成功率。最短路 = 成功概率最大的路径。"""
    import math
    dist = {src: 0.0}
    prev = {}
    pq = [(0.0, src)]
    seen = set()
    while pq:
        d, u = heapq.heappop(pq)
        if u in seen:
            continue
        seen.add(u)
        if u == dst:
            break
        for v, rel, p in g.get(u, []):
            nd = d - math.log(p)
            if nd < dist.get(v, 1e18):
                dist[v] = nd
                prev[v] = (u, rel, p)
                heapq.heappush(pq, (nd, v))
    if dst not in seen:
        return None, None
    path, cur = [], dst
    while cur != src:
        u, rel, p = prev[cur]
        path.append((u, cur, rel, p))
        cur = u
    path.reverse()
    prob = 1.0
    for _, _, _, p in path:
        prob *= p
    return path, prob


# ================================================================ main
def main(argv):
    accounts = 1000
    dictionary = 100000
    if "--spray-accounts" in argv:
        accounts = int(argv[argv.index("--spray-accounts") + 1])
    if "--dict" in argv:
        dictionary = int(argv[argv.index("--dict") + 1])

    print("== E23 在线爆破：锁定策略下的可行速率 ==")
    print("  假设：锁定阈值 5 次 / 30 分钟，目标 %d 账户，字典 %d 条" % (accounts, dictionary))
    m = spray_model(accounts=accounts, dictionary=dictionary)
    print("  每账户每窗口可用尝试 = 4（第 5 次会锁）")
    print("  每账户每天              = %d 次" % m["per_account_per_day"])
    print("  全体账户每天            = %d 次" % m["total_per_day"])
    print("  字典在全体账户上跑完    = %d 次 -> %.0f 天" % (m["total_attempts"], m["days_full_dict"]))
    print("  单账户深挖同一字典      = %.0f 天（30 分钟内只触达 1 个账户）" % m["deep_days_one_account"])
    print("  ★ 两个策略总尝试量相同，差别在'单位时间触达的账户数'：")
    print("    深挖 30min -> 1 账户；喷洒 30min -> %d 账户" % m["spray_accounts_per_window"])
    print("\n  检测侧对应关系：")
    print("    按账户聚合（同账户 5 次失败） -> 只抓深挖")
    print("    按源 IP 聚合（同 IP 多账户失败）-> 抓喷洒，NAT 误报高")
    print("    按失败/成功比聚合 -> 最稳，但需要基线（见下）")

    print("\n== E24 离线爆破：候选空间 / 速率 ==")
    for label, rate in (("解释器 python-MD4", 3.7e4), ("8×GPU 集群", 1e11),
                        ("单张高端 GPU", 1e11)):
        o = offline_model(36 ** 8, rate, label)
        if o["seconds"] < 3600:
            human = "%.1f 秒" % o["seconds"]
        elif o["days"] < 2:
            human = "%.1f 小时" % (o["seconds"] / 3600)
        else:
            human = "%.0f 天" % o["days"]
        print("  %-18s %.0f 次/秒 -> 36^8 需 %s" % (label, rate, human))
    print("  ★ 结论不是'多久能破'，而是'8 位混合字符在现代硬件上是零成本'。")
    print("    口令策略必须按'离线可算次数'评估，而不是按'看起来复杂'。")

    print("\n== E25 Kerberoast 的加密类型成本差 ==")
    k = kerberoast_cost()
    print("  字典 1e6 条、10^10 hash/s：")
    print("    etype 23 (RC4-HMAC)  ≈ %.1f 毫秒" % (k["etype23_sec"] * 1000))
    print("    etype 18 (AES256)    ≈ %.2f 秒（×%.0f）" % (k["etype18_sec"], k["ratio"]))
    print("  原因不是 AES 更难破，而是每次猜测要做 4096 轮 PBKDF2-SHA1。")
    print("  -> 禁用 RC4（msDS-SupportedEncryptionTypes）的价值 = 把成本抬 4096 倍。")

    print("\n== E26 DNS 隧道容量（RFC 1035 长度上限）==")
    qname = 253
    for enc, ratio in (("base32", 5 / 8), ("base64url", 3 / 4)):
        payload = qname * ratio
        print("  %-10s 单查询载荷 %.1f B；100 QPS -> %.1f KB/s = %.1f kbps"
              % (enc, payload, payload * 100 / 1024, payload * 100 * 8 / 1000))
    print("  1MB @100 QPS = %.0f 次查询 = %.1f 分钟" % (1048576 / (qname * 5 / 8),
                                                     1048576 / (qname * 5 / 8) / 100 / 60))
    print("  ★ 检测侧无需解密：NxDomain 比例 + 单域名熵 + QNAME 长度分布，三项联合即可。")

    print("\n== E27 攻击路径：BFS 最短路 ==")
    g = build_graph(EDGES)
    hops = bfs_path(g, "USER.alice", "DOMAIN")
    if not hops:
        print("  无路径")
        return 1
    for a, b, rel in hops:
        print("    %-22s --[%-18s]--> %s" % (a, rel, b))
    print("  长度 = %d 跳" % len(hops))

    print("\n== E28 同一张图按'成功概率'重排（权重 = -log p）==")
    path, prob = dijkstra_weighted(g, "USER.alice", "DOMAIN")
    for a, b, rel, p in path:
        print("    %-22s --[%-18s p=%.2f]--> %s" % (a, rel, p, b))
    print("  整链成功概率 ≈ %.3f" % prob)
    print("  ★ 8 跳 ≠ 可行：把每跳 p 乘起来，%.3f 意味着 10 次里约 %d 次能通。"
          % (prob, round(prob * 10)))

    print("\n== E29 边的语义（写报告时必须落到这几条上）==")
    for rel, meaning in EDGE_MEANING.items():
        print("  %-22s %s" % (rel, meaning))
    print("  ★ DCSync 不是'一个权限'：DS-Replication-Get-Changes + "
          "DS-Replication-Get-Changes-All 两个都要，只给一个工具会失败且不说是哪一个。")

    print("\n== E30 通用式（报告里直接引用）==")
    print("  在线速率 rate = (每账户每窗口允许次数 × 账户数) / 窗口长度")
    print("  离线上限 cost = 候选空间 / (每秒尝试次数 × 并行度)")
    print("  路径权重 w    = -log(单跳成功率)，整链成功率 = ∏ p_i")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
