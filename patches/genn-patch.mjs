#!/usr/bin/env node
/**
 * genn-patch.mjs — 补丁层 CLI 壳。
 *
 * 用法：
 *   node patches/genn-patch.mjs probe [--json] [--root DIR]
 *   node patches/genn-patch.mjs apply [--dry] [--force] [--root DIR]
 *   node patches/genn-patch.mjs restore [--backup DIR] [--root DIR]
 *   node patches/genn-patch.mjs backups
 *   node patches/genn-patch.mjs status
 *
 * 每次跑完往 stderr 打一行机器可读结果，前缀 __RESULT__，后面是 JSON。
 * install.sh / 面板 / 工具只读这一行判断分支，不比对中文提示
 * （dsh-purge-go 踩过：靠 grep 文案判分支，改一句提示就静默走错）。
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import * as core from './lib/core.mjs'

const argv = process.argv.slice(2)
const cmd = argv[0] || 'probe'
const flag = (n) => {
  const i = argv.indexOf('--' + n)
  return i >= 0 ? argv[i + 1] : undefined
}
const has = (n) => argv.includes('--' + n)

const home = String(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'))
// 本文件就在 patches/ 下：补丁表是它的同级文件，不要经 packageRoot() 再拼一层。
const patchFile = path.join(path.dirname(fileURLToPath(import.meta.url)), 'patches.json')

function emit(obj) {
  process.stderr.write('__RESULT__ ' + JSON.stringify(obj) + '\n')
  process.exitCode = obj.ok ? 0 : 1
}

function loadAll() {
  return core.loadPatches(patchFile)
}

function rootOrFail() {
  try {
    return core.detectRoot(flag('root'))
  } catch (error) {
    emit({ ok: false, command: cmd, kind: 'no_root', errors: [{ why: String(error.message || error) }] })
    return null
  }
}

function human(rows) {
  const t = core.tally(rows)
  const line = (r) => '  #' + String(r.id).padStart(2) + '  ' + r.status.padEnd(9) + ' ' + r.name + (r.hits || r.total ? '  (' + r.hits + '/' + r.total + ')' : '')
  for (const r of rows) console.log(line(r))
  console.log('\n合计：applied ' + t.applied + ' / hit ' + t.hit + ' / partial ' + t.partial + ' / miss ' + t.miss + ' / no_pkg ' + t.no_pkg + ' / no_file ' + t.no_file)
}

try {
  if (cmd === 'probe' || cmd === 'status') {
    const root = rootOrFail()
    if (!root) throw new Error('no-root')
    const patches = loadAll()
    const { rows, tally, applicable } = core.probe(patches, root)
    const version = core.engineVersion(root)
    if (has('json')) {
      console.log(JSON.stringify({ ok: true, command: cmd, root, engineVersion: version, supported: core.engineSupported(version), tally, applicable, rows }, null, 1))
    } else {
      console.log('引擎包：' + root)
      console.log('引擎版本：' + (version || '(读不到)') + (core.engineSupported(version) ? '  ✅ 已适配' : '  ⚠️ 不在适配表'))
      console.log('补丁表指纹：' + core.tableHash(patches).slice(0, 16))
      console.log('生效：' + applicable.done + '/' + applicable.total + '（分母不含 no_pkg 与反向补丁）')
      console.log('')
      human(rows)
    }
    emit({ ok: true, command: cmd, kind: 'ok', root, engineVersion: version, supported: core.engineSupported(version), tally, applicable, tableHash: core.tableHash(patches) })
  } else if (cmd === 'apply') {
    const root = rootOrFail()
    if (!root) throw new Error('no-root')
    const patches = loadAll()
    const version = core.engineVersion(root)
    if (has('dry')) {
      const pkgs = core.listPkgs(root)
      const plan = []
      for (const p of patches) {
        const targets = core.targetFiles(p, pkgs, root).filter((t) => !t.missing && core.isFile(t.file))
        if (!targets.length) continue
        const st = targets.map((t) => ({ ...t, ...core.statusInText(p, fs.readFileSync(t.file, 'utf8')) }))
        if (st.every((r) => r.status === 'applied')) continue
        plan.push({ id: p.id, name: p.name, files: st.map((r) => r.file) })
      }
      console.log('预演：会改 ' + plan.length + ' 条补丁、' + new Set(plan.flatMap((x) => x.files)).size + ' 个文件')
      for (const x of plan) {
        console.log('  #' + x.id + ' ' + x.name)
        for (const f of x.files) console.log('      ' + f)
      }
      emit({ ok: true, command: 'apply', kind: 'dry', engineVersion: version, patches: plan.length, files: new Set(plan.flatMap((x) => x.files)).size })
    } else {
      const r = core.apply(patches, root, home, { force: has('force') })
      console.log('apply：' + r.kind + '，改动 ' + r.applied.length + ' 条，跳过 ' + r.skipped.length + ' 条')
      if (r.backup) console.log('备份：' + r.backup)
      for (const e of r.errors) console.log('  ! ' + e.why)
      emit({ ok: r.ok, command: 'apply', kind: r.kind, applied: r.applied.length, skipped: r.skipped.length, errors: r.errors.length, backup: r.backup || '', engineVersion: r.engineVersion })
    }
  } else if (cmd === 'restore') {
    const root = rootOrFail()
    if (!root) throw new Error('no-root')
    let dir = flag('backup')
    if (!dir) {
      const list = core.listBackups(home)
      if (!list.length) {
        emit({ ok: false, command: 'restore', kind: 'no_backup', errors: [{ why: '没有可用备份：' + core.backupRoot(home) }] })
      } else {
        dir = path.join(core.backupRoot(home), list[0])
      }
    }
    if (dir) {
      const r = core.restore(dir, root)
      console.log('restore：' + r.kind + '，还原 ' + r.restored.length + ' 个文件')
      for (const e of r.errors) console.log('  ! ' + e.why)
      emit({ ok: r.ok, command: 'restore', kind: r.kind, restored: r.restored.length, errors: r.errors.length, backup: dir })
    }
  } else if (cmd === 'backups') {
    const list = core.listBackups(home)
    if (!list.length) console.log('（没有备份）')
    for (const n of list) {
      const dir = path.join(core.backupRoot(home), n)
      const missing = core.missingBackupFiles(dir)
      let meta = ''
      try {
        const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
        meta = ' engine=' + (m.engineVersion || '?') + ' files=' + (m.files || []).length + ' action=' + (m.action || '?')
      } catch { /* 坏备份也列出来 */ }
      console.log('  ' + n + meta + (missing.length ? '  ⚠️ 缺 ' + missing.length + ' 个文件' : ''))
    }
    emit({ ok: true, command: 'backups', kind: 'ok', count: list.length })
  } else {
    console.log('用法：node patches/genn-patch.mjs probe|apply|restore|backups|status [--json] [--dry] [--force] [--root DIR] [--backup DIR]')
    emit({ ok: false, command: cmd, kind: 'unknown_command' })
  }
} catch (error) {
  if (String(error && error.message) !== 'no-root') {
    emit({ ok: false, command: cmd, kind: 'apply_failed', errors: [{ why: String((error && error.message) || error) }] })
  }
}
