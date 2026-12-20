# Unity / IL2CPP 逆向

> **适用版本**：Unity 2018–6.x；metadata v24–v31；ARM64　**时效**：现行　**核对日期**：2026-12-05
> **前置条件**：拿到 `libil2cpp.so` 与 `global-metadata.dat`（或可在设备上 dump）

## 原理

IL2CPP 把 C# 编译成 C++ 再编译成 native，**元数据留在 `global-metadata.dat`，代码在 `libil2cpp.so`**。两者合起来能还原出完整的类名、字段名、方法签名与偏移——这是 Unity 手游外挂效率远高于自研引擎的根本原因。

绝大多数国产手游（王者荣耀、和平精英、暗区突围、三角洲行动、金铲铲之战等）都是 Unity，所以这条链路是**主力路线**。

## 1. 取文件

```bash
adb shell pm path <pkg>                       # 得到 base.apk 路径（可能多个 split）
adb pull <base.apk>
unzip -l base.apk | grep -E 'libil2cpp|metadata|unity'
# 常见位置
#   lib/arm64-v8a/libil2cpp.so
#   assets/bin/Data/Managed/Metadata/global-metadata.dat
```

加固/加密场景（metadata 被壳保护）：

| 情况 | 处理 |
|---|---|
| metadata 加密 | 设备上运行时 dump 内存（找到解密后基址，按 magic 定位） |
| so 被加壳 | 运行时从 `/proc/pid/maps` 找已解密段 dump |
| 分卷 split APK | 逐个 `adb pull` 后合并 |
| AssetBundle 内 | 先解 bundle 再取 |

内存 dump 定位 metadata：搜 magic `0xFAB11BAF`（小端 `AF 1B B1 FA`）。

## 2. 版本与 magic

| 项 | 值 |
|---|---|
| metadata magic | `0xFAB11BAF` |
| 版本字段 | 紧随 magic 的 4 字节 int |
| 常见版本 | v24（Unity 2018–2019）、v27/v28（2020–2021）、v29/v31（2021+） |
| 版本不匹配后果 | 头部结构体字段顺序不同，dump 工具直接报错 |

**版本必须实测**，不要按 Unity 大版本猜。读取：

```bash
xxd -l 8 global-metadata.dat
# 00000000: af1b b1fa 1f00 0000   → magic + version 31
```

## 3. dump 工具链

| 工具 | 输入 | 输出 | 备注 |
|---|---|---|---|
| Il2CppDumper | so + metadata | `dump.cs`、`script.json`、`il2cpp.h` | 主力，支持 v24–v31 |
| Cpp2IL | so + metadata | 可编译 C# 工程 | 适合读逻辑 |
| Il2CppInspector | so + metadata | .NET 程序集 | 配合 dnSpy |
| Zygisk-Il2CppDumper | 设备端 | 直接吐 dump | 免拉文件，适合加固包 |

```bash
Il2CppDumper.exe libil2cpp.so global-metadata.dat out/
# 产物：out/dump.cs（类与字段）、out/script.json（地址与 RVA）、out/il2cpp.h（结构体）
```

## 4. 从 dump 到偏移

`dump.cs` 里字段顺序 = 内存布局顺序，但**起始偏移要看 `il2cpp_field_get_offset`**，不能靠数。两种拿法：

```c
// 运行时拿（推荐，版本无关）
Il2CppClass *k = il2cpp_class_from_name(image, "Player", "PlayerEntity");
FieldInfo *f = il2cpp_class_get_field_from_name(k, "hp");
size_t off = il2cpp_field_get_offset(f);      // 字节偏移
```

```c
// 静态拿（dump 产物里读，注意基类字段要累加）
// script.json 里有每个 field 的 offset，但要加上父类大小
```

| 坑 | 说明 |
|---|---|
| 继承 | 子类字段偏移 = 父类大小 + 自身偏移，dump 工具通常已算好，仍要抽查 |
| 泛型类 | 每个实例化是独立 `Il2CppClass`，偏移可能不同 |
| `string`/数组 | 是引用（指针），读内容要二次解引用；`string` 结构为 `[len][chars]` |
| `List<T>` | 结构为 `[items ptr][size][version]`，读 `items` 再按索引 |
| 值类型嵌套 | 内联展开，偏移连续 |
| 静态字段 | 在 `Il2CppClass->static_fields` 指向的块里，偏移为 `field->offset` 减 `0x10` 之类的修正要实测 |

