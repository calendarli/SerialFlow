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
      <div className="terminal-command-options">
        <button
          type="button"
          aria-label="终端命令格式"
          aria-pressed={props.hex}
          onClick={() => props.onHexChange(!props.hex)}
        >
          {props.hex ? 'HEX' : 'ASCII'}
        </button>
        <label>
          <input
            aria-label="终端命令 CRC"
            type="checkbox"
            checked={props.crcEnabled}
            onChange={(event) => props.onCrcEnabledChange(event.target.checked)}
          />
          CRC
        </label>
        <select
          aria-label="终端 CRC 算法"
          disabled={!props.crcEnabled}
          value={props.crcMode}
          onChange={(event) => props.onCrcModeChange(event.target.value as CrcMode)}
        >
          <option value="crc8">CRC-8</option>
          <option value="modbus">CRC-16/MODBUS</option>
          <option value="ccitt-false">CRC-16/CCITT-FALSE</option>
          <option value="xmodem">CRC-16/XMODEM</option>
          <option value="crc32">CRC-32</option>
        </select>
        <select
          aria-label="终端命令追加"
          value={props.lineEnding}
          onChange={(event) =>
            props.onLineEndingChange(event.target.value as TerminalCommandOptions['lineEnding'])
          }
        >
          <option value="">无追加</option>
          <option value={'\r'}>追加 CR</option>
          <option value={'\n'}>追加 LF</option>
          <option value={'\r\n'}>追加 CRLF</option>
          <option value={'\n\r'}>追加 LFCR</option>
        </select>
        <small>仅作用于整条命令发送</small>
      </div>
    </div>
  )
}
