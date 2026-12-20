# targets 数据规范（offsets.json / profile schema）

> **适用版本**：schema v1　**时效**：现行　**核对日期**：2026-12-05
> **前置条件**：无；所有 profile 与偏移表必须符合本规范

## 原理

偏移是外挂里**唯一必然过期**的东西。规范化的目的：让 Agent 在游戏更新后能自动判断"哪些偏移还能用、哪些要重找"，而不是靠人肉记忆。

## 1. 文件布局

```text
targets/
├─ _schema.md              # 本文件
├─ _template.json          # 空模板
├─ <game>.md               # 单游戏 profile（人读）
└─ offsets/<pkg>/<ver>.json # 偏移表（机器读）
```

## 2. profile 字段（`<game>.md` 的 YAML 头）

```yaml
game: 王者荣耀
pkg: com.tencent.tmgp.sgame
engine: Unity/IL2CPP
abi: arm64-v8a
so: [libil2cpp.so, libunity.so]
ac: 腾讯自研
ac_version: 待核实
android: "9-16"
page_size: 4096|16384
risk: 高
verified_at: 2026-12-05
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `game` | ✅ | 中文名 |
| `pkg` | ✅ | 包名（多包名用数组） |
| `engine` | ✅ | Unity/IL2CPP、UE、Cocos、自研 |
| `abi` | ✅ | `arm64-v8a` 为主 |
| `so` | ✅ | 关键 so 列表 |
| `ac` | ✅ | 反作弊名称 |
| `ac_version` | ✅ | 具体版本或 `待核实` |
| `android` | ✅ | 支持区间 |
| `page_size` | ✅ | 4096 或 16384 |
| `risk` | ✅ | 低/中/高/极高 |
| `verified_at` | ✅ | 核对日期（超 90 天标过期） |

## 3. offsets.json schema

```json
{
  "schema": 1,
  "pkg": "com.example.game",
  "game_version": "1.2.3",
  "so": "libil2cpp.so",
  "so_crc": "00000000",
  "page_size": 4096,
  "verified_at": "2026-12-05",
  "offsets": [
    {
      "name": "local_player",
      "kind": "static",
      "module": "libil2cpp.so",
      "offset": "0x0",
      "type": "ptr",
      "authority": "client",
      "note": "单例指针"
    },
    {
      "name": "player_hp",
      "kind": "chain",
      "chain": ["local_player", "+0x0", "+0x0"],
      "type": "f32",
      "authority": "mixed",
      "note": "指针链，每级偏移待实测"
    }
  ]
}
```

| 字段 | 取值 | 说明 |
|---|---|---|
| `kind` | `static` / `chain` / `sig` | 静态偏移 / 指针链 / 特征码 |
| `offset` | 十六进制字符串 | `static` 用 |
| `chain` | 数组 | `chain` 用，首项为起始偏移名 |
| `sig` | 字符串 | `sig` 用，IDA 风格通配 |
| `type` | `u8/u16/u32/u64/i32/f32/f64/ptr/vec3/mat4` | 读多少字节 |
| `authority` | `client` / `mixed` / `server` | 决定能不能改 |
| `verified` | 布尔 | 是否实测通过 |

## 4. 校验规则（`tools/check_offsets.py`）

```text
1 schema 字段存在且为 1
2 pkg / game_version / so_crc / page_size 非空
3 每个 offset：name 唯一，kind ∈ {static, chain, sig}
4 static 必须有 offset；chain 必须有 chain；sig 必须有 sig
5 type 在枚举内
6 authority 在枚举内
7 verified=false 的条目在报告中单列，禁止进入"结论"区
```

## 5. 过期判定

| 条件 | 动作 |
|---|---|
| `verified_at` 超过 90 天 | 标 `过期待核` |
| `so_crc` 与当前 so 不符 | 全部 static 偏移标失效，需重 dump |
| `page_size` 不符 | 重新确认设备 |
| 连续 3 次解析失败 | 触发重新解析流程（[core/01](../core/01-侦察-进程与内存地图.md) §5） |

## 6. 写作要求（profile 正文）

```text
## 基本信息        ← YAML 头 + 一句话定位
## 引擎与文件      ← so 列表、metadata 位置、dump 方式
## 反作弊          ← 已知手段 + 版本 + 核对日期
## 值得改的数据    ← 10 项以内，标 authority
## 功能可行度      ← 表：功能 / 可行 / 风险 / 备注
## 已知坑          ← 实测踩过的
## 待采集          ← 明确列出还没验证的
```

**待采集区必须存在**，且不能为空——空的待采集区意味着要么全验证完了（少见），要么在编。

## 关联

- 用法 → [core/11](../core/11-工程化SOP-Agent流水线.md) §2
- 校验脚本 → `tools/check_offsets.py`
