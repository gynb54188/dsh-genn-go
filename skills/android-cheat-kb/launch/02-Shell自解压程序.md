# 02 启动形态：Shell 自解压程序

> **适用版本**：Android 8.0–16；Toybox / BusyBox　**时效**：现行　**核对日期**：2026-12-05
> **前置条件**：root shell；目标设备有 `sh`

## 原理

把 ELF 与资源打包进一个 shell 脚本，运行时**自解压到内存或临时目录并执行**。价值有三：单一文件分发、绕过"可执行文件白名单"、落地即可删（减少静态痕迹）。

## 1. 最小自解压结构

```sh
#!/system/bin/sh
# 头部：解压逻辑
set -e
TMP=$(mktemp -d /dev/shm/.x.XXXXXX 2>/dev/null || mktemp -d /data/local/tmp/.x.XXXXXX)
trap 'rm -rf "$TMP"' EXIT INT TERM

# 从本文件尾部取 payload（PAYLOAD 行之后）
LINE=$(awk '/^__PAYLOAD__$/{print NR+1; exit}' "$0")
tail -n +"$LINE" "$0" | base64 -d | tar xz -C "$TMP"

chmod 755 "$TMP/cheat"
"$TMP/cheat" "$@"
exit 0
__PAYLOAD__
```

打包：

```bash
tar czf payload.tgz cheat lib/*.so conf.json
base64 -w0 payload.tgz >> run.sh
```

## 2. 零落盘变体（推荐）

不写磁盘，直接从 `memfd` 执行：

```sh
#!/system/bin/sh
LINE=$(awk '/^__PAYLOAD__$/{print NR+1; exit}' "$0")
tail -n +"$LINE" "$0" | base64 -d > /proc/self/fd/3 3>/dev/shm/.p || true
# 更稳的做法：用 busybox 的 fexecve 语义，或由一个小 ELF loader 读 stdin 后 memfd_create + execveat
```

纯 shell 做 `memfd` 执行受限，实用组合是：**shell 负责解压 → 交给 `templates/09-memloader` 的小 ELF 做 `memfd_create + execveat`**。

## 3. BusyBox 兜底

部分设备 `base64`/`tar` 缺失：

```sh
BB=$TMP/busybox
if ! command -v base64 >/dev/null 2>&1; then
  tail -n +"$LINE" "$0" | tail -c +$((OFF_BB)) | head -c $SZ_BB > "$BB"
  chmod 755 "$BB"
fi
```

把 busybox 也打进 payload 会把体积推到 1MB+，权衡：只在目标 ROM 确认缺工具时打。

## 4. 常见坑

| 坑 | 处理 |
|---|---|
| `mktemp` 在旧 Toybox 上参数不同 | 用 `mktemp -d /path/XXXXXX` |
| `/dev/shm` 不可执行 | 换 `/data/local/tmp`，或走 memfd |
| SELinux 拒绝执行 | 放模块目录，或用 `sh -c` 由已有域执行 |
| 脚本被当文本打开 | 文件头必须 `#!/system/bin/sh` 且无 BOM |
| `trap` 未触发 | 收到 `SIGKILL` 时清理逻辑失效 → 用启动时先清理旧目录 |

## 5. 分发形态

| 形态 | 优点 | 缺点 |
|---|---|---|
| 单文件 `.sh` | 最简 | 体积大（base64 膨胀 33%） |
| `.sh` + 外置 payload | 可分离更新 | 两个文件 |
| 伪装成配置/日志文件 | 降低注意 | 需正确后缀与权限 |

## 检测面

| 痕迹 | 检测 | 收敛 |
|---|---|---|
| 脚本内容含 `base64 -d` | 文本扫描 | 分段拼接、变量拆分 |
| 临时目录 | `ls /data/local/tmp` | 用 `/dev/shm`、随机名、退出即删 |
| 子进程链 | `sh` → `cheat` | 用 `exec` 替换进程（`exec "$TMP/cheat"`） |
| 大文件 | 体积异常 | 压缩 + 只带必需 so |

## 验收

- 单文件在干净设备上一次执行成功；
- 退出后临时目录无残留；
- `ps` 中无 `sh` 父进程残留（用 `exec`）；
- payload 解压耗时 < 300ms。

## 关联

- 内存执行 → [launch/11](11-内存加载器.md)
- 常驻 → [launch/03](03-Magisk模块.md)
- 免 root 场景 → [launch/10](10-无障碍与Shizuku.md)
