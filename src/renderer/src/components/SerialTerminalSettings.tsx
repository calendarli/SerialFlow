import { Settings2 } from 'lucide-react'
import type { TerminalSettings } from '../terminal-settings'
import { SerialTerminalCommandSettings } from './SerialTerminalCommandSettings'
import type { TerminalCommandOptions } from './SerialTerminalCommandInput'
import { SerialTerminalFraming, type TerminalFramingOptions } from './SerialTerminalFraming'

type Props = {
  settings: TerminalSettings
  onSettingsChange: (patch: Partial<TerminalSettings>) => void
  command: TerminalCommandOptions
  framing: TerminalFramingOptions
}

/** 集中展示终端偏好、整条命令参数与接收分帧，复用上层配置回调。 */
export function SerialTerminalSettings({
  settings,
  onSettingsChange: changeSettings,
  command,
  framing
}: Props): React.JSX.Element {
  return (
    <details
      className="serial-terminal-settings"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.currentTarget.open = false
          event.currentTarget.querySelector('summary')?.focus()
        }
      }}
    >
      <summary>
        <Settings2 size={14} />
        设置
      </summary>
      <div>
        <fieldset>
          <legend>外观</legend>
          <div className="terminal-appearance-settings">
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
          </div>
        </fieldset>
        <fieldset>
          <legend>键盘与鼠标</legend>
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
        </fieldset>
        <fieldset>
          <legend>整条命令发送</legend>
          <label>
            <input
              type="checkbox"
              checked={settings.trafficLabels}
              onChange={(event) => changeSettings({ trafficLabels: event.target.checked })}
            />
            显示收发标记（T: / R:）
          </label>
          <SerialTerminalCommandSettings {...command} />
        </fieldset>
        <fieldset>
          <legend>接收分帧</legend>
          <SerialTerminalFraming {...framing} />
        </fieldset>
      </div>
    </details>
  )
}
