# Flutter / Dart AOT 逆向

> **适用版本**：Flutter 3.x；Dart 3.x AOT（`libapp.so`）；ARM64　**时效**：现行　**核对日期**：2026-12-05
> **前置条件**：拿到 `libapp.so`（`lib/arm64-v8a/`）与 `flutter_assets/`

## 原理

Flutter 把 Dart 代码 AOT 编译进 `libapp.so`，**没有 IL2CPP 那样的元数据表**，但保留了 **snapshot 结构**：类表、函数表、`ObjectPool`、字符串常量都在。反解这些结构就能恢复类名与函数位置。

游戏用 Flutter 的相对少，但工具类、部分新游、以及带 Flutter 壳的应用常见。定位优先级低于 Unity/UE，作为补充能力。

## 1. 取文件

```bash
unzip -l base.apk | grep -E 'libapp.so|flutter_assets'
adb pull <apk>
unzip base.apk 'lib/arm64-v8a/libapp.so' 'assets/flutter_assets/*'
```

| 文件 | 内容 |
|---|---|
| `libapp.so` | AOT snapshot（代码 + 对象池 + 类/函数表） |
| `kernel_blob.bin` | debug 包的 kernel IR（可读性更好） |
| `isolate_snapshot_data` | 旧版本（Flutter 1.x）格式 |
| `vm_snapshot_data` | 旧版本 VM 数据 |

## 2. 工具链

| 工具 | 用途 | 备注 |
|---|---|---|
| Blutter | 解析 `libapp.so`，输出伪 Dart 代码与类/函数列表 | 需匹配 Dart 版本 |
| reFlutter | 改包 + 流量分析 | 偏网络侧 |
| Doldrums / Dart 反编译脚本 | 恢复部分逻辑 | 版本敏感 |
| IDA + 手工 | 定位字符串与调用点 | 兜底 |

```bash
python blutter.py path/to/lib/arm64-v8a out_dir
# 产物：out_dir/asm/（伪汇编）、out_dir/pp.txt（对象池）、out_dir/objs.txt（类与函数）
```

**版本必须匹配**：Blutter 依赖 Dart snapshot 的哈希，Dart 大版本变化会导致解析失败。先看：

```bash
strings libapp.so | grep -m1 'Dart VM version'
```

## 3. 关键结构

| 结构 | 作用 |
|---|---|
| `ObjectPool` | 常量池：字符串、类型、函数入口集中在此 |
| `ClassTable` | 类 ID → 类信息（名字、字段布局、父类） |
| `Code` 对象 | 函数入口与指令 |
| `Isolate` | 运行时根，持有堆与栈 |

读字符串：

```text
1 在 libapp.so 里搜目标字符串（UTF-8 明文常在）
2 反查引用它的 ObjectPool 索引
3 由索引找到使用该常量的函数（Code 对象）
```

## 4. 定位数据的思路

Dart 对象在堆上，布局为 `[header][fields...]`，字段顺序由类定义决定。

| 目标 | 做法 |
|---|---|
| 实体列表 | 找 `List<Entity>` 的 growth 逻辑；或从 `Widget` 树反推 |
| 坐标 | Dart 侧多为 `Offset`/`Vector2`（两个 `double`） |
| 状态 | `State` 对象字段，随 `setState` 变化 |
| 网络数据 | 多在 `dio`/`http` 层，走协议路线更省力（[core/10](../core/10-协议逆向与服务端权威.md)） |

实战优先级：**Flutter 游戏的数据流通常集中在少数几个 service 类**，从网络层或 `ObjectPool` 里的 URL 字符串切入，比硬啃 AOT 汇编快得多。

## 5. 运行时介入

| 方式 | 可行性 | 说明 |
|---|---|---|
| hook native 函数 | 高 | `libapp.so` 里仍有大量 native 调用（`malloc`、`open`、`socket`） |
| hook Dart 函数 | 低 | AOT 后无解释器，函数入口为直接调用，inline hook 可行但需精确定位 |
| 改 Dart 堆对象 | 中 | 需先由 `ClassTable` 确定布局，字段偏移靠反解 |
| 网络层改包 | 高 | Dart 的 `dio` 最终走 native socket，hook `send/recv` 即可 |

```c
// 最实用的入口：hook socket 层看明文（若为 HTTP）
ssize_t (*orig_send)(int, const void*, size_t, int);
ssize_t my_send(int fd, const void *buf, size_t n, int f) {
    log_hex("TX", buf, n);
    return orig_send(fd, buf, n, f);
}
```

## 6. 与其它引擎的差异

| 维度 | Flutter | Unity |
|---|---|---|
| 元数据 | snapshot 结构，需专用工具 | `global-metadata.dat`，工具成熟 |
| 逻辑可读性 | 低（AOT 汇编） | 高（`dump.cs`） |
| 数据修改 | 难（堆布局需反解） | 易（字段偏移直接拿） |
| 推荐切入 | 网络层 / native 边界 | 内存直读 |

## 检测面

| 痕迹 | 说明 |
|---|---|
| `libapp.so` 被改 | 哈希校验 |
| 额外 so | `maps` 扫描 |
| 堆对象异常 | 结构校验（少见于游戏） |

## 验收

- Blutter 能输出类与函数列表，且包含目标业务关键字；
- 能在 `ObjectPool` 中定位 ≥ 3 个业务字符串；
- 通过 socket hook 能看到 ≥ 1 个可解析的业务报文。

## 关联

- 协议层 → [core/10](../core/10-协议逆向与服务端权威.md)
- 注入 → [launch/05](../launch/05-so注入.md)
