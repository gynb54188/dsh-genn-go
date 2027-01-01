#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v_attack.py —— ATT&CK 数据模型核对（检测内容到底存在哪个字段）

对应 references/08-detection-engineering.md §7.1-§7.3。

它回答一个问题：**同一份数据，用旧字段统计和新关系图统计，差多少？**
旧写法读 attack-pattern 的 x_mitre_detection；新模型把检测拆成
detection-strategy → analytic → data-component 三层，靠 relationship("detects") 连回技术。

用法：
  curl -sS -o enterprise-attack.json \\
    https://raw.githubusercontent.com/mitre-attack/attack-stix-data/master/enterprise-attack/enterprise-attack.json
  python3 v_attack.py --file enterprise-attack.json

退出码：0 正常；2 文件缺失/不是 STIX bundle
"""
import collections
import hashlib
import json
import os
import sys


def load(path):
    if not os.path.exists(path):
        print("找不到 %s\n先按文件头注释里的 curl 拉一份（约 55MB）。" % path)
        raise SystemExit(2)
    with open(path, "rb") as f:
        raw = f.read()
    if not raw:
        print("文件为空：%s" % path)
        raise SystemExit(2)
    try:
        data = json.loads(raw)
    except json.JSONDecodeError as e:
        print("不是合法 JSON（可能下到了 HTML 错误页）：%s" % e)
        raise SystemExit(2)
    if data.get("type") != "bundle":
        print("不是 STIX bundle（type=%r）" % data.get("type"))
        raise SystemExit(2)
    return data, raw


def main(argv):
    path = "enterprise-attack.json"
    if "--file" in argv:
        path = argv[argv.index("--file") + 1]
    data, raw = load(path)
    objs = data.get("objects", [])

    print("== E31 数据指纹（任何数字都必须带这个，否则不可复现）==")
    print("file        : %s" % path)
    print("bytes       : %d" % len(raw))
    print("sha256      : %s" % hashlib.sha256(raw).hexdigest())
    print("objects     : %d" % len(objs))

    types = collections.Counter(o.get("type", "?") for o in objs)
    print("\n== 对象类型分布（前 10）==")
    for t, c in types.most_common(10):
        print("  %-32s %d" % (t, c))

    techs = [o for o in objs if o.get("type") == "attack-pattern"]
    active = [o for o in techs
              if not o.get("revoked") and not o.get("x_mitre_deprecated")]
    print("\nattack-pattern: 全部 %d / 未撤销未弃用 %d" % (len(techs), len(active)))

    print("\n== [A] 旧字段法：x_mitre_detection 非空 ==")
    with_det = [o for o in active if (o.get("x_mitre_detection") or "").strip()]
    pct_a = 100.0 * len(with_det) / max(1, len(active))
    print("  非空 = %d/%d = %.1f%%" % (len(with_det), len(active), pct_a))
    if pct_a < 5:
        print("  ★ 接近 0 不是'覆盖差'，是'字段已不存在'——先怀疑模型，再下结论。")

    print("\n== [B] 关系图法：relationship_type == 'detects' ==")
    rels = [o for o in objs if o.get("type") == "relationship"]
    detects = [r for r in rels if r.get("relationship_type") == "detects"]
    by_target = collections.defaultdict(set)
    src_types = collections.Counter()
    idmap = {o.get("id"): o for o in objs}
    for r in detects:
        tgt = r.get("target_ref")
        src = idmap.get(r.get("source_ref"), {})
        src_types[src.get("type", "?")] += 1
        if tgt and idmap.get(tgt, {}).get("type") == "attack-pattern":
            by_target[tgt].add(r.get("source_ref"))
    covered = len(by_target)
    print("  detects 关系数 = %d" % len(detects))
    print("  来源对象类型 = %s" % dict(src_types))
    print("  覆盖到的技术 = %d/%d = %.1f%%"
          % (covered, len(active), 100.0 * covered / max(1, len(active))))
    dist = collections.Counter(len(v) for v in by_target.values())
    print("  每技术策略数分布 = %s" % dict(sorted(dist.items())[:6]))
    if len(dist) == 1:
        print("  ★ 全部技术都恰好 %d 个策略：这是'模型初始化'，不是'检测写得好'。"
              % list(dist)[0])

    print("\n== [C] analytic 对象与平台分布 ==")
    ans = [o for o in objs if o.get("type") == "x-mitre-analytic"]
    plat = collections.Counter()
    for a in ans:
        for p in (a.get("x_mitre_platforms") or a.get("platforms") or ["?"]):
            plat[p] += 1
    print("  analytic = %d" % len(ans))
    print("  平台分布 = %s" % dict(plat.most_common(8)))
    ref = [a for a in ans if (a.get("x_mitre_log_source_references")
                             or a.get("log_source_references"))]
    print("  带 log_source_references = %d/%d = %.1f%%"
          % (len(ref), len(ans), 100.0 * len(ref) / max(1, len(ans))))

    print("\n== [D] data-component vs data-source（区分「全部」与「有效」）==")
    def live(t):
        xs = [o for o in objs if o.get("type") == t]
        ok = [o for o in xs if not o.get("revoked") and not o.get("x_mitre_deprecated")]
        return len(xs), len(ok)
    dc_all, dc_live = live("x-mitre-data-component")
    ds_all, ds_live = live("x-mitre-data-source")
    print("  data-component 全部 %d / 有效 %d" % (dc_all, dc_live))
    print("  data-source    全部 %d / 有效 %d" % (ds_all, ds_live))
    if ds_live == 0 and ds_all:
        print("  ★ %d 个 data-source 对象全部标记 deprecated/revoked -> 按旧口径统计得 0，" % ds_all)
        print("    但直接数对象总数会得到 %d。" % ds_all)
        print("    **统计必须写清是否过滤弃用**，否则两个人对同一份数据会得出不同数字。")

    print("\n== [E] 被引用最多的日志源（前 10）==")
    lsrc = collections.Counter()
    for a in ans:
        for r in (a.get("x_mitre_log_source_references")
                  or a.get("log_source_references") or []):
            name = r.get("name") or r.get("x_mitre_data_component_ref") or "?"
            lsrc[str(name)] += 1
    if not lsrc:
        print("  （该版本无可用字段，改用 data-component 反查）")
    for name, c in lsrc.most_common(10):
        print("  %-40s %d" % (name, c))
    print("\n★ 读法：日志源决定检测天花板。没有 Sysmon 就覆盖不到 Sysmon 那几百条逻辑，")
    print("  规则数量再多也没用——这是'买规则'和'建管道'的区别。")

    print("\n== 采集提示 ==")
    print("  以上数字必须带采集日期与 sha256；ATT&CK 每月更新，旧数不可引用。")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
