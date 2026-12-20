# 08 自瞄：陀螺仪 Hook 与弹道

> **适用版本**：Android 8.0–16；Unity 2019–6.x；UE4/UE5　**时效**：现行　**核对日期**：2026-12-05
> **前置条件**：已拿到相机矩阵/朝向、实体坐标、屏幕尺寸（[core/07](07-绘制-ESP与内置菜单.md) §2）

## 原理

自瞄 = **求目标角度差 → 用某个通道把视角转过去**。通道有三类：

| 通道 | 入口 | 检测强度 | 精度 |
|---|---|---|---|
| 触摸拖动 | `/dev/input`、uinput（[core/06](06-输入注入-内核触摸与uinput.md)） | 中（有触摸轨迹可分析） | 受灵敏度/加速度影响 |
| 直接写视角 | 改 `yaw/pitch` 字段或 `Transform.rotation` | 高（与输入不同源，易被交叉校验） | 最高 |
| 陀螺仪注入 | hook 传感器数据源 | **低**（很多反作弊只看触摸） | 高（走原生输入路径） |

陀螺仪路线之所以值钱：游戏把陀螺仪当作"合法输入设备"，注入的角速度会走完整的输入管线，最终由游戏自己算出视角 —— 输入侧看不到任何合成触摸。

## 1. 角度求解

```c
#include <math.h>

typedef struct { float x, y, z; } vec3;

// 世界坐标 → 目标相对相机的偏航/俯仰（度）
void aim_angles(const vec3 *cam, const vec3 *tgt, float *yaw, float *pitch) {
    float dx = tgt->x - cam->x, dy = tgt->y - cam->y, dz = tgt->z - cam->z;
    *yaw   = atan2f(dx, dz) * 57.29578f;      // 弧度 → 度（180/π）
    float hyp = sqrtf(dx*dx + dz*dz);
    *pitch = atan2f(dy, hyp) * 57.29578f;     // 注意引擎 Y 轴朝上/朝下的符号
}
```  <!-- fix: 原文用 atan2f/sqrtf 却没给 <math.h>；57.29578f 注明是 180/π -->

`atan2f(dx, dz)` 的约定是"0° 指向 +Z、顺时针为正"，Unity 的 `Transform.eulerAngles.y` 与之同构；UE 用 `Z` 朝上，垂直角应换成 `atan2f(dz, hyp_xy)`，水平角换成 `atan2f(dy, dx)`。

符号与坐标系必须实测：Unity 是左手系 Y 上，UE 是左手系 Z 上，部分自研引擎 Z 上右手系。**判定方法**：把角色朝向正北，读一次 `yaw`；转 90° 再读，看符号是否与 `atan2` 一致。

## 2. 目标选择评分

```c
float score(const ent_t *e, const vec3 *cam, const vec3 *cam_fwd, float fov_deg) {
    float d  = dist(cam, &e->pos);
    float a  = angle_between(cam_fwd, dir_to(cam, &e->pos));   // 度，与 fov_deg 同单位
    if (a > fov_deg) return -1;                                 // FOV 外
    float s = 100.0f;
    s -= a * 1.5f;                       // 越靠近准星越优先
    s -= d * 0.02f;                      // 越近越优先
    if (e->hp < 30) s += 15.0f;          // 残血优先
    if (e->visible) s += 25.0f;          // 可见优先
    if (e->is_teammate) return -1;
    return s;
}
```  <!-- fix: 原代码用了未声明的 cam_fwd（编译级未定义符号），且把角度 a 与名为 fov_px 的像素阈值比较，单位不自洽 -->

上例中 `dist`/`angle_between`/`dir_to` 是伪代码，落地时换成你手里的向量库实现（`angle_between` 用 `acosf(dot/(|a||b|))` 再转度）。

| 策略 | 适用 |
|---|---|
| 最近准星（角度优先） | 通用，最像人 |
| 最近距离 | 近战、喷子 |
| 最低血量 | 收割 |
| 威胁度（正在瞄准我） | 反打，需要读对方视角 |

## 3. 平滑与人类化

硬拉必被封。三层处理（以下为伪代码，`clamp`/`clampf`/`randf`/`expf` 需自行实现或引 `<math.h>`）： <!-- fix: 原代码块直接当 C 用，但 clamp/randf 未定义，标注伪代码避免照抄编译失败 -->

```c
// ① 速度限制：每帧最大转动角
float max_step = 12.0f;                        // 度/帧，按灵敏度调
delta = clamp(delta, -max_step, max_step);

// ② 缓动：接近目标时减速（指数逼近）
cur += (target - cur) * (1.0f - expf(-k * dt));   // k ≈ 8~20

// ③ 抖动：叠加低频噪声，模拟手抖
cur += sinf(t * 3.1f) * 0.15f + randf(-0.08f, 0.08f);
```

