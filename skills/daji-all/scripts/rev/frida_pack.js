/*
 * frida_pack.js —— 通用 hook 模板集合（校验 / 加解密 / 网络 / SSL pinning / 反调试）
 *
 * 作者：@assbl777   频道：@aits666
 *
 * 用法：
 *   frida -U -f com.target.app -l frida_pack.js          # spawn 并注入
 *   frida -U -n target.exe -l frida_pack.js              # attach 进程
 *   frida -U -f com.target.app -l frida_pack.js -o log.txt
 *
 * 顶部 CONFIG 打开你要的模块，一次别全开（日志会淹掉关键信息）。
 * 每个模块都能单独拎出来用。
 */

'use strict';

const CONFIG = {
  sslUnpin: true,        // 干掉证书固定（Java + native 一起）
  traceCrypto: true,     // 打印 MessageDigest / Mac / Cipher 的输入输出
  traceNetwork: false,   // 打印 OkHttp 请求/响应体（体积大，需要时开）
  bypassRoot: true,      // root / 模拟器 / frida 检测的常见绕过
  antiAntiDebug: false,  // 反调试绕过（ptrace / 时间差）
  traceVerify: false,    // 模糊定位校验函数：扫常见校验 API
  logBacktrace: true,    // 关键 hook 打印调用栈，便于回溯校验点
  showArgsAsString: true
};

const TAG = '[zaka]';

function log() {
  const args = Array.prototype.slice.call(arguments);
  console.log.apply(console, [TAG].concat(args));
}

function backtrace(ctx) {
  if (!CONFIG.logBacktrace) return;
  try {
    const bt = Thread.backtrace(ctx, Backtracer.ACCURATE)
      .slice(0, 8)
      .map(addr => {
        const sym = DebugSymbol.fromAddress(addr);
        return sym ? (sym.name || addr) : addr;
      });
    log('  stack:', bt.join(' <- '));
  } catch (e) {}
}

function toStr(p) {
  if (!p) return null;
  try { return p.readCString(); } catch (e) {}
  try { return p.toString(); } catch (e) {}
  return String(p);
}

function hexdumpSafe(p, len) {
  try { return hexdump(p, { length: len || 64, ansi: false }); } catch (e) { return String(p); }
}

/* ============================================================
 * 1. SSL Pinning 全解
 * ========================================================== */

function sslUnpinAll() {
  // ---- 1.1 Java: HttpsURLConnection 的默认信任链
  if (Java.available) {
    Java.perform(function () {
      try {
        const X509TrustManager = Java.use('javax.net.ssl.X509TrustManager');
        const SSLContext = Java.use('javax.net.ssl.SSLContext');
        const TrustAll = Java.registerClass({
          name: 'zaka.TrustAllManager',
          implements: [X509TrustManager],
          methods: {
            checkClientTrusted: function () {},
            checkServerTrusted: function () {},
            getAcceptedIssuers: function () { return []; }
          }
        });
        const ctx = SSLContext.getInstance('TLS');
        ctx.init(null, [TrustAll.$new()], null);
        log('[ssl] Java TrustManager 已放行');
      } catch (e) { log('[ssl] TrustManager 替换失败:', e.message); }

      // ---- 1.2 OkHttp CertificatePinner
      try {
        const Pinner = Java.use('okhttp3.CertificatePinner');
        Pinner.check.overload('java.lang.String', 'java.util.List').implementation = function () {
          log('[ssl] OkHttp pinner.check 跳过: ' + arguments[0]);
        };
        try {
          Pinner.check$okhttp.implementation = function () {};
        } catch (e) {}
        log('[ssl] OkHttp CertificatePinner 已放行');
      } catch (e) {}

      // ---- 1.3 各家自定义 pinning（名字变异很多，按类名模糊找）
      const names = [
        'com.android.org.conscrypt.TrustManagerImpl',
        'android.net.http.X509TrustManagerExtensions'
      ];
      names.forEach(function (n) {
        try {
          const C = Java.use(n);
          if (C.checkTrustedChain) C.checkTrustedChain.implementation = function () { return null; };
        } catch (e) {}
      });

      // ---- 1.4 HostnameVerifier
      try {
        const HNV = Java.use('javax.net.ssl.HostnameVerifier');
        const HV = Java.registerClass({
          name: 'zaka.AllHosts',
          implements: [HNV],
          methods: { verify: function () { return true; } }
        });
        Java.use('javax.net.ssl.HttpsURLConnection').setDefaultHostnameVerifier(HV.$new());
      } catch (e) {}
    });
  }

  // ---- 1.5 native: SSL_get_verify_result 恒返回 X509_V_OK
  const fns = ['SSL_get_verify_result'];
  fns.forEach(function (name) {
    const p = Module.findExportByName(null, name);
    if (!p) return;
    Interceptor.replace(p, new NativeCallback(function () {
      return 0;
    }, 'long', ['pointer']));
    log('[ssl] native ' + name + ' 已替换为恒 0');
  });

  // ---- 1.6 native: SSL_CTX_set_verify 的 callback 换掉
  const setVerify = Module.findExportByName(null, 'SSL_CTX_set_verify');
  if (setVerify) {
    const cb = new NativeCallback(function () { return 1; }, 'int',
      ['pointer', 'pointer']);
    Interceptor.replace(setVerify, new NativeCallback(function (ctx, mode, orig) {
      return setVerify(ctx, 0, cb);
    }, 'void', ['pointer', 'int', 'pointer']));
    log('[ssl] SSL_CTX_set_verify callback 已替换');
  }

  // ---- 1.7 自研校验：常见的 memcmp 常量时间比较（仅当日志用，别乱 replace）
  if (CONFIG.traceVerify) {
    ['CRYPTO_memcmp', 'OPENSSL_memcmp'].forEach(function (n) {
      const p = Module.findExportByName(null, n);
      if (!p) return;
      Interceptor.attach(p, {
        onEnter(a) {
          log('[memcmp]', n, hexdumpSafe(a[0], 16), 'vs', hexdumpSafe(a[1], 16), 'len=' + a[2].toInt32());
          backtrace(this.context);
        }
      });
    });
  }
}

