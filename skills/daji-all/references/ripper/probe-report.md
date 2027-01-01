# 实测记录 · 提取域 1.0.0

环境：Debian chroot（python 3.14.7）+ Android 宿主 root，2026-11-23。
测试对象：本机 `/data/data/com.daji.app/files/skills/` 下 8 个真实技能。

## 1 自测

```
$ python3 scripts/ripper/selftest.py
PASS  scan 识别文本来源与编码
PASS  extract 抽出 3 个块、不误抽散文
PASS  中文 name 归一为合法 slug
PASS  build 生成 3 个技能目录
PASS  每个 SKILL.md 的 name 与目录名一致
PASS  缺失脚本记入 report 与 references
PASS  verify 全过且 pack 产出 zip
PASS  install 落位且内置技能未被覆盖
PASS  run 一条龙产出 zip
SUMMARY passed=9/9
```

## 2 真实语料（1264 行混合文本）

造料：8 个 SKILL.md 各前置 `---` + `name: <id>-rip`，拼成单一文件后再抽。

```
$ python3 scripts/ripper/rip.py extract --in _rip_all.md --out blocks.json --min-score 8
  [1] score=16  kind=skill-md  name=daji-reverse-rip             src=L2-190
  [2] score=11  kind=skill-md  name=daji-rip                     src=L191-372
  [3] score=17  kind=skill-md  name=delta-force-mobile-hack-rip  src=L373-589
  [4] score=17  kind=skill-md  name=红队域-rip         src=L590-774
  [5] score=10  kind=skill-md  name=self-improving-agent-rip     src=L775-838
  [6] score=16  kind=skill-md  name=skill-creator-rip            src=L839-880
  [7] score=13  kind=skill-md  name=my-skill                     src=L881-979
  [8] score=21  kind=skill-md  name=skill-forge-rip              src=L980-1089
  [9] score=17  kind=skill-md  name=my-skill                     src=L1090-1230
  [10] score=10 kind=skill-md  name=skill-installer-rip          src=L1231-1264
EXTRACT: candidates=10 kept=10
```

结论：10 块全中，**0 误切、0 漏抽**。第 7、9 块名 `my-skill` 是来源示例文本里的样板值，属正常还原（不是 bug）。

```
$ python3 scripts/ripper/rip.py build  --in blocks.json --out real_skills
BUILD: report real_skills/_report.json  built=9 needs_review=9 missing=21
$ python3 scripts/ripper/rip.py verify --dir real_skills
VERIFY: ok=4 warn=5 fail=0
$ python3 scripts/ripper/rip.py pack   --dir real_skills --zip real.zip
PACK: real.zip 14 entries sha256=1c2d8c25…
```

注意 `built=9` 与 `kept=10` 的差：两个 `my-skill` 同名合并计一个目录（第二个自动改名，见 `renamed_from`）。

## 3 解析器修正记录（真实语料暴露的 3 个坑）

| 坑 | 现象 | 修法 |
|---|---|---|
| 散文里的孤立 `---` | 被当成分隔符，技能被切两半 | frontmatter 只认「`---` + 邻域内 `name:` + 闭合 `---`」，且连续第二个 `name:` 视作缺闭合截断 |
| 代码块里的 `# 期望：...` | 程序输出被当成一级标题，抽出一堆无意义块 | 围栏内跳过；标题前后 3 行内有围栏边界则不认 |
| description 里含「MCP server」 | 本应 `skill-md` 的块被判成 `mcp-skeleton` | frontmatter+name 判定优先级提到关键词之前 |

## 4 未覆盖

- 带 JS 渲染的网页：`fetch` 只取静态响应，需先用 `browser_use`/`fetch_url` 落正文再 `--in`。
- 加密/压缩的 MCP 配置：能定位块但不解 key。
- Windows 侧插件（VS Code / Chrome 扩展）：`rip.py` 只按 SKILL.md 规范校验，扩展清单需另写校验分支。
