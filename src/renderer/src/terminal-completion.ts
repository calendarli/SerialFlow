import type { Terminal } from '@xterm/xterm'
import type { CaretPoint } from './components/CommandSuggestions'
import { isCommandLine } from './command-completion'

export type RawPrompt = {
  prefix: string
  input: HTMLTextAreaElement
  anchor: () => CaretPoint | null
  accept: (text: string) => void
  close: () => void
}

/** 逐键模式只为设备已回显的行尾输入提供补全；接收内容本身不会生成历史。 */
export function trackTerminalCommand(
  term: Terminal,
  enabled: () => boolean,
  show: (prompt: RawPrompt | null) => void,
  send: (suffix: string) => void
): {
  append: (data: string) => void
  reset: () => void
  line: () => string
  backspace: () => void
  dispose: () => void
} {
  let typed = ''
  let row = -1
  let column = 0
  let displayed = ''
  /** 检查回显位置，避免密码输入、光标移动或异步日志触发旧候选。 */
  const echoed = (): boolean => {
    const buffer = term.buffer.active
    const line = buffer.getLine(row)
    return (
      !!typed &&
      enabled() &&
      buffer.type === 'normal' &&
      buffer.baseY === buffer.viewportY &&
      row === buffer.baseY + buffer.cursorY &&
      buffer.cursorX > column &&
      line?.translateToString(false, column, buffer.cursorX) === typed &&
      !line.translateToString(true, buffer.cursorX)
    )
  }
  /** 清除编辑轨迹和已展示的候选。 */
  const reset = (): void => {
    typed = ''
    if (displayed) show(null)
    displayed = ''
  }
  /** 依据 xterm 当前字符单元计算弹层锚点。 */
  const anchor = (): CaretPoint | null => {
    if (!echoed()) return null
    const rect = term.element?.querySelector('.xterm-screen')?.getBoundingClientRect()
    if (!rect) return null
    const buffer = term.buffer.active
    const height = rect.height / term.rows
    const top = rect.top + buffer.cursorY * height
    return {
      left: rect.left + (buffer.cursorX * rect.width) / term.cols,
      top,
      bottom: top + height
    }
  }
  /** 设备完成回显才列出候选，避免逐键写入与设备响应之间的竞态。 */
  const refresh = (): void => {
    const prefix = echoed() ? typed : ''
    if (prefix === displayed) return
    displayed = prefix
    if (!prefix || !term.textarea) return show(null)
    show({
      prefix,
      input: term.textarea,
      anchor,
      close: reset,
      accept: (text) => {
        if (typed !== prefix || !echoed() || !text.startsWith(prefix)) return reset()
        // 前缀已经发给设备，仅补发后缀；回车仍由用户单独输入。
        const suffix = text.slice(prefix.length)
        typed = text
        displayed = ''
        show(null)
        send(suffix)
      }
    })
  }
  /** 收集本次会话的可打印输入；控制序列、换行和超长内容结束追踪。 */
  const append = (data: string): void => {
    if (!enabled() || !data || !isCommandLine(typed + data)) return reset()
    if (!typed) {
      row = term.buffer.active.baseY + term.buffer.active.cursorY
      column = term.buffer.active.cursorX
    }
    typed += data
    refresh()
  }
  const render = term.onRender(refresh)
  return {
    append,
    reset,
    line: () => (echoed() ? typed : ''),
    backspace: () => {
      typed = Array.from(typed).slice(0, -1).join('')
      refresh()
    },
    dispose: () => {
      render.dispose()
      reset()
    }
  }
}