/* ============================================================
 * 2. 加解密 trace —— 抓参与哈希/加密的原文（签名逆向核心）
 * ========================================================== */

function bytesToHexJava(arr) {
  try {
    let s = '';
    for (let i = 0; i < arr.length; i++) {
      const b = (arr[i] + 256) % 256;
      s += ('0' + b.toString(16)).slice(-2);
    }
    return s;
  } catch (e) { return '<err>'; }
}

function traceCrypto() {
  if (!Java.available) return;
  Java.perform(function () {
    // MessageDigest：update 拿到参与哈希的原文，digest 拿到结果
    try {
      const MD = Java.use('java.security.MessageDigest');
      MD.update.overload('[B').implementation = function (b) {
        log('[MD.update] ' + bytesToHexJava(b));
        return this.update(b);
      };
      MD.update.overload('[B', 'int', 'int').implementation = function (b, off, len) {
        log('[MD.update] off=' + off + ' len=' + len + ' ' + bytesToHexJava(b));
        return this.update(b, off, len);
      };
      MD.digest.overload().implementation = function () {
        const r = this.digest();
        log('[MD.digest] => ' + bytesToHexJava(r));
        return r;
      };
      MD.digest.overload('[B').implementation = function (b) {
        const r = this.digest(b);
        log('[MD.digest(input)] ' + bytesToHexJava(b) + ' => ' + bytesToHexJava(r));
        return r;
      };
      log('[crypto] MessageDigest 已挂');
    } catch (e) { log('[crypto] MessageDigest 失败:', e.message); }

    // Mac / HMAC：key 和 message 都能看到
    try {
      const Mac = Java.use('javax.crypto.Mac');
      Mac.init.overload('java.security.Key').implementation = function (k) {
        try { log('[Mac.init] key=' + bytesToHexJava(k.getEncoded())); } catch (e) {}
        return this.init(k);
      };
      Mac.update.overload('[B').implementation = function (b) {
        log('[Mac.update] ' + bytesToHexJava(b));
        return this.update(b);
      };
      Mac.doFinal.overload().implementation = function () {
        const r = this.doFinal();
        log('[Mac.doFinal] => ' + bytesToHexJava(r));
        return r;
      };
      log('[crypto] Mac/HMAC 已挂');
    } catch (e) {}

    // Cipher：AES/RSA 的明文密文
    try {
      const Cipher = Java.use('javax.crypto.Cipher');
      Cipher.doFinal.overload('[B').implementation = function (b) {
        log('[Cipher.doFinal] in=' + bytesToHexJava(b));
        const r = this.doFinal(b);
        log('[Cipher.doFinal] out=' + bytesToHexJava(r));
        return r;
      };
      Cipher.init.overload('int', 'java.security.Key').implementation = function (mode, key) {
        try { log('[Cipher.init] mode=' + mode + ' key=' + bytesToHexJava(key.getEncoded())); } catch (e) {}
        return this.init(mode, key);
      };
      log('[crypto] Cipher 已挂');
    } catch (e) {}

    // Base64：很多"加密"其实只是 base64
    try {
      const B64 = Java.use('android.util.Base64');
      B64.encodeToString.overload('[B', 'int').implementation = function (b, f) {
        const r = this.encodeToString(b, f);
        log('[Base64.encode] ' + bytesToHexJava(b) + ' => ' + r);
        return r;
      };
    } catch (e) {}
  });

  // native 侧：EVP / MD5 / SHA256 一把梭
  ['MD5', 'MD5_Update', 'SHA1', 'SHA256', 'EVP_DigestUpdate',
    'EVP_DigestFinal_ex', 'EVP_EncryptUpdate'].forEach(function (name) {
      const p = Module.findExportByName(null, name);
      if (!p) return;
      Interceptor.attach(p, {
        onEnter(a) {
          try {
            const buf = a[1];
            const len = a[2].toInt32();
            if (len > 0 && len < 8192) {
              log('[native ' + name + '] len=' + len + ' ' + hexdumpSafe(buf, Math.min(len, 64)).replace(/\n/g, ' '));
            }
          } catch (e) {}
        },
        onLeave(r) {
          log('[native ' + name + '] => ' + r);
        }
      });
    });
}

