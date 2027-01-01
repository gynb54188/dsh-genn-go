/*
 * frida_unpack.js — 卡密加载器脱壳 / 行为监听
 *
 * 用法:
 *   frida -U -f <包名或程序路径> -l frida_unpack.js --no-pause
 *   frida -U -n <进程名> -l frida_unpack.js
 *
 * 做的事:
 *   1. 记录所有 dlopen / android_dlopen_ext（目标路径）
 *   2. 记录 dlsym（载荷入口符号）
 *   3. mprotect(PROT_EXEC) 时检测 ELF 头并 dump
 *   4. fork 后跟随子进程
 *   5. 输出 dump 目录
 */

const CONFIG = {
    outDir: "/data/local/tmp/dump",
    watchExport: ["android_dlopen_ext", "dlopen", "dlsym", "mprotect", "fork", "mmap"],
    logStrings: ["token", "card", "kami", "licen", "expire", "use_time", "verify", "auth"],
};

function ts() {
    const d = new Date();
    return d.toISOString().substr(11, 12);
}

function log(...a) {
    console.log("[" + ts() + "] " + a.join(" "));
}

function ensureDir(dir) {
    const mkdir = new NativeFunction(Module.findExportByName(null, "mkdir"),
        "int", ["pointer", "int"]);
    mkdir(Memory.allocUtf8String(dir), 0o777);
}

function looksElf(p) {
    try {
        const b = new Uint8Array(Memory.readByteArray(p, 4));
        return b[0] === 0x7f && b[1] === 0x45 && b[2] === 0x4c && b[3] === 0x46;
    } catch (e) { return false; }
}

function dumpRegion(base, size, name) {
    ensureDir(CONFIG.outDir);
    const safe = (name || "anon").replace(/[^A-Za-z0-9._-]/g, "_");
    const path = CONFIG.outDir + "/" + safe + "_" + base.toString(16) + ".bin";
    try {
        const data = Memory.readByteArray(base, size);
        const f = new File(path, "wb");
        f.write(data);
        f.flush();
        f.close();
        log("DUMP " + path + " (" + size + " bytes)");
    } catch (e) {
        log("dump 失败 " + base + ": " + e);
    }
}

// ---------- 1. dlopen 家族 ----------
["android_dlopen_ext", "dlopen"].forEach(function (nm) {
    const p = Module.findExportByName(null, nm);
    if (!p) return;
    Interceptor.attach(p, {
        onEnter: function (args) {
            try {
                const s = args[0].readCString();
                log(nm + "(" + s + ")");
                this.path = s;
            } catch (e) { this.path = null; }
        },
        onLeave: function (ret) {
            log("  -> handle " + ret);
        }
    });
});

// ---------- 2. dlsym ----------
(function () {
    const p = Module.findExportByName(null, "dlsym");
    if (!p) return;
    Interceptor.attach(p, {
        onEnter: function (args) {
            try {
                this.name = args[1].readCString();
                log("dlsym(" + this.name + ")");
            } catch (e) { this.name = null; }
        },
        onLeave: function (ret) {
            if (this.name && ret && !ret.isNull()) {
                log("  " + this.name + " = " + ret);
                // 载荷入口就在这，记下地址方便后续 hook
                if (/entry|init|main|start|run/i.test(this.name)) {
                    log("  [入口候选] " + ret);
                }
            }
        }
    });
})();

// ---------- 3. mprotect(PROT_EXEC) ----------
(function () {
    const p = Module.findExportByName(null, "mprotect");
    if (!p) return;
    Interceptor.attach(p, {
        onEnter: function (args) {
            const base = args[0];
            const size = args[1].toInt32();
            const prot = args[2].toInt32();
            if ((prot & 0x4) && size > 0x1000) {
                if (looksElf(base)) {
                    log("mprotect PROT_EXEC + ELF 头! base=" + base + " size=" + size);
                    dumpRegion(base, size, "mprotect");
                }
            }
        }
    });
})();

// ---------- 4. mmap + 事后检查 ----------
(function () {
    const p = Module.findExportByName(null, "mmap");
    if (!p) return;
    Interceptor.attach(p, {
        onLeave: function (ret) {
            if (!ret || ret.isNull() || ret.equals(ptr(-1))) return;
            if (looksElf(ret)) {
                log("mmap 返回 ELF 头 @ " + ret);
                dumpRegion(ret, 0x20000, "mmap");
            }
        }
    });
})();

// ---------- 5. fork 跟随 ----------
(function () {
    const p = Module.findExportByName(null, "fork");
    if (!p) return;
    Interceptor.attach(p, {
        onLeave: function (ret) {
            if (ret.toInt32() === 0) log("[fork] 子进程内，继续监听");
        }
    });
})();

// ---------- 6. 启动后扫一遍 maps ----------
setTimeout(function () {
    log("---- maps 扫描 ----");
    try {
        const maps = File.readAllText("/proc/self/maps");
        maps.split("\n").forEach(function (line) {
            if (!line) return;
            if (/\.so/.test(line) || /rwx/.test(line)) {
                log(line);
            }
        });
    } catch (e) { log("读 maps 失败: " + e); }
}, 1500);

// ---------- 7. 监听字符串比较（找卡密比对） ----------
["strcmp", "strncmp", "memcmp"].forEach(function (nm) {
    const p = Module.findExportByName(null, nm);
    if (!p) return;
    Interceptor.attach(p, {
        onEnter: function (args) {
            try {
                const a = args[0].readCString(64);
                const b = args[1].readCString(64);
                if (!a || !b) return;
                const interesting = CONFIG.logStrings.some(s =>
                    (a + b).toLowerCase().indexOf(s) >= 0);
                if (interesting) {
                    log(nm + '("' + a + '", "' + b + '")');
                }
            } catch (e) { }
        }
    });
});

log("frida_unpack 已加载，dump 目录 " + CONFIG.outDir);
