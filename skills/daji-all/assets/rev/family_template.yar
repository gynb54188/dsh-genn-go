/*
   YARA 样本族模板  |  作者 @assbl777  频道 @aits666

   用法：
     yara -r family_template.yar samples/
     yara -s -r family_template.yar samples/     # 显示命中的字符串位置

   写规则的顺序：先提字符串（唯一且稳定）→ 再写条件 → 拿同族 3 个以上样本验证
   → 拿无关样本（系统文件、常见软件）做误报测试，误报率不过关就是字符串选错了。
*/

rule Family_Template_01
{
    meta:
        author      = "@assbl777"
        channel     = "@aits666"
        family      = "填写家族名"
        description = "一句话说明这组样本的共同行为特征"
        reference   = "样本 sha256 / 出处"
        date        = "2026-01-01"
        tlp         = "WHITE"

    strings:
        // ---- 1) 加密/配置常量：最稳，优先用
        $c1 = { 4D 5A 90 00 03 00 00 00 }        // 占位，换成真实常量
        $c2 = { 1A 2B ?? ?? 3C 4D }

        // ---- 2) 独特字符串：带版本号/路径/接口的
        $s1 = "update.malicious-domain.com" ascii wide nocase
        $s2 = "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run" ascii wide
        $s3 = "POST /gateway/heartbeat" ascii

        // ---- 3) 代码特征：函数序言 + 特定调用序列
        $op1 = { 55 8B EC 83 EC ?? 53 56 57 }    // push ebp; mov ebp,esp; sub esp,x

        // ---- 4) 互斥体/命名管道（持久化线索）
        $m1 = "Global\\{9A1B2C3D-" ascii wide

    condition:
        uint16(0) == 0x5A4D and                 // PE
        filesize < 20MB and
        (
            (2 of ($c*) and 1 of ($s*)) or
            (1 of ($op1) and 2 of ($s*)) or
            any of ($m*)
        )
}

/* ------------------------------------------------------------------
   调试技巧
   1) 先只留 condition: any of them，看哪些字符串在无关文件里也出现，剔除。
   2) -s 看命中位置，落在 .rdata 的字符串比落在代码段的更可信。
   3) 变种很多时用"组合弱特征"而不是"单个强字符串"。
   4) 加了 wide 的字符串要确认样本真用 UTF-16，否则漏报。
------------------------------------------------------------------- */