/* ============================================================
 * 3. 网络 trace —— 明文请求/响应
 * ========================================================== */

function traceNetwork() {
  if (!Java.available) return;
  Java.perform(function () {
    try {
      const Builder = Java.use('okhttp3.Request$Builder');
      const Request = Java.use('okhttp3.Request');
      const Chain = Java.use('okhttp3.Interceptor$Chain');

      // 直接 hook RealCall.execute / enqueue 的出口
      const RealCall = Java.use('okhttp3.RealCall');
      ['execute', 'enqueue'].forEach(function (m) {
        try {
          RealCall[m].overloads.forEach(function (ov) {
            ov.implementation = function () {
              const req = this.request();
              log('[http] ' + req.method() + ' ' + req.url().toString());
              try {
                const body = req.body();
                if (body) log('[http] body=' + body.toString());
              } catch (e) {}
              const resp = this[m].apply(this, arguments);
              return resp;
            };
          });
        } catch (e) {}
      });
      log('[http] OkHttp 已挂');
    } catch (e) { log('[http] OkHttp 不在，试 HttpURLConnection'); }

    // 兜底：所有 URL.openConnection
    try {
      const URL = Java.use('java.net.URL');
      URL.openConnection.overload().implementation = function () {
        log('[url] ' + this.toString());
        return this.openConnection();
      };
    } catch (e) {}
  });
}

/* ============================================================
 * 4. root / 模拟器 / frida 检测绕过
 * ========================================================== */

