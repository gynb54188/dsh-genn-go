/**
 * runtime.js — 运行形态探测。
 *
 * 只判「这是不是 dsh-go 的嵌入式运行时」，用于诊断与原生界面的默认开关，
 * 不作为功能开关。判据全部是只读的环境/路径特征，任何一条成立即可：
 *   · DSH_GO=1 / DSH_SURFACE=dshgo（安装脚本会写）
 *   · 可执行文件在 /data/data/ 下（Android App 私有目录）
 *   · HOME 在 Termux 的 files 目录下
 *   · 存在 /system/build.prop 且没有 /proc/sys/kernel/osrelease 里的 WSL 标记
 *
 * 反例也要排除：WSL 里有 /system 目录的镜像、Termux 里跑 Linux 容器。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

function exists(p) {
  try {
    fs.statSync(p)
    return true
  } catch {
    return false
  }
}

export function isAndroidHost() {
  const env = process.env
  if (String(env.DSH_GO || '').trim() === '1') return true
  if (String(env.DSH_SURFACE || '').trim().toLowerCase() === 'dshgo') return true
  const exec = String(process.execPath || '')
  if (exec.startsWith('/data/data/')) return true
  const home = String(env.HOME || os.homedir() || '')
  if (home.startsWith('/data/data/com.termux/')) return true
  // WSL 里也有 /system 的镜像，先排除
  try {
    const release = fs.readFileSync('/proc/sys/kernel/osrelease', 'utf8')
    if (/microsoft|wsl/i.test(release)) return false
  } catch {
    /* 读不到就不是 WSL */
  }
  if (exists('/system/build.prop') && exists('/data/data')) return true
  return false
}

/** 只返回布尔，不暴露判据细节（面板只显示一行「运行形态」）。 */
export function isEmbeddedRuntimeHint() {
  return isAndroidHost()
}

export function surfaceLabel() {
  return isAndroidHost() ? 'dsh-go(android)' : 'node(' + process.platform + ')'
}

/** PRoot 里没有 flock：告诉调用方别指望文件锁。 */
export function hasFileLock() {
  return false
}

/** 供 install.sh 判分支：输出一行机器可读的运行形态。 */
export function runtimeLine() {
  return JSON.stringify({
    android: isAndroidHost(),
    platform: process.platform,
    node: process.version,
    home: process.env.HOME || os.homedir(),
    exec: process.execPath,
    lock: hasFileLock(),
  })
}

if (process.argv[1] && /runtime\.js$/.test(process.argv[1])) {
  process.stdout.write(runtimeLine() + '\n')
}
