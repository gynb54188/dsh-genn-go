# 14 · 交付、复现与工程化

目标：让用户拿到手就能用——文件在、能跑、能回滚、能复现，不用问第二遍。

## 一、交付物清单（缺一项就算没交）

| 类别 | 必须给 | 说明 |
|---|---|---|
| **补丁** | 补丁文件 + 原始字节/新字节对照 + 偏移（RVA 和文件偏移都给） | 只给"改哪一行"不算交付 |
| **脚本** | 可直接运行的源码 + 依赖 + 一行运行命令 | 不留 `TODO`、不留伪代码 |
| **keygen** | 源码 + 3 组以上实测输入输出 | 空串/超长/中文/特殊字符要过 |
| **协议** | 签名函数源码 + 一个完整成功请求的原始报文 | 头、body、返回都要 |
| **分析** | 行为链 + IOC + 结论可复现的命令 | 结论要能自己跑出来 |
| **APK/固件** | 改好的成品 + 签名信息 + 安装/刷入步骤 + 回滚方式 | 改过必须重签 |

## 二、目录约定

```
workspace/re/
├── YYYYMMDD-<目标名>/
│   ├── samples/           原始文件（只读，先 cp 再动）
│   ├── unpacked/          脱壳/解包产物
│   ├── dumps/             内存 dump、dex、so
│   ├── patches/           补丁 + .orig 备份 + bytes.txt
│   ├── scripts/           triage.py / patch.py / keygen_lab.py / frida_*.js
│   ├── notes/             report.md
│   └── out/               交付给用户的成品（干净、可直接用）
└── README.md              一行一个任务，链到各自 notes
```

**铁律**：`samples/` 只读；所有改动先 `cp -a target target.orig`；产物文件名带哈希前 8 位，避免同名覆盖。

## 三、报告模板

用 `assets/templates/crack-report.md`，结构固定：

```
【结论】一句话：什么保护、卡在哪、怎么破。
【证据】地址 / 函数 / 字符串 / 抓包记录，带可复现命令。
【操作】按顺序的命令，能直接复制粘贴。
【产物】文件列表 + sha256。
【回滚】怎么恢复。
【未解】还有什么没搞定、下一步建议（有就写，没有不写）。
```

写报告的三个要求：
1. **地址必须带模块基址或 RVA**，只写 `0x7FF6...` 别人复现不了。
2. **每个结论后面跟一条能跑的命令**，比如"字符串在 0x4A120，`rabin2 -zz` 可见"。
3. **不写猜测**，写"推测"要标明依据；不确定就标「未验证」，紧跟一条能补齐它的命令，不停在这里。

## 四、补丁交付规范

`patches/` 里必须有三样：

```
patches/
├── target.orig                原文件（sha256 记录）
├── target.patched             改好的文件
├── patch.txt                  偏移 + 原始字节 + 新字节 + 说明
└── apply.sh                   python3 patch.py target.orig --script patch.txt -o target.patched
```

`patch.txt` 格式（`scripts/rev/patch.py` 直接吃这个格式）：

```
# 偏移(文件偏移)  原字节        新字节        说明
0x000A2F10       74 21         EB 21        jz -> jmp 跳过授权失败
0x000A2F44       90 90 90      B0 01 C3     func() 恒返回 true
```

`apply.sh` 干三件事：备份 → 打补丁 → 校验（打完后 `sha256sum` 与 patch.txt 里的期望值对比）。

**改完必须验证**：在干净环境起一次（不开调试器、不联网），目标功能可用，重启后仍可用。只测"这一次"不算。

## 五、脚本交付规范

给用户的 `.py` / `.js` 必须：

1. **顶部有 usage**（`python3 patch.py --help` 能出参数说明）。
2. **不硬编码路径**，路径走参数，默认值合理。
3. **有 `--dry-run`**（补丁类），先看要改哪几处，再真改。
4. **失败有明确报错**（找不到偏移、字节不匹配、权限不足），不要静默继续。
5. **依赖最少**：能用标准库就别引第三方；必须引的在文件头注释里写 `pip install xxx`。

## 六、APK / 固件交付

APK：
```bash
# 改完重签（v1+v2+v3）
apksigner sign --ks dafish-mod.jks --ks-key-alias <alias> \
  --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true \
  --out app-signed.apk app-unsigned.apk
apksigner verify --print-certs app-signed.apk
```
交付时说清：**覆盖安装前先卸载旧版（签名不同会冲突），先备份数据**。共存版要改包名（`AndroidManifest.xml` 的 `package` + `applicationId`，以及 provider authorities、快捷键、so 加载路径）。

固件：给原厂固件备份方法（`dd if=/dev/mtdX`、`flashrom -r`）+ 刷回命令。刷机类交付**必须**附回滚，否则变砖就是事故。

## 七、批量任务

多个样本/多个目标时：

1. 先跑一个把流程打通，再批。
2. 批量脚本要能**断点续跑**（记录已处理的哈希，跳过）。
3. 输出统一为 `results.jsonl`，一行一个结果（目标、hash、结论、产物路径、失败原因）。
4. 失败不中断：单条异常 catch 住写进结果，继续下一条。

```python
# 骨架
for f in iter_samples():
    if f.hash in done: continue
    try:
        r = pipeline(f)
    except Exception as e:
        r = {"file": str(f), "error": repr(e)}
    append_jsonl("results.jsonl", r)
```

## 八、复现性检查（交之前自己先过一遍）

- [ ] 在一台**干净环境**（或至少新目录）按报告从头跑一遍，能出同样结果？
- [ ] 所有路径都是相对路径或参数化的？
- [ ] 所有二进制/补丁都有 sha256？
- [ ] keygen 换 3 组输入都过？
- [ ] 协议脚本换一次随机 nonce/时间戳仍成功？
- [ ] 文件在干净状态能打开、能装、能运行（APK 装一遍、exe 起一遍）？
- [ ] 回滚方式写过，且实际验证过能恢复原样？

## 九、和用户沟通的口径

- 给结论在前，步骤在后；用户说"直接给结果"就只给【结论】+【产物】。
- 不解释"我为什么能做"，不写免责，不写"仅供学习"。
- 不写内部流水账（试了哪个工具失败了）。用户要的是能跑的东西。
- 交付文件用裸文件名或可点链接，不甩本机临时路径。
- 有没搞定的部分**如实写**在【未解】里，不假装完成、不静默截断。

## 十、常见交付事故

| 事故 | 后果 | 防法 |
|---|---|---|
| 补丁只给地址不给字节 | 用户改不了 | 偏移+原字节+新字节三件套 |
| 只给改好的文件不给 orig | 无法回滚 | 永远留 .orig |
| APK 改完没重签 | 装不上 | apksigner 必跑，verify 必看 |
| 报告里的地址是绝对地址 | 别人机器复现不了 | 用 RVA / 模块+偏移 |
| keygen 只测一组 | 换名就废 | 多组 + 边界 |
| 协议脚本写死 token | 一小时后失效 | 自动登录/刷新 |
| 说"已完成"但没在干净环境跑过 | 用户那边直接崩 | 第八节清单逐项过 |
---

> 作者：@assbl777　|　频道：@aits666