function bypassRootDetection() {
  if (!Java.available) return;
  Java.perform(function () {
    // File.exists：拦 su / magisk / xposed 路径
    try {
      const File = Java.use('java.io.File');
      const bad = ['/su', 'superuser', 'magisk', 'xposed', 'frida', 'busybox', '/system/bin/su'];
      File.exists.implementation = function () {
        const p = this.getAbsolutePath().toLowerCase();
        for (let i = 0; i < bad.length; i++) {
          if (p.indexOf(bad[i]) >= 0) { log('[root] File.exists 假 0: ' + p); return false; }
        }
        return this.exists();
      };
    } catch (e) {}

    // Runtime.exec：拦 which su、ps
    try {
      const Runtime = Java.use('java.lang.Runtime');
      Runtime.exec.overload('java.lang.String').implementation = function (cmd) {
        const c = cmd.toLowerCase();
        if (c.indexOf('su') >= 0 || c.indexOf('ps') === 0 || c.indexOf('magisk') >= 0) {
          log('[root] Runtime.exec 拦下: ' + cmd);
          throw Java.use('java.io.IOException').$new('not found');
        }
        return this.exec(cmd);
      };
    } catch (e) {}

    // Build 属性：模拟器特征
    try {
      const Build = Java.use('android.os.Build');
      const fake = { FINGERPRINT: 'google/walleye/walleye:8.1.0', MODEL: 'Pixel 2', MANUFACTURER: 'Google', BRAND: 'google', DEVICE: 'walleye', PRODUCT: 'walleye', HARDWARE: 'walleye' };
      Object.keys(fake).forEach(function (k) {
        try {
          const field = Build[k];
          if (field && field.value !== undefined) field.value = fake[k];
        } catch (e) {}
      });
    } catch (e) {}

    // PackageManager：拦 root 管理 App 的查询
    try {
      const PM = Java.use('android.app.ApplicationPackageManager');
      PM.getPackageInfo.overload('java.lang.String', 'int').implementation = function (name, flags) {
        const n = name.toLowerCase();
        if (n.indexOf('supersu') >= 0 || n.indexOf('magisk') >= 0 || n.indexOf('xposed') >= 0) {
          log('[root] 包查询拦截: ' + name);
          throw Java.use('android.content.pm.PackageManager$NameNotFoundException').$new(name);
        }
        return this.getPackageInfo(name, flags);
      };
    } catch (e) {}

    // 常见 isRooted / checkRoot 方法名，模糊扫描所有已加载类
    try {
      Java.enumerateLoadedClasses({
        onMatch: function (cn) {
          if (cn.indexOf('zaka') >= 0) return;
          let C;
          try { C = Java.use(cn); } catch (e) { return; }
          ['isRooted', 'isDeviceRooted', 'checkRoot', 'isRoot', 'detectRoot'].forEach(function (m) {
            try {
              if (C[m]) {
                C[m].overloads.forEach(function (ov) {
                  ov.implementation = function () {
                    log('[root] ' + cn + '.' + m + '() => false');
                    return false;
                  };
                });
              }
            } catch (e) {}
          });
        },
        onComplete: function () { log('[root] 类扫描完成'); }
      });
    } catch (e) {}

    // Debug.isDebuggerConnected / isDebuggerWait
    try {
      const Debug = Java.use('android.os.Debug');
      Debug.isDebuggerConnected.implementation = function () { return false; };
      Debug.waitingForDebugger.implementation = function () { return false; };
    } catch (e) {}

    // frida 端口 / 进程名检测
    try {
      const System = Java.use('java.lang.System');
      System.getProperty.overload('java.lang.String').implementation = function (k) {
        if (k === 'java.vm.version' || k === 'http.agent') {
          return '0';
        }
        return this.getProperty(k);
      };
    } catch (e) {}
  });
}

/* ============================================================
 * 5. 反反调试：ptrace 自锁、时间差、/proc/self/status 检查
 * ========================================================== */

function antiAntiDebug() {
  // 5.1 ptrace(PTRACE_TRACEME) 自己锁自己 → 直接返回 0
  const ptrace = Module.findExportByName(null, 'ptrace');
  if (ptrace) {
    Interceptor.replace(ptrace, new NativeCallback(function () {
      return 0;
    }, 'int', ['int', 'int', 'pointer', 'pointer']));
    log('[anti] ptrace 已放行');
  }

  // 5.2 时间差检测：GetTickCount / clock_gettime 返回单调小步进
  const clockGettime = Module.findExportByName(null, 'clock_gettime');
  if (clockGettime) {
    Interceptor.attach(clockGettime, {
      onLeave(ret) {
        // 不强行改，避免破坏正常逻辑；只在日志里标出被调用频繁的点
      }
    });
  }

  // 5.3 读 /proc/self/status 找 TracerPid
  const fopen = Module.findExportByName(null, 'fopen');
  if (fopen) {
    Interceptor.attach(fopen, {
      onEnter(a) {
        const p = toStr(a[0]) || '';
        if (p.indexOf('/proc/self/status') >= 0 || p.indexOf('/proc/self/task') >= 0) {
          log('[anti] 检测点读取 ' + p);
          backtrace(this.context);
        }
      }
    });
  }

  // 5.4 常见反调试符号，直接返回"没问题"
  ['IsDebuggerPresent', 'CheckRemoteDebuggerPresent'].forEach(function (n) {
    const p = Module.findExportByName(null, n);
    if (!p) return;
    Interceptor.replace(p, new NativeCallback(function (a, b) {
      if (b) {
        try { b.writeU32(0); } catch (e) {}
      }
      return 0;
    }, 'int', ['pointer', 'pointer']));
    log('[anti] ' + n + ' 已放行');
  });
}