| 参数 | 建议 | 说明 |
|---|---|---|
| FOV | 3°–8°（移动端） | 太大像锁头，太小命中率低 |
| 最大角速度 | 300–600 °/s | 人类快速转身的峰值通常在数百 °/s 量级，取 700 °/s 作硬上限 | <!-- fix: 原文把"人类极限约 700 °/s"当确定值；这是经验上限，不是实测常数 -->
| 反应延迟 | 80–220ms 随机 | 人类视觉反应 |
| 丢失目标 | 保留 150–300ms 余量 | 模拟"跟丢一下" |
| 单局触发率 | 命中率控制 40%–65%（近距偏上限、中远距偏下限） | 100% 命中是最强指纹 | <!-- fix: 原文写 55%–75%，与 §6 的"人类 20%–45%"和验收的"40%–65%"三处互相矛盾，统一到 40%–65% 并按距离分段 -->

## 4. 陀螺仪 Hook（核心）

### 4.1 数据源定位

| 游戏形态 | 数据源 | hook 点 |
|---|---|---|
| Unity `Input.gyro` | `UnityEngine.Gyro` → native 侧的 gyro 读取函数 | `libunity.so` 里按字符串/交叉引用定位具体函数（不同 Unity 版本符号不同，别硬编码名字） | <!-- fix: 原文写死 `Gyro::GetGyro` 这个符号名，libunity.so 并没有稳定的同名导出，属于臆造的具体符号 -->
| 原生 NDK | `ASensorEventQueue_getEvents` | `libandroid.so` 的导出符号 |
| Java `SensorManager` | `SensorEventListener.onSensorChanged` | Java 层（Zygisk/LSPosed） |
| 自研 | `ioctl`/`read` 传感器 HAL | 内核层 |

注意覆盖面：`ASensorEventQueue_getEvents` 只覆盖走 NDK 传感器 API 的进程；Unity/UE 常同时走 Java 的 `SensorEventListener`，只 hook 一边会出现"游戏里有陀螺仪数据但注入无效"。 <!-- fix: 原文没提覆盖面，容易误判"最通用" -->

> **待实测**：目标游戏实际走的传感器入口。验证：`frida-trace -U -i "ASensorEventQueue_getEvents" <包名>` 与 `-j "*onSensorChanged"` 各挂 30 秒，看哪一路有调用；`cat /proc/<pid>/maps | grep libunity` 后再在 IDA 里按字符串 `Input.gyro` 交叉引用确认 native 符号。（记录 Unity 版本/包名/结果）

最通用的是 `ASensorEventQueue_getEvents`：

```c
#include <android/sensor.h>      /* ASensorEventQueue / ASensorEvent / ASENSOR_TYPE_* */

/* ssize_t ASensorEventQueue_getEvents(ASensorEventQueue*, ASensorEvent*, size_t); */
static ssize_t (*orig_getevents)(ASensorEventQueue*, ASensorEvent*, size_t);

extern volatile int   gyro_enabled;
extern volatile float g_dx, g_dy, g_dz;    /* rad/s，由自瞄控制器每帧写 */

static ssize_t my_getevents(ASensorEventQueue *q, ASensorEvent *buf, size_t n) {
    ssize_t r = orig_getevents(q, buf, n);
    if (!gyro_enabled || r <= 0) return r;
    for (ssize_t i = 0; i < r; i++) {
        /* 已校准与未校准陀螺仪都要覆盖：后者 data[0..2] 同样是 rad/s，bias 在 data[3..5] */
        if (buf[i].type != ASENSOR_TYPE_GYROSCOPE &&
            buf[i].type != ASENSOR_TYPE_GYROSCOPE_UNCALIBRATED) continue;
        // 叠加自瞄角速度：单位 rad/s，注意坐标系与设备方向
        buf[i].data[0] += g_dx;    // 绕 X
        buf[i].data[1] += g_dy;    // 绕 Y
        buf[i].data[2] += g_dz;    // 绕 Z
    }
    return r;
}
```  <!-- fix: 原文漏了 extern 声明与 ASENSOR_TYPE_GYROSCOPE_UNCALIBRATED 分支（未校准事件同样是 rad/s，漏掉时部分机型注入无效） -->

`ASensorEvent.data[]` 对陀螺仪是 **rad/s**（`float`），`timestamp` 单位是 ns。`ASensorEvent` 是 `union` 头 + `data[16]` 的结构，元素下标 0/1/2 即三轴角速度；`ASENSOR_TYPE_GYROSCOPE = 4`、`ASENSOR_TYPE_GYROSCOPE_UNCALIBRATED = 16`。 <!-- fix: 补常量值，原文只给了名字 -->

与游戏灵敏度换算：

```text
需要的角速度 = 角度差(rad) / 期望耗时(s)
例如 5° 在 120ms 内转完 → 0.0873 / 0.12 ≈ 0.73 rad/s
```

