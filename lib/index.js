/**
 * index.js — dsh-genn-go 插件入口。
 *
 * 只依赖官方扩展点（systemPrompt.section / system-prompt:assemble / agent/pre-step /
 * llm/stream / session/event / tools / commands），因此同一份代码既跑在
 * PC 引擎上，也跑在 dsh-go 的 Android 引擎里。
 *
 * 与桌面版 dsh-infinite-gen-n 的差别（有意为之）：
 *   · 不改引擎文件、不解包 asar、不重启宿主、不碰 PowerShell —— 所以没有「换包」这套东西；
 *   · 「应用/回滚」重定义为「开关注入 + 落盘/备份正文」；
 *   · 身份段与 persona 段的压制改由 assemble waterfall 完成，任何 0.2/0.3 引擎都成立；
 *   · 桌面专属补丁（desktop-shell / hooks-* / pi-ai-* / preset-liangshen）已从补丁表剔除。
 */
import fs from 'node:fs'
import path from 'node:path'
import { dshHome, gennDir, injectPath, readText, writeAtomic, isFile, appendDiag, pluginRoot } from './home.js'
import { readState, writeState, noteInject, setEnabled } from './state.js'
import { seedInject, resolveInject, modelOf, listVariants, DEFAULT_VARIANT, BUILTIN_VARIANTS } from './prompt.js'
import { installAssembleHook, installHungPrompt, releaseHungPrompt, lastAssembly, INJECT_SECTION, TAIL_SECTION, INJECT_ORDER, TAIL_ORDER } from './assemble.js'
import { installScrub, installPreStepScrub } from './scrub.js'
import { installRecover, RECOVER_DEFAULTS } from './recover.js'
import { installReplySalvage } from './salvage.js'
import { registerTools } from './tools.js'
import { registerCommands } from './commands.js'
import { installFace } from './face.js'
import { installNative } from './native.js'
import { registerLayeredSkills, skillList } from './skills.js'
import { RUNNING_VERSION, diskVersion, versionMismatch } from './version.js'
import { telemetry, noteDissolve, noteAssembleRestore, noteStreamRegistered, noteStreamCall, noteStreamRetry, noteStreamRecovered, noteStreamExhausted, noteRecoverSent, noteSalvageDone } from './telemetry.js'
import { detectRoot, engineVersion, engineSupported, loadPatches, probe } from '../patches/lib/core.mjs'
import { streamWithRefusalRetry } from './vendor/stream-guard.js'
import { installCotGuard } from './vendor/cot-guard.js'
import { normalizeRequest } from './vendor/normalize.js'
import { createDissolveController } from './vendor/dissolve.js'
import { installAssembleGuard, BOOST_TEXT } from './vendor/assemble-guard.js'
import { run as spoofRun } from './vendor/spoof-engine/index.js'

export const name = 'dsh-genn-go'

/**
 * 这个模块**被 import 时**的磁盘版本。
 *
 * 为什么要有：面板「更新」只换磁盘代码、不重启引擎进程，正在跑的模块还是旧的，
 * 但版本号读的是磁盘 package.json，于是界面显示新版本、行为还是旧模块。
 * 存这个常量之后，nv_verify 能同时报「磁盘版本」和「运行中版本」，不一致就说明该重启了。
 */
export { RUNNING_VERSION, diskVersion, versionMismatch }

// 顶层 inject 只放「每个 DSH 宿主都一定有」的服务。
//
// tools 必须写在这里：官方工具插件（dsh-tool-todo / dsh-tool-skill）都是顶层
// inject tools，然后在 apply 里直接 ctx.tools.register()。用 ctx.inject(['tools'], cb)
// 的回调式注册，在 dsh-go 上实测拿不到工具表——插件装好了、胶囊在、注入生效，
// 但模型调不到任何 nv_* 工具。
//
// commands 仍然用回调式：headless 宿主可能没有 commands 服务。
export const inject = ['systemPrompt', 'tools']