/* ============================================================
 * 6. 定位校验函数：字符串/API 断点 + 返回值观察
 * ========================================================== */

function traceVerify() {
  // 6.1 关键 API：凡是"比较、解密、弹窗"的都记一笔
  ['strcmp', 'strncmp', 'memcmp', 'strcasecmp'].forEach(function (n) {
    const p = Module.findExportByName(null, n);
    if (!p) return;
    Interceptor.attach(p, {
      onEnter(a) {
        const s1 = toStr(a[0]);
        const s2 = toStr(a[1]);
        if (s1 && s2 && s1.length > 2) {
          log('[cmp] ' + n + '("' + s1 + '", "' + s2 + '")');
          backtrace(this.context);
        }
      },
      onLeave(r) { log('[cmp] ' + n + ' => ' + r); }
    });
  });

  // 6.2 Java 层 boolean 返回的校验函数：批量扫可疑类名
  if (Java.available) {
    Java.perform(function () {
      const kw = ['licen', 'activ', 'verif', 'valid', 'check', 'auth', 'serial', 'regist', 'pay', 'vip'];
      Java.enumerateLoadedClasses({
        onMatch: function (cn) {
          const low = cn.toLowerCase();
          if (!kw.some(k => low.indexOf(k) >= 0)) return;
          let C;
          try { C = Java.use(cn); } catch (e) { return; }
          try {
            const ms = C.class.getDeclaredMethods();
            ms.forEach(function (m) {
              const name = m.getName();
              if (m.getReturnType().getName() !== 'boolean') return;
              try {
                C[name].overloads.forEach(function (ov) {
                  ov.implementation = function () {
                    const r = ov.apply(this, arguments);
                    log('[verify] ' + cn + '.' + name + '() => ' + r);
                    backtrace(null);
                    return r;
                  };
                });
              } catch (e) {}
            });
          } catch (e) {}
        },
        onComplete: function () { log('[verify] 可疑类扫描完成（返回 false 的那些就是目标）'); }
      });
    });
  }
}

/* ============================================================
 * 7. 通用工具：导出 / 内存搜索
 * ========================================================== */

function listModules() {
  Process.enumerateModules().forEach(function (m) {
    log(m.name + '  base=' + m.base + '  size=' + m.size + '  ' + m.path);
  });
}

function listExports(modName, filter) {
  const m = Process.findModuleByName(modName) || Process.getModuleByName(modName);
  m.enumerateExports().filter(e => !filter || e.name.indexOf(filter) >= 0)
    .forEach(e => log(e.type + ' ' + e.name + ' @ ' + e.address));
}

// 全局可用：rpc.exports.scan(pattern)
rpc.exports = {
  scan: function (pattern) {
    const ranges = Process.enumerateRanges('r--');
    const out = [];
    ranges.forEach(function (r) {
      try {
        Memory.scanSync(r.base, r.size, pattern).forEach(function (hit) {
          out.push(hit.address.toString());
        });
      } catch (e) {}
    });
    return out;
  },
  modules: function () {
    return Process.enumerateModules().map(m => ({ name: m.name, base: m.base.toString(), size: m.size }));
  }
};

/* ============================================================
 * 启动
 * ========================================================== */

function main() {
  log('frida_pack 启动  |  @assbl777 / @aits666');
  log('配置: ' + JSON.stringify(CONFIG));

  if (CONFIG.sslUnpin) sslUnpinAll();
  if (CONFIG.traceCrypto) traceCrypto();
  if (CONFIG.traceNetwork) traceNetwork();
  if (CONFIG.bypassRoot) bypassRootDetection();
  if (CONFIG.antiAntiDebug) antiAntiDebug();
  if (CONFIG.traceVerify) traceVerify();

  log('全部模块已就位');
}

// Java 环境要等加载完；native 直接上
if (Java.available) {
  Java.perform(main);
} else {
  main();
}
