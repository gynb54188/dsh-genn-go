# Unreal Engine 逆向（UE4 / UE5）

> **适用版本**：UE 4.23–5.5（FNamePool 时代）；ARM64　**时效**：现行　**核对日期**：2026-12-05
> **前置条件**：拿到 `libUE4.so` / `libUnreal.so`（或设备端 dump）

## 原理

UE 把反射信息放在**运行时结构**里：`GNames`（FName 池）给名字，`GUObjectArray` 给对象，`UWorld` 串起关卡与玩家。这三样拿到，就能像 Unity 一样枚举类与字段——差别是 UE 没有 `dump.cs`，要自己解析或生成 SDK。

三角洲行动、暗区突围：无限、部分 MMO 用 UE，**FPS 类目标优先掌握这条链路**。

## 1. 三个全局

| 全局 | 内容 | 找法 |
|---|---|---|
| `GNames` / `FNamePool` | 所有 FName（类名、属性名） | 搜字符串 `"None"` 附近；或找 `FName::ToString` 交叉引用 |
| `GUObjectArray` | 所有 UObject（`FUObjectItem{ obj*, flags, serial }`） | 找 `UObject::ProcessEvent` 或 `StaticFindObject` 交叉引用 |
| `GWorld` | 当前 `UWorld*` | 由 `UWorld::GetWorld()` 或 `GUObjectArray` 里筛 `World` 类实例 |

UE 4.23+ 用 `FNamePool`（分块 `FNameEntryAllocator`），4.23 之前是 `TNameEntryArray`（指针数组）。**先判版本再选解析器**。

## 2. FName 解析

```c
// FNamePool（UE4.23+）
typedef struct { uint8_t **blocks; uint32_t block_bits; uint32_t cursor; } FNamePool;

const char *fname_to_str(FNamePool *pool, uint32_t id) {
    uint32_t block = id >> 16, off = (id & 0xFFFF) * 2;   // 步长按版本实测（2 或 4）
    uint8_t *base = pool->blocks[block];
    if (!base) return NULL;
    // 头部 2 字节：bIsWide + len
    uint16_t hdr = *(uint16_t*)(base + off);
    int len = hdr >> 6;
    if (hdr & 1) return NULL;                              // wide，跳过或转码
    return (const char*)(base + off + 2);
}
```

| 坑 | 说明 |
|---|---|
| 步长 | 不同版本 `FNameEntry` 头部长度不同（2/4 字节），用已知名字反推 |
| 大小写 | UE 名字大小写不敏感，比较时统一 |
| 编号 | `FName` 低 32 位是索引，高 32 位是 number（同名不同实例） |

## 3. GUObjectArray 遍历

```c
typedef struct { void *obj; int32_t flags; int32_t cluster; int32_t serial; } FUObjectItem;
typedef struct { FUObjectItem **objects; int32_t max, num; } TUObjectArray;

void dump_objects(TUObjectArray *arr, const char *cls) {
    for (int i = 0; i < arr->num; i++) {
        FUObjectItem *it = arr->objects[i / 0x10000][i % 0x10000];   // 分块数组
        if (!it || !it->obj) continue;
        if (obj_class_name(it->obj) && !strcmp(obj_class_name(it->obj), cls))
            printf("%d %p\n", i, it->obj);
    }
}
```

`UObject` 头部：`vtable*` + `flags` + `internal_index` + `class*` + `name` + `outer*`，字段顺序随版本变化，**按 `ClassPrivate` 指针反查类名**最稳。

## 4. 从 World 到玩家

```text
GWorld
 └ UWorld::PersistentLevel (ULevel*)
    └ ULevel::Actors (TArray<AActor*>)
       └ 每个 AActor: RootComponent (USceneComponent*)
          └ RelativeLocation / ComponentToWorld (FTransform)
 └ UWorld::OwningGameInstance
    └ UGameInstance::LocalPlayers (TArray<ULocalPlayer*>)
       └ ULocalPlayer::PlayerController (APlayerController*)
          └ AcknowledgedPawn / APlayerCameraManager
```

