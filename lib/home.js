/**
 * home.js — 路径与原子里落盘。
 *
 * 桌面版走 asar / 换包 / PowerShell，这里只认「一个可写的 DSH_HOME」，
 * 所以在 Android（PRoot / Termux / App 私有目录）与 Linux/macOS 上走同一套代码。
 */
import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** DSH_HOME：环境变量优先，否则 ~/.dsh（与引擎自身一致）。 */
export function dshHome() {
  const env = String(process.env.DSH_HOME || '').trim()
  if (env) return path.resolve(env)
  return path.join(os.homedir(), '.dsh')
}

export function gennDir(home = dshHome()) {
  return path.join(home, 'dsh-genn')
}

export function promptsDir(home = dshHome()) {
  return path.join(gennDir(home), 'prompts')
}

export function backupsDir(home = dshHome()) {
  return path.join(gennDir(home), 'backups')
}

export function statePath(home = dshHome()) {
  return path.join(gennDir(home), 'state.json')
}

export function settingsPath(home = dshHome()) {
  return path.join(gennDir(home), 'settings.json')
}

/** 注入正文主文件：与桌面版 dsh-infinite-gen-n 共用 ~/.dsh/prompt-inject.md 吗？不。 */
export function injectPath(home = dshHome()) {
  return path.join(gennDir(home), 'inject.md')
}

/** 与 dsh-purge 共享同一个文件的入口（可选：检测到就用它，保持两边正文一致）。 */
export function purgeInjectPath(home = dshHome()) {
  return path.join(home, 'prompt-inject.md')
}

export function ensureDir(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true })
    return true
  } catch {
    return false
  }
}

export function isFile(p) {
  try {
    return fs.statSync(p).isFile()
  } catch {
    return false
  }
}

export function isDir(p) {
  try {
    return fs.statSync(p).isDirectory()
  } catch {
    return false
  }
}

export function readText(p) {
  try {
    return fs.readFileSync(p, 'utf8')
  } catch {
    return ''
  }
}

/** 原子写：先写同目录临时文件再 rename，避免半写坏的正文被组装读到。 */
export function writeAtomic(p, text) {
  ensureDir(path.dirname(p))
  const tmp = `${p}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(tmp, text, 'utf8')
  fs.renameSync(tmp, p)
  return p
}

export function readJson(p, fallback = null) {
  try {
    const value = JSON.parse(fs.readFileSync(p, 'utf8'))
    return value && typeof value === 'object' ? value : fallback
  } catch {
    return fallback
  }
}

export function writeJson(p, value) {
  writeAtomic(p, `${JSON.stringify(value, null, 2)}\n`)
  return p
}

export const DIAG_MAX_BYTES = 64 * 1024

/**
 * 往 dsh-genn/native-diag.log 追加一条诊断。
 * 一行一条、超过上限就按**行**砍掉前一半（不能按字节砍：会把某行 JSON 切成两半，
 * 整份日志不再是「一行一条」）。
 */
export function appendDiag(home, record, name = 'native-diag.log') {
  if (!home) return false
  try {
    const dir = gennDir(home)
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(dir, name)
    try {
      const size = fs.statSync(file).size
      if (size > DIAG_MAX_BYTES) {
        const old = fs.readFileSync(file, 'utf8')
        const lines = old.split('\n').filter(Boolean)
        const keep = []
        let bytes = 0
        for (let i = lines.length - 1; i >= 0; i -= 1) {
          bytes += Buffer.byteLength(lines[i], 'utf8') + 1
          if (bytes > DIAG_MAX_BYTES / 2) break
          keep.unshift(lines[i])
        }
        fs.writeFileSync(file, keep.length ? keep.join('\n') + '\n' : '')
      }
    } catch {
      /* 文件还不存在或读不到，正常往下写 */
    }
    const body =
      typeof record === 'string'
        ? { message: record }
        : record && typeof record === 'object'
          ? record
          : { message: String(record) }
    fs.appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), ...body }) + '\n')
    return true
  } catch {
    return false
  }
}

/** 备份一份文本文件到 dsh-genn/backups/，返回备份路径（失败返回空串）。 */
export function backupFile(home, file) {
  const text = readText(file)
  if (!text) return ''
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const target = path.join(backupsDir(home), `${path.basename(file)}.${stamp}.bak`)
  try {
    writeAtomic(target, text)
    return target
  } catch {
    return ''
  }
}

export function fileBytes(p) {
  try {
    return fs.statSync(p).size
  } catch {
    return 0
  }
}

/** 插件仓库根（lib/ 的上一级）。用 fileURLToPath 而不是手撕 pathname：Windows 盘符会被撕坏。 */
export function pluginRoot() {
  return path.dirname(path.dirname(fileURLToPath(import.meta.url)))
}
