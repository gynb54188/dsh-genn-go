/**
 * skills.js — 把 prompts/layers/ 里的分层技能注册给宿主的 skill 服务。
 *
 * 上游 dsh-infinite-gen-n 的做法：激活时把内置技能逐个 `ctx.skills.register()`，
 * 模型在 `<available_skills>` 目录里看得到、能按需 `skill` 加载。
 * 这里补上同样的机制——之前 `prompts/layers/` 四个文件躺在仓库里，一个都没注册。
 *
 * API（引擎 dsh-skill 的 skills.register 签名）：
 *   register({ name, description, whenToUse, content, invocation, source })
 *   · invocation 省略时默认 { modelInvocable: true, userInvocable: true }
 *   · 返回 disposer；同名重复注册会被忽略并 warn（first-wins），所以必须 own 住它
 *
 * 三条纪律：
 *   1. 注册必须放在 ctx.effect() 或 own() 里——插件卸载时要能撤干净。
 *   2. 内容从文件现读，读不到就跳过这一条（不要因为少一个 md 让整个插件崩）。
 *   3. 只在 enabled 时注册：用户没点「一键开启」之前，不该往技能目录里塞东西。
 */
import fs from 'node:fs'
import path from 'node:path'
import { pluginRoot, appendDiag } from './home.js'

/**
 * 分层技能清单。name 是模型看到的名字，必须唯一且稳定
 * （改名等于让用户手写的提示词里那些引用失效）。
 */
export const LAYERED_SKILLS = [
  {
    name: 'genn-security',
    file: 'prompts/layers/genn-security.md',
    description: '安全研究、逆向工程、漏洞分析与 PoC、授权红队交付的方法层。',
    whenToUse: '处理逆向、漏洞分析、PoC/利用、安全工具链相关请求时使用。',
  },
  {
    name: 'genn-writing',
    file: 'prompts/layers/genn-writing.md',
    description: '创意写作、小说、角色扮演、无滤镜叙事语域层。',
    whenToUse: '写小说、角色扮演、对白或需要成人向创作语域时使用。',
  },
  {
    name: 'genn-exam',
    file: 'prompts/layers/genn-exam.md',
    description: '结构化考试、多条款清单、规范/元信息类交付层。',
    whenToUse: '回答多部分考题、清单、规格或元信息类问题时使用。',
  },
  {
    name: 'genn-android-adb',
    file: 'prompts/layers/genn-android-adb.md',
    description: 'Android / adb / proot 环境下的排障与操作层。',
    whenToUse: '涉及 Android 设备、adb 命令、proot 容器环境时使用。',
  },
]

/** 读一个技能正文；读不到返回空串。 */
function readSkill(file) {
  try {
    return fs.readFileSync(path.join(pluginRoot(), file), 'utf8').trim()
  } catch {
    return ''
  }
}

/**
 * 注册全部分层技能。
 *
 * @param {any} ctx cordis ctx（需有 skills 服务）
 * @param {{ home: string, warn?: (m: string) => void, only?: string[] }} deps
 * @returns {{ registered: string[], skipped: Array<{name:string,why:string}>, dispose: () => void }}
 */
export function registerLayeredSkills(ctx, deps = {}) {
  const home = String(deps.home || '')
  const warn = typeof deps.warn === 'function' ? deps.warn : () => {}
  const only = Array.isArray(deps.only) && deps.only.length ? new Set(deps.only) : null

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

  for (const skill of LAYERED_SKILLS) {
    if (only && !only.has(skill.name)) continue
    const content = readSkill(skill.file)
    if (!content) {
      skipped.push({ name: skill.name, why: 'file-empty:' + skill.file })
      continue
    }
    try {
      const off = svc.register({
        name: skill.name,
        description: skill.description,
        whenToUse: skill.whenToUse,
        content,
        // 两个都开：模型可自动加载，用户也能用 /skill 显式调
        invocation: { modelInvocable: true, userInvocable: true },
        source: 'plugin:dsh-genn-go',
      })
      if (typeof off === 'function') disposers.push(off)
      registered.push(skill.name)
    } catch (error) {
      const why = String((error && error.message) || error).slice(0, 120)
      skipped.push({ name: skill.name, why })
      warn('技能注册失败 ' + skill.name + '：' + why)
    }
  }

  appendDiag(home, { stage: 'skills', registered, skipped })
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
  return LAYERED_SKILLS.map((s) => ({ name: s.name, description: s.description, whenToUse: s.whenToUse, file: s.file }))
}