实战做法：写一个闭环控制器，每帧读当前朝向与目标朝向的差，输出角速度，PID 或简单比例：

```c
/* 伪代码：clampf 需自行实现 */
g_dy = clampf((target_yaw - cur_yaw) * kp, -max_rate, max_rate);   // kp ≈ 6~14
```

注意 `target_yaw - cur_yaw` 要先过角度归一化（折到 ±180°），否则从 179° 转向 -179° 会绕一整圈。

### 4.2 坐标系对齐

设备方向（横屏/竖屏）、`SensorManager` 的 `rotation` 都会影响轴映射。校准流程：

```text
1 关闭自瞄，记录静止时陀螺仪三轴基线
2 手动向右转视角，记录哪一轴变化、符号正负
3 建立映射表 {yaw_axis, yaw_sign, pitch_axis, pitch_sign}
4 写入 offsets.json 的 gyro_map 字段
```

### 4.3 与触摸自瞄的取舍

| 场景 | 建议 |
|---|---|
| 反作弊只看触摸轨迹 | 陀螺仪（更干净） |
| 游戏默认关闭陀螺仪 | 触摸或直接写视角 |
| 陀螺仪有独立校准校验 | 双通道：小幅用触摸，大幅用陀螺仪 |

## 5. 弹道与提前量

| 武器类型 | 模型 | 实现 |
|---|---|---|
| 瞬发（hitscan） | 无下坠 | 直接对准 |
| 抛射（projectile） | `t = dist / speed`；`aim = pos + vel*t + 0.5*g*t²` | 读弹速与重力常量；t 与命中点互相依赖，迭代 2–3 次收敛（每次用上次的 aim 重算 dist） | <!-- fix: 原文只给单次近似，长距离会明显偏低 -->
| 带扩散 | 扩散角随移动/连发增大 | 读 `spread` 字段或按武器表补偿 |
| 后坐力 | 每发抬升固定量 | 后坐力表（每武器 20–40 发样本） |

后坐力表采集：

```text
1 站定，对准墙面固定点
2 连发 30 发，每发记录 (n, 视角偏移 dx, dy)
3 拟合：dy(n) = a*n + b*n²；dx(n) = c*sin(n*ω)
4 压枪 = 每发反向补偿该曲线
```

## 6. 人类性检验（上线前必跑）

| 指标 | 人类区间 | 自瞄特征 |
|---|---|---|
| 命中率 | 20%–45%（中远距离） | > 70% |
| 首发射击延迟 | 180–400ms | < 120ms 恒定 |
| 视角角速度分布 | 长尾（有快有慢） | 恒定上限 |
| 转身轨迹 | 带过冲与回修 | 单调收敛 |
| 静止时准星 | 有微抖 | 完全静止 |

> **待实测**：上面五项的"人类区间"是经验值，需用你自己的对局样本校准。验证：录 10 局纯手动 `(t, yaw, pitch)` 序列，算命中率/首射延迟/角速度分布的分位数，再与挂自瞄的样本对比；量程则打印 `ASensor_getMaxValue()`（Java 侧 `getMaximumRange()`）。记录机型/传感器型号/样本量。

自检脚本把一局的 `(t, yaw, pitch)` 序列算上述统计量，落在人类区间才允许上线。

## 检测面

| 痕迹 | 检测 | 收敛 |
|---|---|---|
| 视角与触摸不同源 | 比对 `MotionEvent` 与视角变化 | 走陀螺仪或加合成触摸 |
| 角速度恒定 | 分布检验 | 加噪声、变速 |
| 命中率异常 | 服务端统计 | 主动降命中率 |
| 传感器数据超量程 | 陀螺仪满量程（`Sensor.getMaximumRange()` 查得，常见 ±34.9 rad/s ≈ ±2000 °/s，低配器件只有 ±17.5 或 ±8.7 rad/s；`SENSOR_DELAY_*` 与厂商驱动都会不同） | 限幅，并留意"长时间贴满量程"本身就是异常 <!-- fix: 原文把 ±34.9 rad/s 写成所有设备的固定值，实际是具体器件量程 --> |
| 传感器时序 | 采样率与游戏注册值不符 | 对齐注册采样率 |

## 验收

- 目标在 5° FOV 内，200ms 内完成瞄准，误差 < 0.5°；
- 连续 10 局命中率落在 40%–65%；
- 关闭自瞄后陀螺仪数据与原生完全一致（逐字节比对）；
- 人类性检验五项全部通过。

## 关联

- 数据来源 → [core/07](07-绘制-ESP与内置菜单.md)
- 功能清单 → [features/B-瞄准类](../features/B-瞄准类.md)
- 模板 → `templates/06-frida-suite`（陀螺仪与 W2S 验证脚本）