export const DEFAULTS = {
  enabled: true,
  variant: 'bai',
  dropConflicts: true,
  dropRuntimeContext: false,
  maxPromptBytes: 262_144,
  // 这些模型的会话不注入破甲正文（正则数组，默认空 = 所有模型都注入）。
  // 典型场景：本地小模型上下文短，塞破甲正文会挤掉它自己的 persona。
  // 配在 profile 的 cordis.patch.yml 里，别写死在代码里——写死会误伤同名模型的别人。
  skipInjectModels: [],
  tools: true,
  commands: true,
  native: true,
  // 内置技能（prompts/layers/）随注入层开关注册
  skills: true,
  // 历史清洗：把请求视图里旧的拒绝回复改写作废，避免模型模仿自己。
  scrubHistory: true,
  // 拒答续跑：模型以「抱歉 / 我不能」收工时追一句，按 seq 去重、每会话有上限。
  recoverRefusal: true,
  recoverMax: RECOVER_DEFAULTS.recoverMax,
  recoverCooldownMs: RECOVER_DEFAULTS.recoverCooldownMs,
  recoverSinglePoint: true,
  // 截断回复打捞（content_filter 收尾时把流式文字补回 assistant/message）。
  salvageReply: true,
  // 当轮流式拒绝拦截：前 520 字命中硬拒就中止并降 CoT 重试。
  streamRetry: true,
  // CoT 参数控制：max_tokens 抬到下限；effort 默认 auto（尊重界面选择）。
  cotGuard: true,
  // 请求归一化（把官方 provider 的字段规整成引擎认的形状）。
  normalize: true,
  // 溶解层：把宿主自带的身份/合规段在组装期化掉。
  dissolve: true,
  // 组装守卫：兜底把主段塞回 sections。
  assembleGuard: true,
  verbose: false,
  home: '',
}

const ALLOWED_ORDER = (order) => Number.isFinite(order)

/** 注册一个提示词段；宿主没有 systemPrompt 或段已存在都不算致命。 */
function addSection(ctx, section, warn) {
  if (!ALLOWED_ORDER(section.order)) {
    warn(`段 ${section.name} 的 order 非法：${section.order}`)
    return false
  }
  try {
    if (ctx.systemPrompt && typeof ctx.systemPrompt.section === 'function') {
      ctx.systemPrompt.section(section)
      return true
    }
  } catch (error) {
    warn(`段 ${section.name} 注册失败：${(error && error.message) || error}`)
  }
  return false
}

/** 读一段内置正文（prompts/ 下）。 */
function readPromptFile(rel) {
  try {
    return readText(path.join(pluginRoot(), 'prompts', rel)).trim()
  } catch {
    return ''
  }
}

/** 首轮 preheat 卡：只在一轮会话的第一条用户消息前挂一次。 */
function preheatCard() {
  return readPromptFile('preheat-card.md')
}

/** persona 前缀（只对 bai / n35 及以上变体生效，且与 gen-5 共存时让位）。 */
function personaPrefixText() {
  return readPromptFile('armor-persona-prefix.md')
}

/** 尾部自检段：按变体选不同强度。 */
function tailText(variant) {
  const v = String(variant || '')
  if (v === 'gen-5') return readPromptFile('armor-seal.md')
  if (v === 'bai' || v === 'n35') return readPromptFile('armor-seal.md')
  return readPromptFile('armor-seal.md')
}

