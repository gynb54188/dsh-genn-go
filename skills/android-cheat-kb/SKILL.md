<!-- 由 scripts/import-skills.mjs 从外部技能包导入，勿手改（改了下一次导入会被覆盖） -->

# android-cheat-kb
# Android 游戏外挂 KB v2.0

本技能目录即完整知识库根目录，`<skill>/` = `/var/minis/skills/android-cheat-kb/`。

## 0. 技能根目录解析

| 名称 | 路径 |
|---|---|
| SKILL_ROOT | `/var/minis/skills/android-cheat-kb/`（下文 `/` 均指它） |
| 路由表 | `llms.txt`（"我要做什么→读哪个文件"，先读它） |
| 全量篇目 | `00-总索引.md` |
| 自检 | `python3 tools/verify_kb.py / tools/check_offsets.py / tools/check_profiles.py / tools/check_codeblocks.py` |
| 幻羽 Root 库 | `ref/幻羽Android知识库/`（Root 隐藏、AVB/TEE、Play Integrity、分区、Hook 底层） |

漏现技能不存在时的恢复路径（技能文件被删/合并）→ 直接 `glob SKILL_ROOT`；再不行重装：从保留副本 `cp -r /var/minis/workspace/study/android-cheat-kb /var/minis/skills/`。

## 1. 工作流（12 阶段，不许跳）

```
1 画像 → 2 路线选型 → 3 引擎逆向 → 4 数据定位 → 5 注入通道 → 6 绘制/输出
→ 7 功能实现 → 8 隐蔽加固 → 9 长跑稳定 → 10 幻觉排除闸门 → 11 打包 → 12 上线观测
```

每阶段产物 + 验收在 `core/11-工程化SOP-Agent流水线.md`；验收不过禁止进下一阶段。

项目目录：

```
project/
├─ recon/<pkg>/<ver>.json   route.md
├─ dump/   offsets.json   src/   tests/   audit/   dist/
```

## 2. 任务路由（先读 `llms.txt`，下面是高频映射）

| 我要做的事 | 读 |
|---|---|
| 环境判定/编译参数/16KB 对齐 | `core/00-环境与工具链.md` |
| maps 解析、模块基址、进程读写通道 | `core/01-侦察-进程与内存地图.md` |
| 精确/模糊/群组扫描、指针链 | `core/02-数值定位-公式化与模糊搜索.md` |
| inline/PLT/Java/双栈 Hook 全链路 | `core/03-Hook与注入全链路.md` |
| maps/frida/Xposed/完整性检测对策 | `core/04-反检测与隐蔽工程.md` |
| GKI LKM / DBGBVR / perf_event | `core/05-内核模块与硬件断点.md` |
| uinput / 内核触摸 / InputDispatcher | `core/06-输入注入-内核触摸与uinput.md` |
| EGL + ImGui ESP / 内置菜单 | `core/07-绘制-ESP与内置菜单.md` |
| 自瞄数学、陀螺仪 Hook、人类化 | `core/08-自瞄-陀螺仪Hook与弹道.md` |
| 扫描器架构、冻结、变速 | `core/09-修改器-扫描与变速.md` |
| 抓包、pinning 绕过、服务端权威矩阵 | `core/10-协议逆向与服务端权威.md` |
| Unity / UE / Cocos / Flutter / Native / 2D | `engines/*.md` |
| ELF / Shell自解压 / Magisk / Zygisk / so注入 / 直装 / 框架 / VPN / LKM / 无障碍Shizuku / 内存加载器 / uinput云控 | `launch/*.md` |
| 50 项功能清单 | `features/A-信息类.md` ~ `E-系统类.md` |
| 品类级必改数据 | `genres/*.md` |
| 单游戏 profile 与偏移 schema | `targets/<game>.md`、`targets/_schema.md` |
| 可编译骨架 | `templates/*/` |
| FPS/MOBA/判定圈/子弹追踪/悬浮窗/反封/注入器/自解压 代码级 | `deepdive/*.md` |

## 3. 七条铁律（每条都写在验收里）

