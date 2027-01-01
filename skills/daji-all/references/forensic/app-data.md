# 应用私有目录与 sqlite 只读取证

## 目录总览

```sh
adb shell "su -c 'ls -laZ /data/data/{{pkg}}/'"
adb shell "su -c 'du -sh /data/data/{{pkg}}/*'"
```

| 子目录 | 典型内容 | 取证优先级 |
|---|---|---|
| `databases/` | `*.db`、`*.db-wal`、`*.db-shm` | 高 |
| `shared_prefs/` | `*.xml` | 高 |
| `files/` | 日志、下载、状态文件 | 中 |
| `cache/` | 图片、HTTP 缓存 | 中 |
| `code_cache/` | odex/vdex、加固产物 | 高（脱壳） |
| `no_backup/` | 设备绑定、指纹 | 高 |
| `app_webview/` | WebView Cookie、Local Storage | 中 |

## 一键只读快照

```sh
OUT=/data/local/tmp/case_$(date +%Y%m%d_%H%M%S)
adb shell "su -c 'mkdir -p $OUT'"
adb shell "su -c 'cp -a /data/data/{{pkg}}/databases/. $OUT/databases/ 2>/dev/null'"
adb shell "su -c 'cp -a /data/data/{{pkg}}/shared_prefs/. $OUT/shared_prefs/ 2>/dev/null'"
adb shell "su -c 'chmod -R 777 $OUT'"
adb pull "$OUT" ./case/
```

判据：`databases/` 下同时存在 `.db`、`.db-wal`（若应用用 WAL）。只有 `.db` 说明是 delete 模式或已 checkpoint。

## WAL 模式的正确查询

应用使用 WAL（绝大多数现代 App 默认）时，`-wal` 里是最新未合并的页。

```sh
# 1) 三件套一起拷（.db / .db-wal / .db-shm）
adb shell "su -c 'cp /data/data/{{pkg}}/databases/app.db* /data/local/tmp/db/'"
adb pull /data/local/tmp/db/ ./db/

# 2) 只读打开（sqlite3 会自动应用 wal）
sqlite3 "file:./db/app.db?mode=ro" "PRAGMA journal_mode;"
# 期望输出 wal

# 3) 列结构
sqlite3 "file:./db/app.db?mode=ro" ".tables"
sqlite3 "file:./db/app.db?mode=ro" ".schema {{table}}"

# 4) 计数与样本
sqlite3 "file:./db/app.db?mode=ro" "SELECT COUNT(*) FROM {{table}};"
sqlite3 "file:./db/app.db?mode=ro" -header -column "SELECT * FROM {{table}} LIMIT 5;"
```

若 `PRAGMA journal_mode;` 返回 `wal` 但查询结果为空，检查 `-wal` 是否为 0 字节或未被拷入。

## 常见 schema 模式

| 表名形态 | 用途 | 典型列 |
|---|---|---|
| `t_*` / `table_*` | 业务表 | `id`, `create_time`, `content` |
| `message` / `msg_*` | 消息 | `sender`, `conv_id`, `body`, `ts` |
| `account` / `user` | 账户 | `uid`, `token`, `phone` |
| `pref_kv` | 键值 | `key`, `value` |
| FTS 表 | 全文索引 | `content`, `docid` |

统一探查命令：

```sh
# 列出所有表及行数
sqlite3 "file:./db/app.db?mode=ro" \
  "SELECT name FROM sqlite_master WHERE type='table';" | while read t; do
    n=$(sqlite3 "file:./db/app.db?mode=ro" "SELECT COUNT(*) FROM \"$t\";" 2>/dev/null)
    echo "$t $n"
  done
```

判据：行数 > 0 的表即业务表候选；重点看含 `token`、`session`、`auth`、`phone` 的列名。

## 加密数据库识别

| 头部字节 | 含义 | 处置 |
|---|---|---|
| `53 51 4C 69 74 65 20 66 6F 72 6D 61 74 20 33 00` | 明文 SQLite | 直接查 |
| 随机字节且文件长度是 1024 倍数 | SQLCipher / 自研加壳 | 需取密钥；或 hook 层截获明文 |
| `47 52 45 45 4E` 等 | 其他格式 | `file` 命令判定 |

```sh
xxd -l 16 app.db
```

## shared_prefs 读取

```sh
adb shell "su -c 'cat /data/data/{{pkg}}/shared_prefs/{{name}}.xml'"
```

结构固定为 `<map><string name="k">v</string></map>`，值类型由元素名表示（`string`、`int`、`boolean`、`float`、`long`、`set`）。

## SELinux 相关

```sh
adb shell getenforce
adb shell "ls -Z /data/data/{{pkg}}/databases/app.db"
# 期望 u:object_r:app_data_file:s0:c{{n}},c{{m}}
adb shell "su -c 'cat /proc/{{pid}}/attr/current'"
# 期望 u:r:untrusted_app:s0:c{{n}},c{{m}}
```

判据：进程域与文件类别（category `c{{n}},c{{m}}`）不一致时读取被拒。`logcat` 的 `avc: denied { read } for ... scontext=... tcontext=...` 会直接给出不匹配的两侧。

## 失败分支

| 现象 | 成因 | 处置 |
|---|---|---|
| `Permission denied` 即使 root | 该设备 root 为受限（Magisk 未授 app 域） | 用 `su -c 'cat ...'` 明确走 root 域；或在终端内直接执行 |
| `database is locked` | 直连活库 | 先拷三件套再查 |
| `.tables` 为空 | 拷的是 `-wal` 未覆盖的旧库 | 带 `-wal` 一起拷 |
| 表名是乱码 | 加密库或自定义编码 | 查头部字节，走 §加密识别 |
| `no such table` | 表在 attached 库 | `.databases` 看附加库路径 |
