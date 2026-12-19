/**
 * native.js — dsh-go 原生界面的挂载点。
 *
 * 这一层只做「拿桥接 → 交给 dshgo.js 注册 → 收 dispose」。
 * 出问题时先看 native-diag.log 的 `dshgo-enter` 行，那里记着拿到了什么。
 *
 * 桥接拿不到时**不报错**：纯终端 / 桌面宿主没有 dshGo 服务，
 * 插件其余部分（注入、补丁、工具、命令）照常工作。
 */
import { installDshGo, probeBridge } from './dshgo.js'
import { appendDiag } from './home.js'

export function installNative(ctx, deps) {
  const { home, warn } = deps

  const info = probeBridge(ctx)
  appendDiag(home, { stage: 'native-enter', ...info })

  if (!info.has) {
    appendDiag(home, { stage: 'native-skip', reason: '宿主没有 dshGo 服务（纯终端/桌面），界面不挂' })
    return false
  }

  const r = installDshGo(ctx, {
    home,
    warn: (message) => {
      try {
        warn(message)
      } catch {
        /* ignore */
      }
      appendDiag(home, { stage: 'native-warn', why: String(message) })
    },
  })

  if (!r || !r.ok) {
    appendDiag(home, { stage: 'native-fail', reason: (r && r.reason) || 'unknown' })
    return false
  }

  return {
    dispose() {
      try {
        r.dispose()
      } catch {
        /* ignore */
      }
    },
    push: r.push,
    ids: r.ids,
  }
}
