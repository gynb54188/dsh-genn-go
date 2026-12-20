# dm-verity 与 Merkle 树

<!-- freshness -->

> **适用版本**：Android 11–17（API 30–37）　**时效**：现行　**核对日期**：2026-12-05

> **版本注记**：`dm-verity` 为 Linux 内核特性，Android 用 `hashtree` 描述符配置。

## 作用

`dm-verity` 提供**读取时校验**：每次从分区读一个数据块，内核先校验它的哈希是否在 Merkle 树中正确。这样即使分区可写，也无法悄悄改内容——改了就读不出来。

这是 `hashtree` 描述符的运行时实现。

## 内容与格式

Merkle 树结构：

```text
Level 2（根）      [H(H01||H23)]
                    /            \
Level 1        [H(H0||H1)]   [H(H2||H3)]
                /      \        /      \
Level 0      [H0]     [H1]    [H2]     [H3]
               |        |       |        |
数据块        B0       B1      B2       B3
```

参数：

| 参数 | 典型值 | 说明 |
| --- | --- | --- |
| 数据块大小 | 4096 | 与页大小一致 |
| 哈希块大小 | 4096 | 一个哈希块装多个哈希 |
| 哈希算法 | `sha256` | 也可 `sha512` |
| 盐 | 随机 | 防彩虹表 |
| 树位置 | 分区尾部 | `tree_offset` |

计算根哈希：

```sh
avbtool add_hashtree_footer \
  --image system.img \
  --partition_name system \
  --partition_size <bytes> \
  --hash_algorithm sha256 \
  --salt <hex>
```

输出会打印 `root_digest`，该值写入 `vbmeta` 的 `hashtree` 描述符。

## 在启动链中的位置

bootloader 校验 `vbmeta` 后，`init` 依据描述符建立 device-mapper 表：

```text
init → dmctl 创建 verity 设备
     → 参数：数据设备、树设备、root_digest、salt、块大小
     → 挂载 /dev/block/dm-N 为 /system
```

从此刻起，所有对 `/system` 的读取都经过校验。

## 在验证链中的位置

它是 `hashtree` 描述符的运行时部分。启动时的校验是「树根对不对」，运行时的校验是「每个块对不对」。

| 阶段 | 校验对象 |
| --- | --- |
| 启动 | 树根哈希 vs `vbmeta` 中的 `root_digest` |
| 运行 | 每个数据块 vs Merkle 树 |

## 谁写入、谁更新

| 途径 | 说明 |
| --- | --- |
| 构建时 | `avbtool add_hashtree_footer` |
| OTA | 写入非活动槽 |
| 关闭 verity | `--disable-verity`（改 `vbmeta` flags） |

## 槽位与动态分区关系

逻辑分区（在 `super` 内）同样支持 verity，`init` 对每个逻辑分区单独建表。

```sh
adb shell 'cat /proc/self/mountinfo | grep verity'
adb shell 'dmsetup status 2>/dev/null | head'
```

## 与 Root 的关系

| 操作 | 结果 |
| --- | --- |
| 改 `/system` 内文件（真改分区） | 读取时校验失败，I/O 错误 |
| Systemless 叠加 | 不改底层块，校验不受影响 |
| 关闭 verity | 可随意改，但 `veritymode=disabled` |

Systemless 之所以是主流方案，正是因为它绕开了 verity：模块文件在 `/data`，通过 overlay 叠加到挂载视图，底层 `system` 分区字节不变。

## 检测信号

| 判据 | 命令 | 说明 |
| --- | --- | --- |
| `ro.boot.veritymode` | `getprop` | `enforcing`／`logging`／`disabled` |
| 挂载表含 `verity` | `grep verity /proc/self/mountinfo` | 正常设备应有 |
| 读取报 I/O 错误 | `dmesg` | 校验失败痕迹 |

```sh
adb shell 'getprop ro.boot.veritymode'
adb shell 'dmesg | grep -i verity | tail -10'
```

## 查看与取证命令

```sh
adb shell 'dmsetup status'
adb shell 'cat /proc/self/mountinfo | grep -E "verity|dm-"'
avbtool info_image --image vbmeta.img | grep -A6 "Hashtree descriptor"
```

## 故障表现与恢复

| 现象 | 原因 | 恢复 |
| --- | --- | --- |
| 某些文件读取失败 | 块被改，校验失败 | 刷回官方分区 |
| 开机卡在动画 | 关键块校验失败 | 同上 |
| `veritymode=logging` | 校验失败但只记录 | 检查分区完整性 |
| 关闭 verity 后正常 | 之前是校验失败导致 | 恢复官方镜像可重新开启 |

`logging` 模式是排查利器：校验失败不阻止读取，但会在 `dmesg` 留痕。

## 一句话

`dm-verity` 把「分区完整性」从启动时的一次性检查，变成运行时的持续保证。它的存在解释了为什么「直接改系统文件」这条路在现代 Android 上走不通。

[dm-verity](https://source.android.com/docs/security/features/verifiedboot/dm-verity) · [Linux dm-verity](https://docs.kernel.org/admin-guide/device-mapper/verity.html) · [下一篇：chained vbmeta](05-chained-vbmeta.md)
