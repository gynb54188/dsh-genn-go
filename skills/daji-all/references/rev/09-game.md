# 09 · 游戏内存修改与外挂

## 一、工具分工

| 场景 | 工具 |
|---|---|
| Windows 单机/客户端 | Cheat Engine、ReClass.NET、x64dbg |
| Android（有 root） | GameGuardian、Frida、GameKiller |
| Android（免 root） | Frida gadget 重打包、虚拟空间 |
| Unity il2cpp | Il2CppDumper + Frida/IDA |
| 反作弊环境 | 见第四节 |

## 二、内存扫描

### 2.1 三种扫描类型

| 类型 | 用途 |
|---|---|
| Exact Value | 已知数值（HP 满值、金币） |
| Unknown initial value + Increased/Decreased | 不知道数值，只知道变化方向 |
| Value between | 范围（0~100 的血条百分比） |

### 2.2 数据类型踩坑

| 表面数值 | 实际类型 | 判断方法 |
|---|---|---|
| 100 | int32 | 最常见 |
| 100.0 | float（4 字节） | 扫描 float，浮点误差 ±0.5 |
| 100.5 | double | 少见，模拟器/物理量 |
| 999999999 | int64 | 大数值溢出前 |
| 血条 80% | float 0.8 或 int 8000（缩放 10000） | 先扫 8000 再扫 0.8 |
| 时间 | int32 秒 / int64 毫秒 | 看递增速度 |

**关键**：数值可能是**加密/混淆**的（XOR key、异或随机数、浮点反码）。搜不到就用 "Unknown initial value + 变化方向" 逆推，或者 hook 显示函数。

### 2.3 CE 五步

1. 打开进程 → 输入当前值 → First Scan。
2. 让数值变化 → 输入新值 → Next Scan（通常 2-4 轮就剩 1-10 个地址）。
3. 双击加入地址列表 → 改值 → 观察界面是否变化。
4. **改值后界面没变**：说明改的是副本，真正的值在别处 → 对候选地址下"写入断点"，找谁读它。
5. 找到"被反复写入"的地址后，`Find out what accesses this address` → 抓指令 → 得到基址+偏移。

### 2.4 判据

- 修改后**重启游戏仍生效** → 你改的是真实数据；重启失效 → 你改的是显示层/临时变量。
- 改一个值同时影响多个显示 → 找到的是共享结构体字段。

## 三、指针链（重启后地址会变）

```
[基址模块] + 0x01A2B3C4 → ptr1 → +0x18 → ptr2 → +0x2C → 数值
```

CE：`Pointer scan for this address` → 得到上千条候选 → 重启游戏，用"只保留仍然有效的"过滤 → 剩下 1-5 条 → 验证。

简化技巧：
- 优先选"模块基址 + 静态偏移"的链（`game.exe+0x123456`），这种最稳。
- 深度 3-4 层足够，超过 6 层的链不可靠。
- 指针扫描时把 `Max level` 设 4、`Max offset` 设 0x2000，能少一大半噪音。

## 四、代码注入

### 4.1 三种落点

| 落点 | 优点 | 缺点 |
|---|---|---|
| 外部进程（OpenProcess + WriteProcessMemory + CreateRemoteThread） | 简单、不用改游戏文件 | 有反作弊就死 |
| 注入 DLL | 逻辑自由、能调 API | 加载即被扫 |
| 修改游戏文件（patch） | 最稳、重启仍在 | 更新即失效，有完整性校验会崩 |

### 4.2 detour 最小实现（x64）

```c
// 把目标函数前 12 字节改成 jmp 到我们的函数
// FF 25 00 00 00 00 + 8 字节绝对地址 = 14 字节，或 push/ret 方案
void install_hook(void* target, void* hook) {
    DWORD old;
    VirtualProtect(target, 14, PAGE_EXECUTE_READWRITE, &old);
    BYTE patch[14] = {0xFF, 0x25, 0,0,0,0};
    *(void**)(patch + 6) = hook;
    memcpy(target, patch, 14);
    VirtualProtect(target, 14, old, &old);
}

// 被 hook 的函数要保留原始前 14 字节的 trampoline
```

成熟库直接用 **MinHook / Detours / frida Interceptor**，别手写 trampoline（指令长度不固定，容易把指令切一半）。

### 4.3 共享指令处理

如果目标指令被多个路径调用，直接改会让其他功能崩。
解决：**只改"结果使用点"**（比较处），不改"产生处"。