## 5. 定位关键数据（通用套路）

| 目标 | 类/字段线索 |
|---|---|
| 本地玩家 | `Player`/`LocalPlayer`/`MainPlayer` + `isLocal`/`isMine` 布尔 |
| 实体列表 | `List<Player>`、`Dictionary<int, Actor>`、`EntityManager` 单例 |
| 坐标 | `Transform.position`（`Vector3`）或实体自身 `position`/`pos` |
| 血量 | `hp`/`health`/`curHp` + `maxHp`/`maxHealth` 成对出现 |
| 相机 | `Camera.main` → `worldToCameraMatrix`、`projectionMatrix` |
| 骨骼 | `Animator`/`SkinnedMeshRenderer.bones`（`Transform[]`） |
| 队伍 | `teamId`/`camp`/`isEnemy` |
| 名字 | `playerName`/`nickName`（`string`） |

查找方式：

```text
1 dump.cs 里 grep 类名关键字（Player/Actor/Entity/Unit/Hero）
2 找到含坐标 + 血量的类 → 大概率是实体
3 用 script.json 里的 RVA 在 IDA 里交叉引用，找"谁遍历了这个数组"
4 遍历点通常是 Update/OnLateUpdate 里的 for 循环 → 拿到管理器单例
```

## 6. 调用托管方法

```c
// 前提：已拿到 Il2CppDomain 与目标方法
Il2CppDomain *dom = il2cpp_domain_get();
il2cpp_thread_attach(dom);                    // 非 Unity 线程必须先 attach

MethodInfo *m = il2cpp_class_get_method_from_name(k, "WorldToScreenPoint", 1);
void *args[1] = { &worldPos };                // 值类型传地址
Il2CppObject *ret = il2cpp_runtime_invoke(m, NULL, args, NULL);   // 静态方法 obj 传 NULL
```

| 用途 | 方法 |
|---|---|
| 世界转屏幕 | `Camera.WorldToScreenPoint` |
| 取组件 | `GameObject.GetComponent<T>` |
| 找对象 | `Object.FindObjectsOfType<T>` |
| 读配置 | 各类 `Config`/`Table` 单例 |

调用托管方法比手算矩阵稳（引擎自己处理了各种投影变体），代价是有 GC 与线程要求。

## 7. 版本更新后的存活策略

| 数据 | 存活率 | 做法 |
|---|---|---|
| 类名/字段名 | 高（除非改名混淆） | dump 重建，脚本化 diff |
| 字段偏移 | 中 | 每次更新重算，写 `offsets.json` 的 `version` |
| 静态单例地址 | 低 | 走指针链（[core/02](../core/02-数值定位-公式化与模糊搜索.md) §6） |
| 函数 RVA | 低 | 特征码定位（函数头 32 字节 + 通配） |

自动化 diff：

```bash
# 新旧 dump 对比，输出字段偏移变化表
diff -u old/dump.cs new/dump.cs | grep -E '^[+-].*(hp|pos|team)'
```

## 检测面

| 痕迹 | 说明 |
|---|---|
| `il2cpp_*` 符号调用 | 反作弊可 hook `il2cpp_class_from_name` 记录调用者 |
| 托管栈 | `il2cpp_runtime_invoke` 会在托管栈留帧 |
| metadata 读取 | 运行时不读 metadata 就不留痕，静态 dump 更安全 |
| 结构体扫描 | 反作弊扫"疑似外挂结构"（大量指针 + 坐标） |

## 验收

- `dump.cs` 中能找到 ≥ 1 个含坐标与血量的实体类；
- `il2cpp_field_get_offset` 拿到的偏移与"改值后界面变化"一致；
- 目标版本更新后，diff 脚本能在 10 分钟内产出偏移变化表；
- `il2cpp_runtime_invoke` 调用 `WorldToScreenPoint` 返回值与截图坐标吻合（误差 < 3px）。

## 关联

- 数值搜索 → [core/02](../core/02-数值定位-公式化与模糊搜索.md)
- 坐标与自瞄 → [core/08](../core/08-自瞄-陀螺仪Hook与弹道.md)
- 单游戏 profile → [targets/](../targets/)
