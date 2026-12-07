import { Copy, ClipboardPaste, Eraser, Settings2 } from 'lucide-react'
import type { TerminalSettings } from '../terminal-settings'

type Props = {
  port: string
  openedPorts: string[]
  connected: boolean
  encoding: string
  settings: TerminalSettings
  onPortChange: (port: string) => void
  onSettingsChange: (patch: Partial<TerminalSettings>) => void
  onCopy: () => Promise<void>
  onPaste: () => Promise<void>
  onClear: () => void
}

/** 终端工具栏仅展示配置与发出操作意图，不依赖串口或 xterm 实例。 */
export function SerialTerminalToolbar(props: Props): React.JSX.Element {
  const {
    connected,
    settings,
    onSettingsChange: changeSettings,
    onCopy: copySelection,
    onPaste: pasteClipboard,
    onClear: clearScreen
  } = props
  return (
    <div className="serial-terminal-toolbar">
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
      <span className="serial-terminal-status">
        {connected ? '● 已连接' : '○ 未连接，请先打开串口'} · {props.encoding.toUpperCase()}
      </span>
      <div className="serial-terminal-actions">
        <select
          aria-label="终端配色"
          value={settings.theme}
          onChange={(event) =>
            changeSettings({ theme: event.target.value as TerminalSettings['theme'] })
          }
        >
          <option value="dark">深色终端</option>
          <option value="light">浅色终端</option>
        </select>
        <button
          type="button"
          aria-label="减小终端字号"
          disabled={settings.fontSize <= 10}
          onClick={() => changeSettings({ fontSize: settings.fontSize - 1 })}
        >
          A−
        </button>
        <small>{settings.fontSize}px</small>
        <button
          type="button"
          aria-label="增大终端字号"
          disabled={settings.fontSize >= 24}
          onClick={() => changeSettings({ fontSize: settings.fontSize + 1 })}
        >
          A+
        </button>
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
        <details className="serial-terminal-settings">
          <summary>
            <Settings2 size={14} />
            设置
          </summary>
          <div>
            <label>
              Enter
              <select
                aria-label="终端回车"
                value={settings.enter}
                onChange={(event) =>
                  changeSettings({ enter: event.target.value as TerminalSettings['enter'] })
                }
              >
                <option value={'\r'}>CR (0D)</option>
                <option value={'\r\n'}>CRLF (0D 0A)</option>
                <option value={'\n'}>LF (0A)</option>
              </select>
            </label>
            <label>
              Backspace
              <select
                aria-label="终端退格"
                value={settings.backspace}
                onChange={(event) =>
                  changeSettings({
                    backspace: event.target.value as TerminalSettings['backspace']
                  })
                }
              >
                <option value={'\x7f'}>DEL (7F)</option>
                <option value={'\x08'}>BS (08 / ^H)</option>
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                checked={settings.copyOnSelect}
                onChange={(event) => changeSettings({ copyOnSelect: event.target.checked })}
              />
              选中自动复制
            </label>
            <label>
              <input
                type="checkbox"
                checked={settings.rightClickPaste}
                onChange={(event) => changeSettings({ rightClickPaste: event.target.checked })}
              />
              右键粘贴
            </label>
          </div>
        </details>
      </div>
    </div>
  )
}
