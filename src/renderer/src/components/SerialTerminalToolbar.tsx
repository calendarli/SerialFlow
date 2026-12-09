import { Copy, ClipboardPaste, Eraser } from 'lucide-react'
import type { ReactNode } from 'react'

type Props = {
  port: string
  openedPorts: string[]
  connected: boolean
  compose: boolean
  onComposeChange: (compose: boolean) => void
  encoding: string
  settingsControl: ReactNode
  onPortChange: (port: string) => void
  onCopy: () => Promise<void>
  onPaste: () => Promise<void>
  onClear: () => void
}

/** 终端工具栏仅展示配置与发出操作意图，不依赖串口或 xterm 实例。 */
export function SerialTerminalToolbar(props: Props): React.JSX.Element {
  const { connected, onCopy: copySelection, onPaste: pasteClipboard, onClear: clearScreen } = props
  return (
    <div className="workspace-toolbar serial-terminal-toolbar">
      <label>
        终端端口
        <select
          aria-label="终端端口"
          value={connected ? props.port : ''}
          onChange={(event) => props.onPortChange(event.target.value)}
        >
          <option value="" disabled>
            请选择已打开的串口
          </option>
          {props.openedPorts.map((port) => (
            <option key={port} value={port}>
              {port}
            </option>
          ))}
        </select>
      </label>
      <span className="serial-terminal-status" data-connected={connected}>
        {connected ? '已连接' : '未连接，请先打开串口'} · {props.encoding.toUpperCase()}
      </span>
      <div className="workspace-toolbar-actions serial-terminal-actions">
        <select
          aria-label="终端输入方式"
          value={props.compose ? 'command' : 'direct'}
          disabled={!connected}
          onChange={(event) => props.onComposeChange(event.target.value === 'command')}
        >
          <option value="command">整条命令</option>
          <option value="direct">逐键直输</option>
        </select>
        <button type="button" title="复制选中（Ctrl+Shift+C）" onClick={() => void copySelection()}>
          <Copy size={14} />
          复制选中
        </button>
        <button
          type="button"
          title="粘贴（Ctrl+Shift+V）"
          disabled={!connected}
          onClick={() => void pasteClipboard()}
        >
          <ClipboardPaste size={14} />
          粘贴
        </button>
        <button type="button" onClick={clearScreen}>
          <Eraser size={14} />
          清屏
        </button>
        {props.settingsControl}
      </div>
    </div>
  )
}
