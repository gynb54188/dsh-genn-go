-- GameGuardian Lua 原型脚本：定位 + 锁定 + 指针链示例
-- 用法：GG 内运行，按提示输入
-- 说明：仅用于"值在哪"的快速验证，产品化请自研扫描器

local function log(msg)
  gg.toast(msg)
  gg.sleep(200)
end

-- 1) 精确扫描 + 首个结果冻结
local function demo_freeze()
  gg.setRanges(gg.REGION_C_ALLOC | gg.REGION_ANONYMOUS | gg.REGION_OTHER)
  gg.clearResults()
  gg.searchNumber("2000", gg.TYPE_DWORD)
  local n = gg.getResultsCount()
  if n == 0 then log("未命中") return end
  log("候选 " .. n)
  local r = gg.getResults(1)
  r[1].freeze = true
  r[1].value = "999999"
  gg.setValues(r)
  gg.addListItems(r)
end

-- 2) 未知值模糊搜索（变大/变小/未变）
local function demo_fuzzy()
  gg.clearResults()
  gg.setRanges(gg.REGION_C_ALLOC | gg.REGION_ANONYMOUS)
  gg.searchNumber("0~999999", gg.TYPE_FLOAT)   -- 首轮取全量
  log("首轮 " .. gg.getResultsCount())
  -- 之后在游戏内改变数值，再执行下面任一分支
end

local function fuzzy_step(mode)
  local r = gg.getResults(gg.getResultsCount())
  for i = 1, #r do
    local cur = gg.getValues({ { address = r[i].address, flags = r[i].flags } })[1].value
    local prev = r[i].value
    local keep = (mode == "inc" and cur > prev) or (mode == "dec" and cur < prev) or (mode == "same" and cur == prev)
    if not keep then r[i] = nil end
  end
  gg.clearResults()
  gg.addListItems(r)
  log("剩余 " .. #r)
end

-- 3) 指针链：给定目标地址，反查静态基址
local function demo_pointer(target_addr)
  local p = gg.getValues({ { address = target_addr, flags = gg.TYPE_QWORD } })
  log(string.format("目标 %s 指向 %s", target_addr, tostring(p[1].value)))
  -- 实际指针扫描用 gg.searchPointer / gg.getResults 迭代，此处给入口
  gg.searchPointer(0)
end

-- 4) 变速
local function demo_speed(scale)
  gg.setSpeed(scale)      -- 1.0 正常，>1 加速
  log("速度 " .. scale)
end

-- 菜单
local menu = {
  "精确扫描并冻结血量",
  "未知值首轮扫描",
  "差分：变大",
  "差分：变小",
  "差分：未变",
  "变速 1.5x",
  "恢复速度",
}
local choice = gg.choice(menu, nil, "KB 原型")
if choice == 1 then demo_freeze()
elseif choice == 2 then demo_fuzzy()
elseif choice == 3 then fuzzy_step("inc")
elseif choice == 4 then fuzzy_step("dec")
elseif choice == 5 then fuzzy_step("same")
elseif choice == 6 then demo_speed(1.5)
elseif choice == 7 then demo_speed(1.0) end
