import { useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import type { CrcMode } from '../types'
import type { CommandCandidate } from '../command-completion'
import { CommandTextarea } from './CommandSuggestions'

export type TerminalCommandOptions = {
  candidates: CommandCandidate[]
  text: string
  hex: boolean
  crcEnabled: boolean
  crcMode: CrcMode
  lineEnding: '' | '\r' | '\n' | '\r\n' | '\n\r'
  onTextChange: (text: string) => void
  onHexChange: (hex: boolean) => void
  onCrcEnabledChange: (enabled: boolean) => void
  onCrcModeChange: (mode: CrcMode) => void
  onLineEndingChange: (ending: TerminalCommandOptions['lineEnding']) => void
  onSend: () => Promise<boolean>
}

/** 在终端光标处编辑整条命令，设备收发仍由上层处理。 */
export function SerialTerminalCommandInput(
  props: TerminalCommandOptions & {
    inputRef: RefObject<HTMLTextAreaElement | null>
    prompt: string
    onBlankLine: () => void
    onClearScreen: () => void
  }
): React.JSX.Element {
  const [history, setHistory] = useState<{ lines: string[]; index: number; draft: string } | null>(
    null
  )
  const pending = useRef(false)

  /** 编辑历史命令时退出浏览，使新内容成为当前草稿。 */
  const edit = (text: string): void => {
    setHistory(null)
    props.onTextChange(text)
  }

  /** 仅在草稿首末行翻阅历史，中文组词与多行光标移动沿用编辑器行为。 */
  const handleKey = async (event: KeyboardEvent<HTMLTextAreaElement>): Promise<void> => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
    const input = event.currentTarget
    const { key, ctrlKey, shiftKey, altKey, metaKey } = event
    if (ctrlKey && !shiftKey && !altKey && !metaKey) {
      if (key.toLowerCase() === 'l') {
        event.preventDefault()
        props.onClearScreen()
        return
      }
      if (
        key.toLowerCase() === 'c' &&
        input.selectionStart === input.selectionEnd &&
        !window.getSelection()?.toString()
      ) {
        event.preventDefault()
        edit('')
        return
      }
    }
    if (key === 'Enter' && !shiftKey) {
      event.preventDefault()
      if (event.repeat || pending.current) return
      if (!props.text && !props.lineEnding && !props.crcEnabled) {
        props.onBlankLine()
        return
      }
      pending.current = true
      try {
        if ((await props.onSend()) && input.isConnected && input.value === props.text) edit('')
      } finally {
        pending.current = false
      }
      return
    }
    if (ctrlKey || shiftKey || altKey || metaKey || input.selectionStart !== input.selectionEnd)
      return
    const up = key === 'ArrowUp'
    if (!up && key !== 'ArrowDown') return
    const caret = input.selectionStart
    if ((up ? props.text.slice(0, caret) : props.text.slice(caret)).includes('\n')) return
    if (!up && !history) return
    // 候选列表优先处理方向键。没有候选时，按发送时间从近到远查找。
    const lines =
      history?.lines ?? props.candidates.filter((item) => item.count > 0).map((item) => item.text)
    if (!lines.length) return
    event.preventDefault()
    const draft = history?.draft ?? props.text
    const index = Math.min(lines.length - 1, (history?.index ?? -1) + (up ? 1 : -1))
    if (index < 0) edit(draft)
    else {
      setHistory({ lines, index, draft })
      props.onTextChange(lines[index])
    }
  }

  return (
    <div className="terminal-command-prompt">
      <span aria-hidden="true">{props.prompt}</span>
      <CommandTextarea
        candidates={history ? [] : props.candidates}
        inputRef={props.inputRef}
        className="terminal-inline-command"
        aria-label="终端命令"
        rows={1}
        placeholder=" "
        spellCheck={false}
        value={props.text}
        onTextChange={edit}
        onKeyDown={handleKey}
      />
    </div>
  )
}
