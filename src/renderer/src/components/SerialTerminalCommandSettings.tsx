import type { CrcMode } from '../types'
import type { TerminalCommandOptions } from './SerialTerminalCommandInput'

/** 只展示整条命令的发送选项，复用既有参数状态与更新函数。 */
export function SerialTerminalCommandSettings(props: TerminalCommandOptions): React.JSX.Element {
  return (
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
  )
}