| 目标 | 字段 |
|---|---|
| 实体坐标 | `AActor::RootComponent` → `RelativeLocation`（或 `ComponentToWorld.Translation`） |
| 实体朝向 | `RootComponent->RelativeRotation` / `ComponentToWorld.Rotation` |
| 血量 | 组件或角色自身 `Health`/`HP`（多为 `float`） |
| 队伍 | `TeamID`/`TeamNum`（`uint8`/`int32`） |
| 相机 | `APlayerCameraManager::CameraCachePrivate`（`FMinimalViewInfo`，含 `Location`/`Rotation`/`FOV`） |
| 弹速 | 武器类 `InitialSpeed`/`ProjectileSpeed` |

**遍历判据**：`ULevel::Actors` 里类名含 `Pawn`/`Character`/`Player` 的即实体；数量对得上场上人数时即可用。

## 5. W2S（UE 版）

```c
typedef struct { float m[4][4]; } FMatrix;

int ue_w2s(const FMatrix *vp, const FVector *w, float sw, float sh, FVector2D *out) {
    float x = vp->m[0][0]*w->x + vp->m[0][1]*w->y + vp->m[0][2]*w->z + vp->m[0][3];
    float y = vp->m[1][0]*w->x + vp->m[1][1]*w->y + vp->m[1][2]*w->z + vp->m[1][3];
    float z = vp->m[3][0]*w->x + vp->m[3][1]*w->y + vp->m[3][2]*w->z + vp->m[3][3];
    if (z < 0.001f) return 0;
    out->x = (sw * 0.5f) * (1.0f + x / z);
    out->y = (sh * 0.5f) * (1.0f - y / z);
    return 1;
}
```

也可以直接调 `APlayerController::ProjectWorldToScreen`（引擎处理了宽高比与安全区），代价是需要构造 `FVector2D` 参数并处理调用约定。

## 6. SDK 生成

| 工具 | 用途 |
|---|---|
| UE4SS / UE4-Dumper | 设备/PC 端 dump 类与偏移，生成 SDK |
| Dumper-7 | UE4/UE5 通用 dump，输出 C++ SDK |
| 自写 dumper | 遍历 `GUObjectArray` + `FNamePool`，输出 `classes.hpp` |

产物用法：`classes.hpp` 里每个类有完整字段偏移，直接 `obj + offsetof(APlayer, Health)` 读。

## 7. 与 Unity 的差异（做功能时的注意点）

| 维度 | Unity | UE |
|---|---|---|
| 数据获取 | `il2cpp_field_get_offset` 运行时拿 | 结构体偏移 + dump SDK |
| 坐标 | `Transform.position` | `RootComponent->RelativeLocation` |
| 相机 | `Camera.worldToCameraMatrix` | `PlayerCameraManager->CameraCache` |
| 调用函数 | `il2cpp_runtime_invoke` | `ProcessEvent`（UFunction）或直接调 native |
| 反作弊 | 多为自研/第三方 SDK | 部分用 EAC/BattlEye 移植，检测更硬 |

## 检测面

| 痕迹 | 说明 |
|---|---|
| `ProcessEvent` 调用 | 反作弊 hook 它可看到非游戏代码调用 |
| 对象遍历 | 大范围读 `GUObjectArray` 有访问局部性特征 |
| SDK 结构 | 内存中出现成规模的类名指针数组 |

## 验收

- `FNamePool` 能正确解出 `"None"`、`"Player"` 等已知名字；
- `GUObjectArray` 遍历出的 `Pawn` 数量与场上人数一致；
- W2S 结果与截图坐标误差 < 3px；
- 版本更新后，dumper 能在 30 分钟内产出新 SDK。

## 关联

- 坐标与自瞄 → [core/08](../core/08-自瞄-陀螺仪Hook与弹道.md)
- 引擎对比 → [engines/unity-il2cpp](unity-il2cpp.md)
- FPS 品类 → [genres/03](../genres/03-FPS与塔科夫like.md)
