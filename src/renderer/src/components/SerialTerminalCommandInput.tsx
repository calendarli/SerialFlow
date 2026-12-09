import type { RefObject } from 'react'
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
  }
): React.JSX.Element {
  return (
    <div className="terminal-command-prompt">
      <span aria-hidden="true">&gt;</span>
      <CommandTextarea
        candidates={props.candidates}
        inputRef={props.inputRef}
        className="terminal-inline-command"
        aria-label="终端命令"
        rows={1}
        spellCheck={false}
        placeholder={props.hex ? '输入 HEX 报文' : '输入命令'}
        value={props.text}
        onTextChange={props.onTextChange}
        onKeyDown={async (event) => {
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault()
            const input = event.currentTarget
            if (
              !event.repeat &&
              (await props.onSend()) &&
              input.isConnected &&
              input.value === props.text
            ) {
              // 写入成功才清空已提交的草稿，保留等待期间输入的新内容。
              props.onTextChange('')
            }
          }
        }}
      />
    </div>
  )
}