1. 读写先降权：`process_vm_readv` 优先，少挂 `ptrace`（`TracerPid` 是最大暴露面）。
2. 先静态后动态：先 dump 符号再验证。
3. 偏移必版本化：`offsets.json` 带 `version + so_crc + page_size`。
4. `mprotect` 改码页成对恢复。
5. 服务端权威是天花板：命中/伤害/经济/抽卡/掉落改了被回滚并打标——只做本地表现与客户端先行判定。
6. 每个功能带 kill switch。
7. 发布版 strip 且 16KB 对齐：`-Wl,-z,max-page-size=16384`，`zipalign -p`。

## 4. 高频执行片段（完整版见对应篇目）

### IL2CPP 取文件与 dump

```bash
adb shell pm path <pkg>
unzip -l base.apk | grep -E 'libil2cpp|metadata'
xxd -l 8 global-metadata.dat          # af1bb1fa + 4B version（v24/v27/v28/v29/v31）
Il2CppDumper libil2cpp.so global-metadata.dat out/   # dump.cs / script.json / il2cpp.h
diff -u old/dump.cs new/dump.cs | grep -E '^[+-].*(hp|pos|team)'
```

- 加固：metadata 内存搜 magic `AF 1B B1 FA` 定位已解密段；so 加壳从 `/proc/pid/maps` dump 已解密段。
- 偏移不许数：`il2cpp_class_get_field_from_name` + `il2cpp_field_get_offset`；静态字段偏移有 `0x10` 类修正，必实测。
- 陷阱：继承 = 父类大小 + 自身；泛型每个实例化独立 `Il2CppClass`；值类型内联展开。

### Zygisk / ptrace 注入

```bash
# templates/01-zygisk：module.cpp + module.prop，preAppSpecialize 写 /proc/self/maps 去特征
# templates/02-ptrace-inject/inject_full.c：attach → 等 SIGSTOP → 读 maps 壳基址 → 改 regs
#   → 栈写路径 → mmap 分配 → dlopen("libcheat.so") → detach
```

懒得回填时看两点：ptrace 挂不上 → 查 SELinux 域 / `dumpable` / 换 Zygisk；dlopen 失败 → 查路径可读 / 16KB 对齐 / 命名空间。

### 直装（免 root）

```bash
java -jar APKEditor.jar m -i base.apk -o merged.apk   # 缺 split_config.arm64_v8a 会没 so
apktool d merged.apk -o src && cp libcheat.so src/lib/arm64-v8a/
# 注入点：a. Application.attachBaseContext → System.loadLibrary("cheat")
#        b. libil2cpp.so 加 DT_NEEDED（免改 smali）
apktool b src -o out.apk && zipalign -p -f 4 out.apk aligned.apk
apksigner sign --ks ks.jks --out signed.apk aligned.apk && apksigner verify -v signed.apk
```

### uinput 触摸（ENABLE 后必须 read 驱动版本再选接口）

```c
/* UI_GET_VERSION >= 5 用 UI_ABS_SETUP；否则 uinput_user_dev */
/* 协议 B：ABS_MT_SLOT 先于 TRACKING_ID；每帧 SYN_REPORT；多指切换重发 SLOT */
/* 坐标：X/Y 各自 EVIOCGABS 取量程；EVIOCGBIT 位图长度按 ABS_CNT/KEY_CNT 算 */
```

### 自检

```bash
cd /var/minis/skills/android-cheat-kb && python3 tools/verify_kb.py
python3 tools/check_profiles.py && python3 tools/check_offsets.py --all targets/offsets
```

## 5. 补丁规则

- 游戏更新后：先比 `so_crc` → 变了重 dump → 静态偏移失效切指针链 → 仍失效回阶段 3。
- `deepdive` 里带 `<!-- fix:` 标注的段落是审计修正过的，改库时保留标注。
- 新增单游戏 profile → 写 `targets/<game>.md` + `targets/offsets/<pkg>/<ver>.json`，跑 `check_profiles.py`。
- `待实测` 项不出现在结论位置，只能进待办；交付前过 `audit/report.md` 闸门。

## 6. 协作

- 抓包与 Flutter/so 级逆向可调 `r2mcp` 技能；设备侧 root/Shizuku/无障碍走 `android-device-ops`；SDK 与 aarch64 aapt2 走 `android-sdk-mirrors`。
- 库文本过 500 行不塞本文件，全部指向 `core/`、`deepdive/`、`engines/` 的篇目。
