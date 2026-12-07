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

/** 终端专用紧凑命令框；只编辑参数和触发发送，编码、CRC 和写串口均由上层处理。 */
export function SerialTerminalCommandBar(
  props: TerminalCommandOptions & { connected: boolean }
): React.JSX.Element {
  return (
    <div className="terminal-command-bar">
      <div className="terminal-command-input-row">
        <textarea
          aria-label="终端命令"
          rows={1}
          placeholder={
            props.hex ? 'HEX 报文，例如 AA 01 BB' : '输入整条命令，Enter 发送，Shift+Enter 换行'
          }
          value={props.text}
          onChange={(event) => props.onTextChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
            event.preventDefault()
            event.stopPropagation()
            void props.onSend()
          }}
        />
        <button
          type="button"
          className="terminal-command-send"
          disabled={!props.connected}
          onClick={() => void props.onSend()}
        >
          发送命令
        </button>
      </div>
    </div>
  )
}
