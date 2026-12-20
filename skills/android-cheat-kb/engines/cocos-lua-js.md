# Cocos2d-x / Lua / JS 逆向

> **适用版本**：Cocos2d-x 3.x–4.x；cocos2d-js；Lua 5.1–5.4；ARM64　**时效**：现行　**核对日期**：2026-12-05
> **前置条件**：拿到 `libcocos2dlua.so` / `libcocos2djs.so` 与脚本资源

## 原理

Cocos 类游戏的**逻辑在脚本里**（Lua 或 JS），native 只是渲染与胶水层。这带来两个好处：脚本可读（哪怕被编译成字节码），函数可替换（换掉一个 Lua 函数比 inline hook 干净得多）。

棋牌、自走棋、部分卡牌与休闲游戏大量使用 Cocos（万象棋一类棋牌尤其典型）。

## 1. 判定与取文件

```bash
adb shell pm path <pkg>
unzip -l base.apk | grep -E 'libcocos|lua|jsb|assets/src|assets/res'
```

| 特征 | 判定 |
|---|---|
| `libcocos2dlua.so` | Lua 版 |
| `libcocos2djs.so` | JS 版（ScriptingCore） |
| `assets/src/*.lua` 或 `*.luac` | 脚本明文/字节码 |
| `assets/src/project.jsc` / `*.jsc` | JS 字节码（SpiderMonkey） |
| `assets/*.zip` / `*.bin` | 加密资源包 |

## 2. Lua 版本与字节码

| 项 | 说明 |
|---|---|
| 字节码 magic | `\x1bLua`（5.1–5.3 为 `0x1B4C7561`），5.4 有变化 |
| 头长度 | 随版本与 `sizeof(size_t)` 变化（32/64 位不同） |
| 反编译 | `luac -l`（同版本）、unluac、luadec |
| 加密 | 常见 `xxtea`（Cocos 官方加密），密钥常在 `AppDelegate` 或 `main.lua` 里 |

xxtea 解密（Cocos 默认格式）：

```python
# 前 6 字节为签名，随后 2 字节为 xxtea 数据长度
sig, data = raw[:6], raw[6:]
n = int.from_bytes(raw[6:8], 'little') if False else None   # 实际长度字段位置按版本核对
# 用 xxtea_decrypt(data, key) 解，key 为 16 字节
```

> **待实测**：Cocos 各版本资源头字段位置有差异，用 `xxd` 看前 16 字节确认后再解。

## 3. 运行时拿 lua_State

```c
// 常见入口：luaL_newstate 返回后由引擎保存；或 hook lua_pcall/luaD_precall 抓 L
static lua_State *(*orig_newstate)(void);
lua_State *my_newstate(void) { lua_State *L = orig_newstate(); g_L = L; return L; }
```

拿到 `L` 后即可：

```c
lua_getglobal(L, "GameLogic");            // 压栈
lua_getfield(L, -1, "getPlayerPos");
lua_pcall(L, 0, 1, 0);                    // 调用
// 读栈顶：lua_tonumber / lua_tostring
lua_settop(L, 0);                         // 清栈，务必做
```

| 坑 | 说明 |
|---|---|
| 线程 | Lua 非线程安全，**必须**在游戏主线程或加锁调用 |
| 栈平衡 | 每次调用后 `lua_settop` 复原，否则栈溢出崩溃 |
| GC | 持有 `lua_State` 期间对象可能被 GC，读值要立即拷贝 |
| 版本 API | 5.1 与 5.4 的 `lua_getfield`/`lua_rawget` 行为有差异，按版本编译 |

## 4. 替换脚本函数（最干净的 hook）

```c
static int my_get_damage(lua_State *L) {
    // 原逻辑：读参数、算伤害
    lua_Number base = luaL_checknumber(L, 1);
    lua_pushnumber(L, base * 2.0);       // 改判定
    return 1;
}

void hook_lua_func(lua_State *L, const char *table, const char *fn, lua_CFunction rep) {
    lua_getglobal(L, table);
    lua_pushcfunction(L, rep);
    lua_setfield(L, -2, fn);             // table[fn] = rep
    lua_settop(L, 0);
}
```

优势：**零代码段修改**，完整性校验全绿；劣势：只对脚本层生效，且函数被缓存引用时（`local f = obj.fn`）替换会失效——此时改在 `luaD_precall` 层拦截。

## 5. JS 版（ScriptingCore）

| 目标 | 做法 |
|---|---|
| 执行自定义 JS | `ScriptingCore::getInstance()->evalString("...")` |
| 替换函数 | 拿到 `JSContext*` 后 `JS_GetProperty` / `JS_SetProperty` |
| 读全局 | `jsb` 命名空间下的绑定对象 |

```c
ScriptingCore *sc = ScriptingCore::getInstance();
sc->evalString("cc.log('hi'); globalThis.cheat = { on: true };");
```

## 6. 数据定位（Cocos 特有）

| 数据 | 位置 |
|---|---|
| 节点坐标 | `cocos2d::Node::_position`（`Vec2`） |
| 节点树 | `Node::_children`（`Vector<Node*>`） |
| 精灵纹理 | `Sprite::_texture` |
| 场景 | `Director::getInstance()->getRunningScene()` |
| 2D 逻辑数据 | 多在 Lua/JS 表里，优先脚本层读 |

坐标是 **2D 屏幕/世界坐标**，换算见 [engines/2d-sprite-render](2d-sprite-render.md)。

## 7. 常见加固与对策

| 加固 | 现象 | 对策 |
|---|---|---|
| 脚本加密（xxtea） | 资源不可读 | 找 key（`AppDelegate`/`main.lua`/so 字符串） |
| 脚本编译为字节码 | `.luac`/`.jsc` | 同版本反编译 |
| 脚本放 AssetBundle | `assets/` 里只有 bundle | 先解 bundle |
| 完整性校验脚本 | 改脚本后闪退 | 运行时替换（§4）而非改文件 |

## 检测面

| 痕迹 | 说明 |
|---|---|
| `lua_setfield` 被 hook | 反作弊可监控脚本表被改 |
| 脚本栈异常 | 替换函数后参数不匹配会崩 |
| 资源校验 | 改文件的方案会被哈希校验抓 |

## 验收

- 能解出 ≥ 1 个游戏逻辑 Lua 文件并读懂关键函数；
- `lua_getglobal` + `lua_pcall` 能调用游戏函数并拿到正确返回值；
- 替换函数后功能生效且 30 分钟无崩溃；
- 替换方案下完整性校验全绿。

## 关联

- 2D 坐标 → [engines/2d-sprite-render](2d-sprite-render.md)
- 棋牌品类 → [genres/02](../genres/02-自走棋与卡牌.md)
- Hook 通用 → [core/03](../core/03-Hook与注入全链路.md)
