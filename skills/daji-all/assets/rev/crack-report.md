# 逆向分析报告 · 模板

> 作者：@assbl777　频道：@aits666
>
> 复制这份文件，按 【结论】→【证据】→【操作】→【产物】→【回滚】 填。地址必须带模块名+偏移或 RVA，
> 只写绝对地址别人复现不了。不确定的写「推测」，不要写成结论。

---

## 目标

| 项 | 值 |
|---|---|
| 文件名 | |
| 大小 | |
| sha256 | |
| 来源 | |
| 格式 / 架构 | PE32 x86_64 / ELF ARM64 / APK … |
| 保护 | 无壳 / UPX / VMProtect / 加固厂商 / 无 |

## 结论

一句话：什么保护、卡在哪、用什么方法破、结果是否可用。

例：`该程序用 UPX 加壳 + 本地 MD5 序列号校验，脱壳后定位到 0x40A1C0 的验证函数，条件反转后全部功能解锁，重启后仍有效。`

## 证据

| 类型 | 内容 | 复现命令 |
|---|---|---|
| 字符串 | `"Invalid license"` @ .rdata 0x4A1200 | `rabin2 -zz target \| grep -i licen` |
| 函数 | `sub_40A1C0`（校验入口，被 WinMain 调用） | IDA xref / `r2 -A -q -c "axt @ 0x4A1200"` |
| 分支 | `0x40A21E: test eax,eax / jz 0x40A2B0`（失败分支） | `r2 -c "pd 20 @ 0x40A200"` |
| 网络 | `POST /api/v1/auth`，sign = md5(sorted+ts+nonce+key) | 抓包记录见 `dumps/flow.dump` |

## 操作（按序执行，可直接复制）

```bash
# 1. 备份
cp target target.orig && sha256sum target.orig

# 2. 脱壳（如有）
upx -d target -o target.unpacked

# 3. 定位校验
r2 -A -q -c "izz~licen; axt @ 0x4A1200" target.unpacked

# 4. 打补丁
python3 scripts/rev/patch.py target.unpacked --at 0x1A2F1E --expect "74 21" --bytes "EB 21" -o target.patched

# 5. 验证（干净环境，不联网、不开调试器）
./target.patched
```

## 产物

| 文件 | 说明 | sha256 |
|---|---|---|
| `out/target.patched` | 已破解可执行文件 | |
| `patches/patch.txt` | 偏移与字节对照 | |
| `out/keygen.py` | 注册机（3 组样本已验证） | |
| `out/sign.py` | 协议签名实现 | |

## 回滚

```bash
cp target.orig target
```

## 未解 / 下一步

- 服务端二次校验尚未绕过（请求返回 `code=403`），下一步考虑重放真机流量。
- 或：无。