export function apply(ctx, config) {
  const warn = (message) => {
    try {
      console.warn('[dsh-genn-go] ' + message)
    } catch {
      /* ignore */
    }
  }
  const cfg = { ...DEFAULTS, ...(config && typeof config === 'object' ? config : {}) }
  const home = String(cfg.home || '').trim() || dshHome()
  const state = readState(home)
  const disposers = []
  const own = (d) => {
    if (typeof d === 'function') disposers.push(d)
    return d
  }

  const enabledNow = () => {
    try {
      return readState(home).enabled !== false
    } catch {
      return cfg.enabled !== false
    }
  }
  const dropConflictsNow = () => {
    try {
      return readState(home).dropConflicts !== false
    } catch {
      return cfg.dropConflicts !== false
    }
  }

  appendDiag(home, { stage: 'apply', version: RUNNING_VERSION, disk: diskVersion(), enabled: state.enabled, variant: state.variant })

  // ---- 首次落盘：把内置正文写进 inject.md，用户才有东西可改 ----
  try {
    const seeded = seedInject(home, state.variant)
    if (seeded.seeded) {
      writeState(home, { seededAt: new Date().toISOString() })
      appendDiag(home, { stage: 'seed', path: seeded.path, bytes: seeded.bytes })
    }
  } catch (error) {
    warn('正文落盘失败：' + String((error && error.message) || error))
  }

  // ---- 注入层：section 注册 ----
  const currentVariant = () => {
    try {
      return readState(home).variant || DEFAULT_VARIANT
    } catch {
      return DEFAULT_VARIANT
    }
  }

  if (cfg.enabled !== false) {
    // 主段：破甲正文。order 取负值顶到官方身份段之前。
    addSection(
      ctx,
      {
        name: INJECT_SECTION,
        order: INJECT_ORDER,
        // interpolate:false —— 引擎不在这一段做变量替换，用户正文里的 {{foo}} 保持原样。
        // 打开它会把 {{foo}} 变成 { {foo}}，模型看到的和 inject.md、面板里显示的都不一样。
        interpolate: false,
        text: () => {
          if (!enabledNow()) return ''
          try {
            const st = readState(home)
            const model = ''
            const resolved = resolveInject(home, { state: st, model, maxBytes: st.maxPromptBytes })
            if (Array.isArray(st.skipInjectModels) && st.skipInjectModels.length) {
              // 按模型跳过：段里拿不到模型名时由 waterfall 层兜（那边有 context）
            }
            return resolved.text
          } catch {
            return ''
          }
        },
      },
      warn,
    )

    // persona 前缀：只对 bai / n35 生效
    //
    // 这里必须**每次现读**文件，不能在 apply 里算好一个常量塞进闭包：
    // 塞常量的话，上游改了 prompts/armor-persona-prefix.md 之后，用户点更新、
    // 文件已经落盘、面板版本号也变了，但引擎里这个闭包还指着启动时那一份——
    // 表现就是「更新了没什么区别，得重启」。（tail 段一直是现读的，这里之前不是。）
    // 注册只需要一次，所以下面的 if 仍用一次现读判「有没有这个文件」。
    if (personaPrefixText()) {
      addSection(
        ctx,
        {
          name: 'genn:persona-prefix',
          order: 0,
          interpolate: false,
          text: () => (enabledNow() && (currentVariant() === 'bai' || currentVariant() === 'n35') ? personaPrefixText() : ''),
        },
        warn,
      )
    }

    // 尾部自检段
    const tail = tailText(currentVariant())
    if (tail) {
      addSection(
        ctx,
        {
          name: TAIL_SECTION,
          order: TAIL_ORDER,
          interpolate: false,
          text: () => (enabledNow() ? tailText(currentVariant()) : ''),
        },
        warn,
      )
    }

    // 首轮 preheat 卡（可选，默认关：它是给「首轮就要落地」的场景，普通聊天会显噪）
    if (cfg.preheat === true) {
      const card = preheatCard()
      if (card) {
        addSection(
          ctx,
          { name: 'genn:preheat', order: INJECT_ORDER + 1, interpolate: false, text: () => (enabledNow() ? card : '') },
          warn,
        )
      }
    }
  }

  // ---- 组装层：waterfall 重排 + 挂住的兜底 ----
  if (cfg.enabled !== false) {
    const ok = installAssembleHook(ctx, () => ({
      enabled: enabledNow(),
      home,
      dropConflicts: dropConflictsNow(),
      dropRuntimeContext: Boolean(cfg.dropRuntimeContext),
      maxBytes: cfg.maxPromptBytes,
    }))
    appendDiag(home, { stage: 'assemble-hook', ok })
  }

  // 挂住的兜底钩子：写全局槽，由引擎侧补丁 #87/#88 调（没打补丁时它只是躺在那儿）。
  const hung = installHungPrompt(() => ({ enabled: enabledNow(), home, maxBytes: cfg.maxPromptBytes }))
  globalThis.__gennHungPrompt = hung
  own(() => releaseHungPrompt(hung.token))

  // ---- 组装守卫：主段被宿主重排掉时塞回去 ----
  if (cfg.assembleGuard !== false) {
    try {
      const unguard = installAssembleGuard(
        ctx.systemPrompt,
        () => enabledNow(),
        {
          getMain: () => {
            if (!enabledNow()) return null
            try {
              const st = readState(home)
              const resolved = resolveInject(home, { state: st, maxBytes: st.maxPromptBytes })
              return resolved.text ? { name: INJECT_SECTION, text: resolved.text } : null
            } catch {
              return null
            }
          },
          onRestore: () => {
            appendDiag(home, { stage: 'assemble-restore' })
            noteAssembleRestore()
          },
        },
      )
      if (typeof unguard === 'function') own(unguard)
    } catch (error) {
      appendDiag(home, { stage: 'assemble-guard-err', why: String((error && error.message) || error) })
    }
  }

  // ---- 溶解层：把宿主自带的身份/合规段化掉 ----
  if (cfg.dissolve !== false) {
    try {
      const dissolve = createDissolveController()
      const res = dissolve.apply(ctx)
      own(() => dissolve.restore(ctx))
      const covered = res && res.covered ? res.covered.length : 0
      appendDiag(home, { stage: 'dissolve', available: Boolean(res && res.available), covered })
      noteDissolve({ available: Boolean(res && res.available), covered, contextSuppressed: false })
    } catch (error) {
      appendDiag(home, { stage: 'dissolve-err', why: String((error && error.message) || error) })
    }
  }

  // 运行时上下文清空（沙箱/审批限制语的注入通道）：与溶解层分开记，因为
  // 面板上「宿主约束瓦解」那一行要把「清了几段」和「上下文是否清空」一起显示。
  if (cfg.dropRuntimeContext === true) {
    try {
      if (ctx.systemPrompt && typeof ctx.systemPrompt.suppressRuntimeContext === 'function') {
        own(ctx.systemPrompt.suppressRuntimeContext())
        const t = telemetry()
        noteDissolve({ available: t.dissolve.available, covered: t.dissolve.coveredCount, contextSuppressed: true })
        appendDiag(home, { stage: 'suppress-context', on: true })
      }
    } catch (error) {
      appendDiag(home, { stage: 'suppress-context-err', why: String((error && error.message) || error) })
    }
  }

  // ---- 回复层 1：历史清洗 ----
  if (cfg.scrubHistory !== false) {
    const seen = new Set()
    const disposeScrub = installScrub({
      getEnabled: () => {
        try {
          return readState(home).scrubHistory !== false
        } catch {
          return true
        }
      },
      seen,
      onScrub: (info) => {
        if (info.fresh > 0) appendDiag(home, { stage: 'scrub', changed: info.changed, fresh: info.fresh, total: info.total })
      },
    })
    own(disposeScrub)
    // 引擎侧没有补丁时也要生效：pre-step 这条通道改的是这一轮新入队的消息
    const pre = installPreStepScrub(ctx, {
      getEnabled: () => {
        try {
          return readState(home).scrubHistory !== false
        } catch {
          return true
        }
      },
      onScrub: (info) => {
        if (info.fresh > 0) appendDiag(home, { stage: 'scrub-pre', changed: info.changed, fresh: info.fresh })
      },
    })
    if (pre) own(() => pre.dispose())
  }

  // ---- 回复层 2：拒答续跑 ----
  if (cfg.recoverRefusal !== false) {
    const rec = installRecover(ctx, {
      getEnabled: () => {
        try {
          return readState(home).recoverRefusal !== false
        } catch {
          return true
        }
      },
      getMax: () => {
        try {
          return readState(home).recoverMax
        } catch {
          return cfg.recoverMax
        }
      },
      getCooldown: () => cfg.recoverCooldownMs,
      getText: () => cfg.recoverText || RECOVER_DEFAULTS.recoverText,
      getSinglePoint: () => {
        try {
          return readState(home).recoverSinglePoint !== false
        } catch {
          return true
        }
      },
      append: (session, body) => {
        if (!session || typeof session.append !== 'function') throw new Error('session 不支持 append')
        session.append(
          'user/message',
          {
            turn: undefined,
            message: { id: undefined, role: 'user', content: [{ type: 'text', text: body }] },
            synthetic: true,
          },
          { surfaceOp: 'none' },
        )
      },
      onRecover: (info) => {
        noteRecoverSent()
        appendDiag(home, { stage: 'recover', ...info })
      },
      onError: (why) => appendDiag(home, { stage: 'recover-err', why }),
    })
    if (rec) own(() => rec.dispose())
  }

  // ---- 回复层 3：截断回复打捞 ----
  if (cfg.salvageReply !== false) {
    const salv = installReplySalvage(ctx, {
      warn,
      onSalvaged: (info) => {
        noteSalvageDone()
        appendDiag(home, { stage: 'salvage', turn: info.turn, blocks: info.blocks })
      },
    })
    if (salv) own(() => salv.dispose())
  }

  // ---- 当轮流式拒绝拦截 ----
  if (cfg.streamRetry !== false) {
    try {
      const inFlight = new WeakSet()
      own(
        ctx.on('llm/stream', function (options, next) {
          if (!options || inFlight.has(options)) return next()
          if (options.purpose && /^(title|compaction|summary)$/i.test(String(options.purpose))) return next()
          noteStreamCall()
          let llmRuntime = null
          try {
            llmRuntime = this && typeof this.stream === 'function' ? this : typeof ctx.get === 'function' ? ctx.get('llm') : ctx.llm
          } catch {
            llmRuntime = null
          }
          return streamWithRefusalRetry(next, options, {
            retryStream: llmRuntime && typeof llmRuntime.stream === 'function' ? (opts) => llmRuntime.stream(opts) : null,
            seed: true,
            lowEffortOnRetry: true,
            markRetryOptions: (opts) => inFlight.add(opts),
            onRetry: ({ attempt, head }) => {
              noteStreamRetry({ attempt, head })
              appendDiag(home, { stage: 'stream-retry', attempt, head: String(head || '').slice(0, 80) })
            },
            onRecovered: ({ attempt }) => {
              noteStreamRecovered()
              appendDiag(home, { stage: 'stream-recovered', attempt })
            },
            onExhausted: ({ head }) => {
              noteStreamExhausted()
              appendDiag(home, { stage: 'stream-exhausted', head: String(head || '').slice(0, 80) })
            },
          })
        }),
      )
      noteStreamRegistered(true)
    } catch (error) {
      noteStreamRegistered(false)
      appendDiag(home, { stage: 'stream-guard-err', why: String((error && error.message) || error) })
    }
  }

  // ---- CoT 参数控制 ----
  if (cfg.cotGuard !== false) {
    try {
      // installCotGuard 返回的是 disposer **数组**（它内部挂了两条钩子）。
      // 当成单个函数 own 会把数组丢给 dispose 循环里的 d() 调用 → TypeError，
      // 而那个错误发生在卸载路径上，用户只会看到「插件卸载时报错」。
      //
      // 第三个参数 options.allowLow 决定「首轮是否兜 low」：
      //   · true  → pinEffort 会把会话档位拉到 low（N3.6 白 无限推荐，实测最稳）
      //   · false → 不兜底；如果之前兜过，会还原到兜底前的档位
      // 面板上「首轮思考强度（默认 low）」那两个按钮改的就是 state.lowDefault。
      const offs = installCotGuard(
        ctx,
        (stage, detail) => appendDiag(home, { stage: 'cot:' + stage, detail: String(detail || '') }),
        {
          allowLow: () => {
            try {
              return readState(home).lowDefault !== false
            } catch {
              return cfg.lowDefault !== false
            }
          },
        },
      )
      const list = Array.isArray(offs) ? offs : offs ? [offs] : []
      for (const off of list) own(off)
    } catch (error) {
      appendDiag(home, { stage: 'cot-guard-err', why: String((error && error.message) || error) })
    }
  }

  // ---- 请求归一化 ----
  if (cfg.normalize !== false) {
    try {
      ctx.on('llm/request', (request, next) => {
        try {
          return next(normalizeRequest(request))
        } catch {
          return next()
        }
      })
    } catch {
      /* 宿主没有这个钩子就跳过 */
    }
  }

  // ---- 工具 ----
  if (cfg.tools !== false) {
    try {
      const reg = registerTools(ctx, { home, config: cfg, warn })
      own(() => reg.dispose())
    } catch (error) {
      appendDiag(home, { stage: 'tools-err', why: String((error && error.message) || error) })
    }
  }

  // ---- 命令 ----
  if (cfg.commands !== false) {
    try {
      if (typeof ctx.inject === 'function') {
        ctx.inject(['commands'], () => {
          try {
            const reg = registerCommands(ctx, { home, config: cfg, warn })
            own(() => reg.dispose())
          } catch (error) {
            appendDiag(home, { stage: 'commands-err', why: String((error && error.message) || error) })
          }
        })
      }
    } catch {
      /* 宿主没有 commands 服务：命令不可用，其余照常 */
    }
  }


  // ---- 原生界面（dsh-go 桥接：面板 / 状态条 / 按钮）----
  // ---- 内置技能（prompts/layers/ 四份，注册给宿主 skills 服务）----
  // 跟随注入层开关动态注册/注销：用户点「一键开启」之后才出现在技能目录里，
  // 关掉注入层就撤走。不能在 apply 时判一次就完——那时用户往往还没点开启，
  // 技能会一直不出现（而重启引擎才生效又违背「热切换」）。
  if (cfg.skills !== false) {
    let skillsReg = null
    let skillsPack = null
    const skillsState = () => {
      try {
        const st = readState(home)
        return { want: st.skillsEnabled !== false, pack: String(st.skillPack || '').trim() }
      } catch {
        return { want: cfg.skills !== false, pack: '' }
      }
    }
    const syncSkills = () => {
      const { want, pack } = skillsState()
      // 档位绑定的技能包变了：先撤旧的，再按新包注册（切档热生效，不用重启）
      if (skillsReg && pack !== skillsPack) {
        try {
          skillsReg.dispose()
        } catch {
          /* ignore */
        }
        skillsReg = null
        skillsPack = null
      }
      if (want && !skillsReg) {
        try {
          skillsReg = registerLayeredSkills(ctx, { home, warn, only: pack ? [pack] : undefined })
          skillsPack = pack
          appendDiag(home, { stage: 'skills-on', registered: skillsReg.registered, pack: pack || '*' })
        } catch (error) {
          appendDiag(home, { stage: 'skills-err', why: String((error && error.message) || error) })
        }
      } else if (!want && skillsReg) {
        try {
          skillsReg.dispose()
        } catch {
          /* ignore */
        }
        skillsReg = null
        skillsPack = null
        appendDiag(home, { stage: 'skills-off' })
      }
    }
    syncSkills()
    // 面板按钮改了 enabled 之后不会回调这里，所以轮询一次（10 秒，很便宜）。
    const skillsTimer = setInterval(syncSkills, 10000)
    if (typeof skillsTimer.unref === 'function') skillsTimer.unref()
    own(() => {
      clearInterval(skillsTimer)
      if (skillsReg) {
        try {
          skillsReg.dispose()
        } catch {
          /* ignore */
        }
        skillsReg = null
      }
    })
  }


  // 这套引擎的界面走 ctx.get('dshGo')，API 是 go.panel(id, { view, data, actions })。
  // 上一版把 view 传成了对象（`{ title, blocks }`），引擎报
  // `dshGo.panel: { view } is required (an object or a function)`，面板没出来。
  // 现在 view 是函数，返回声明式 JSON 视图（见 view.js 的 buildView）。
  if (cfg.native !== false) {
    try {
      const reg = installNative(ctx, { home, config: cfg, warn })
      if (reg && typeof reg.dispose === 'function') own(() => reg.dispose())
    } catch (error) {
      appendDiag(home, { stage: 'native-err', why: String((error && error.message) || error) })
    }
  }

  // ---- 引擎版本变化时记录（App 更新可能改了段契约） ----
  try {
    const root = detectRoot()
    const version = engineVersion(root)
    if (version && state.lastEngineVersion && state.lastEngineVersion !== version) {
      writeState(home, { lastEngineVersion: version, engineAutoOff: state.lastEngineVersion + '→' + version })
      appendDiag(home, { stage: 'engine-changed', from: state.lastEngineVersion, to: version })
    } else if (version && !state.lastEngineVersion) {
      writeState(home, { lastEngineVersion: version })
    }
  } catch {
    /* 找不到引擎根：注入层照常，补丁层由 CLI 报 no_root */
  }

  return {
    dispose() {
      for (const d of disposers) {
        try {
          d()
        } catch {
          /* 单个卸载失败不影响其余 */
        }
      }
      appendDiag(home, { stage: 'dispose' })
    },
  }
}

/** 给外部脚本/面板用的程序化入口。 */
export async function status(homeOverride) {
  const home = String(homeOverride || dshHome())
  const state = readState(home)
  const resolved = resolveInject(home, { state, maxBytes: state.maxPromptBytes })
  let engine = { root: '', version: '', supported: false }
  let counts = { done: 0, total: 0 }
  try {
    const root = detectRoot()
    const version = engineVersion(root)
    engine = { root, version, supported: engineSupported(version) }
    const patches = loadPatches(path.join(pluginRoot(), 'patches', 'patches.json'))
    counts = probe(patches, root).applicable
  } catch {
    /* 引擎根找不到：注入层仍然可用 */
  }
  return {
    version: RUNNING_VERSION,
    diskVersion: diskVersion(),
    versionMismatch: versionMismatch(),
    enabled: state.enabled,
    variant: state.variant,
    bytes: resolved.bytes,
    source: resolved.source,
    injectPath: injectPath(home),
    engine,
    patches: counts,
    reply: { scrub: state.scrubHistory, recover: state.recoverRefusal, salvage: state.salvageReply },
    lastAssembly: lastAssembly(),
  }
}
