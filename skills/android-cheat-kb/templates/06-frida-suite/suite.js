// Frida 探测套件：模块 / 导出 / 内存扫描 / hook 验证
// 用法：frida -U -f com.example.game -l suite.js --no-pause
// 注意：Frida 17 起 Module.findExportByName 改名为 Module.getGlobalExportByName

const MODULE = "libil2cpp.so";
const SYMBOL = "il2cpp_domain_get";

function resolve(mod, name) {
  if (Module.getGlobalExportByName) {
    return mod ? Module.getExportByName(mod, name) : Module.getGlobalExportByName(name);
  }
  return Module.findExportByName(mod, name);
}

// 1) 模块基址
function dumpModules() {
  Process.enumerateModules().forEach(m => {
    if (m.name.indexOf("libil2cpp") >= 0 || m.name.indexOf("libunity") >= 0)
      console.log(`[mod] ${m.name} base=${m.base} size=${m.size}`);
  });
}

// 2) 目标符号
function dumpSymbol() {
  try {
    const p = resolve(MODULE, SYMBOL);
    console.log(`[sym] ${SYMBOL} = ${p}`);
  } catch (e) {
    console.log(`[sym] ${SYMBOL} 缺失: ${e}`);
  }
}

// 3) 内存扫描（示例：找 float 2000.0 的候选）
function scanFloat(value) {
  const pat = [];
  const f = new Float32Array([value]);
  new Uint8Array(f.buffer).forEach(b => pat.push(b.toString(16).padStart(2, "0")));
  const ranges = Process.enumerateRanges("rw-");
  let hits = 0;
  ranges.forEach(r => {
    if (hits > 20) return;
    try {
      Memory.scanSync(r.base, r.size, pat.join(" ")).forEach(m => {
        console.log(`[scan] ${m.address}`);
        hits++;
      });
    } catch (e) {}
  });
  console.log(`[scan] total=${hits}`);
}

// 4) hook 验证（读参数 + 改返回值）
function hookDemo() {
  try {
    const addr = resolve(MODULE, SYMBOL);
    Interceptor.attach(addr, {
      onEnter(args) { console.log(`[hook] ${SYMBOL} called`); },
      onLeave(ret) { console.log(`[hook] ret=${ret}`); }
    });
    console.log("[hook] attached");
  } catch (e) {
    console.log(`[hook] 失败: ${e}`);
  }
}

// 5) 陀螺仪数据源探测
function findSensor() {
  ["libandroid.so", "libunity.so"].forEach(m => {
    try {
      const p = resolve(m, "ASensorEventQueue_getEvents");
      if (p) console.log(`[gyro] ${m} getEvents=${p}`);
    } catch (e) {}
  });
}

setTimeout(() => {
  dumpModules();
  dumpSymbol();
  findSensor();
  // scanFloat(2000.0);
  // hookDemo();
}, 1500);