## 五、调用游戏函数

```c
// 例：调用 GetPlayer() 拿到对象指针
typedef void* (__thiscall *GetPlayer_t)(void* thisptr);
GetPlayer_t GetPlayer = (GetPlayer_t)(base + 0x1A2B3C);
void* player = GetPlayer(gameInstance);

// 调方法改属性
typedef void (__thiscall *SetGold_t)(void*, int);
SetGold_t SetGold = (SetGold_t)(base + 0x2C3D4E);
SetGold(player, 999999);
```

判断调用约定：
- x64 Windows：前 4 参数用 `RCX/RDX/R8/R9`，其余上栈；成员函数 `this` 在 `RCX`。
- x86：`__thiscall` 的 `this` 在 `ECX`，`__stdcall` 由被调方清栈，`__cdecl` 由调用方清栈。

## 六、反作弊

### 6.1 常见类型与检测面

| 反作弊 | 平台 | 检测手段 |
|---|---|---|
| VAC | Steam | 特征码扫描、模块完整性、可疑句柄 |
| EAC / BE | 多人游戏 | 内核驱动、进程枚举、内存扫描、句柄检查、心跳 |
| 腾讯 TP / 网易 | 国内网游 | 内核驱动、文件校验、行为检测 |
| 手游反外挂 | Android | 完整性校验、ptrace 检测、内存扫描、设备指纹 |

### 6.2 现实评估（必须先说清）

- **内核级反作弊（EAC/BE/VAC/TP）**：绕过 = 驱动对抗，需要签名驱动、漏洞利用或硬件方案；每次更新都要重做。这不是"改个内存"就能解决的事。
- **能稳的路线**：
  1. 硬件级（DMA 卡 + 第二台机器）——检测面最小，成本 300-1000 元。
  2. 外部视觉（采集卡 + 图像识别 + 模拟输入）——完全不动目标进程。
  3. 单机/离线游戏——直接 CE，没有反作弊。
  4. 私服/自建服务端——随便改。
- **必被检测的路线**：注入 DLL、改游戏文件、CE 附加、Frida 附加到受保护进程。

### 6.3 常见检测与处置

| 检测 | 处置 |
|---|---|
| 模块枚举（找未知 DLL） | 手工映射（Manual Map）不注册模块 |
| 句柄扫描（OpenProcess） | 用内核驱动或 DMA |
| 内存特征（CE 的特征串） | 换自写工具，不改 CE 的标记 |
| 完整性校验 | 不改文件，全部运行时 |
| 心跳/行为分析 | 加随机延时、模拟人类输入曲线 |
| 截图检测 | 不覆盖 HUD |

## 七、Android 游戏

### 7.1 GameGuardian

```
搜数值 → 改 → 冻结；或 "Xa" 加密搜索
脚本：GG 的 Lua API 能写更复杂的自动化
```

### 7.2 Frida 方案

```javascript
// 改 Unity il2cpp 的字段值
const base = Module.findBaseAddress("libil2cpp.so");
const getGold = base.add(0x1A2B3C);
Interceptor.attach(getGold, {
  onLeave(r) { r.replace(ptr(999999)); }
});

// 直接改内存
const addr = base.add(0x5A6B7C);
Memory.writeInt(addr, 999999);
```

### 7.3 免 root

- 虚拟空间（VirtualXposed / 太极 / 双开助手）：目标跑在容器里，容器内 hook。
- 重打包 + gadget（见 08 第九节）。
- 云手机 / 模拟器 + 有 root 的镜像。

## 八、稳定性

| 问题 | 原因 | 解法 |
|---|---|---|
| 改完崩溃 | 改了只读区/代码段 | 改数据区，或改页属性 |
| 改完没效果 | 双份变量（客户端 + 服务端） | 找服务端权威的那一份 |
| 数值被重置 | 有定时同步线程 | 冻结，或 hook 同步函数 |
| 指针失效 | 对象重建 | 每次用前重新解析指针链 |
| 掉帧 | 高频 hook | 只在需要时 attach，用完 detach |

## 九、交付

给用户的产物：
- CE 表（`.CT`）或 Frida 脚本（`.js`）+ 启动命令。
- 偏移表：`模块基址 + 偏移`，注明游戏版本号（更新后会变）。
- 使用说明：先启动游戏 → 再跑脚本 → 快捷键。
---

> 作者：@assbl777　|　频道：@aits666
