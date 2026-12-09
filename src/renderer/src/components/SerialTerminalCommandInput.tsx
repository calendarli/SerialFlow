import type { RefObject } from 'react'
import type { CrcMode } from '../types'

export type TerminalCommandOptions = {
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
    onCancel: () => void
  }
): React.JSX.Element {
  return (
    <textarea
      ref={props.inputRef}
      className="terminal-inline-command"
      aria-label="终端命令"
      rows={1}
      spellCheck={false}
      placeholder={props.hex ? '输入 HEX 报文' : '输入命令'}
      value={props.text}
      onChange={(event) => props.onTextChange(event.target.value)}
      onKeyDown={async (event) => {
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Escape') props.onCancel()
        else if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault()
          const input = event.currentTarget
          if (
            !event.repeat &&
            (await props.onSend()) &&
            document.activeElement === input &&
            input.value === props.text
          ) {
            // 保留可重发的草稿，下一次输入可直接替换整条命令。
            input.select()
          }
        }
      }}
    />
  )
}
