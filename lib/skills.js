/**
 * skills.js — 把 skills/ 目录里的内置技能注册给宿主的 skill 服务。
 *
 * 与上一版的区别：不再硬编码四个技能，而是读 `skills/manifest.json`。
 * 清单由 `scripts/import-skills.mjs` 从外部技能包生成，加技能不用改代码。
 *
 * 注册 API（引擎 dsh-skill 的 skills.register）：
 *   register({ name, description, whenToUse, content, invocation, source, resourceBase })
 *   · invocation 省略时默认 { modelInvocable: true, userInvocable: true }
 *   · resourceBase 支持 { kind:'directory', path }，让模型能按需读 references/
 *   · 返回 disposer；同名重复注册被忽略并 warn（first-wins），所以必须 own 住
 *
 * 三条纪律：
 *   1. 注册必须能被撤销——插件卸载、或用户关掉开关时不能残留。
 *   2. 单个技能读不到就跳过，不要因为少一个文件让整个插件崩。
 *   3. 只在开启时注册：没点「一键开启」之前不该往技能目录里塞东西。
 */
import fs from 'node:fs'
import path from 'node:path'
import { pluginRoot, appendDiag } from './home.js'

/** 清单路径。 */
function manifestPath() {
  return path.join(pluginRoot(), 'skills', 'manifest.json')
}

/**
 * 读技能清单。清单缺失时返回空数组（不是错误——可能装的是精简版）。
 * 每次调用都现读：用户可以随时重新导入而不重启。
 */
export function loadManifest() {
  try {
    const raw = fs.readFileSync(manifestPath(), 'utf8')
    const j = JSON.parse(raw)
    if (!j || !Array.isArray(j.skills)) return []
    return j.skills.filter((s) => s && typeof s.name === 'string' && s.name)
  } catch {
    return []
  }
}

/** 读技能正文；读不到返回空串。 */
function readSkillBody(dir) {
  try {
    return fs.readFileSync(path.join(pluginRoot(), dir, 'SKILL.md'), 'utf8').trim()
  } catch {
    return ''
  }
}

/**
 * 注册全部内置技能。
 *
 * @param {any} ctx cordis ctx（需有 skills 服务）
 * @param {{ home?: string, warn?: (m: string)=>void, only?: string[], withResources?: boolean }} deps
 * @returns {{ registered: string[], skipped: Array<{name:string,why:string}>, dispose: () => void }}
 */
export function registerLayeredSkills(ctx, deps = {}) {
  const home = String(deps.home || '')
  const warn = typeof deps.warn === 'function' ? deps.warn : () => {}
  const only = Array.isArray(deps.only) && deps.only.length ? new Set(deps.only) : null
  // 默认带上资源目录：带 references/ 的技能要靠它让模型按需读
  const withResources = deps.withResources !== false

  const registered = []
  const skipped = []
  const disposers = []

  let svc = null
  try {
    svc = typeof ctx?.get === 'function' ? ctx.get('skills', false) : null
  } catch {
    svc = null
  }
  if (!svc || typeof svc.register !== 'function') {
    appendDiag(home, { stage: 'skills-skip', reason: '宿主没有 skills 服务' })
    return { registered, skipped: [{ name: '*', why: 'no-skills-service' }], dispose: () => {} }
  }

  const list = loadManifest()
  if (!list.length) {
    appendDiag(home, { stage: 'skills-skip', reason: 'skills/manifest.json 不存在或为空' })
    return { registered, skipped: [{ name: '*', why: 'no-manifest' }], dispose: () => {} }
  }

  for (const skill of list) {
    if (only && !only.has(skill.name)) continue
    const content = readSkillBody(skill.dir || 'skills/' + skill.name)
    if (!content) {
      skipped.push({ name: skill.name, why: 'file-empty' })
      continue
    }

    // 只有存在附属文件时才给 resourceBase——空目录给出去会让模型去读不存在的东西
    const absDir = path.join(pluginRoot(), skill.dir || 'skills/' + skill.name)
    let resourceBase
    if (withResources && Number(skill.files) > 1) {
      resourceBase = { kind: 'directory', path: absDir }
    }

    try {
      const off = svc.register({
        name: skill.name,
        description: String(skill.description || ''),
        whenToUse: String(skill.whenToUse || ''),
        content,
        // 两个都开：模型可自动加载，用户也能用 /skill 显式调
        invocation: { modelInvocable: true, userInvocable: true },
        source: 'plugin:dsh-genn-go',
        ...(resourceBase ? { resourceBase } : {}),
      })
      if (typeof off === 'function') disposers.push(off)
      registered.push(skill.name)
    } catch (error) {
      const why = String((error && error.message) || error).slice(0, 120)
      skipped.push({ name: skill.name, why })
      warn('技能注册失败 ' + skill.name + '：' + why)
    }
  }

  appendDiag(home, { stage: 'skills', registered: registered.length, skipped: skipped.length })
  return {
    registered,
    skipped,
    dispose() {
      for (const off of disposers) {
        try {
          off()
        } catch {
          /* 单个卸载失败不影响其余 */
        }
      }
      disposers.length = 0
    },
  }
}

/** 技能清单摘要（给工具/面板回报用）。 */
export function skillList() {
  return loadManifest().map((s) => ({
    name: s.name,
    description: s.description,
    whenToUse: s.whenToUse,
    dir: s.dir,
    files: s.files,
    bytes: s.bytes,
    hasReferences: Boolean(s.hasReferences),
  }))
}
