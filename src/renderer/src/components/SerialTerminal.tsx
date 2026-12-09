import { usePreference } from '../user-preferences'
import { useEffect, useState } from 'react'
import '@xterm/xterm/css/xterm.css'
import type { InteractionDisplay } from '../interaction-settings'
import {
  loadTerminalSettings,
  normalizeTerminalSettings,
  terminalSettingsKey,
  type TerminalSettings
} from '../terminal-settings'
import { useSerialTerminal, type TerminalTransport } from '../use-serial-terminal'
import { SerialTerminalToolbar } from './SerialTerminalToolbar'
import {
  SerialTerminalCommandInput,
  type TerminalCommandOptions
} from './SerialTerminalCommandInput'
import type { TerminalFramingOptions } from './SerialTerminalFraming'
import { SerialTerminalSettings } from './SerialTerminalSettings'
import './serial-terminal.css'
import { matchCommands, type CommandCandidate } from '../command-completion'
import { CommandSuggestions } from './CommandSuggestions'

type Props = TerminalTransport & {
  rawCandidates: CommandCandidate[]
  rememberCommand: (text: string, hex: boolean) => void
  active: boolean
  openedPorts: string[]
  port: string
  display: InteractionDisplay
  onPortChange: (port: string) => void
  command: TerminalCommandOptions
  framing: TerminalFramingOptions
}

/** 组合终端视图、工具栏和上下文菜单，通讯与渲染由适配 Hook 管理。 */
export function SerialTerminal(props: Props): React.JSX.Element {
  const [settings, setSettings] = useState(loadTerminalSettings)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const connected = props.openedPorts.includes(props.port)
  const [compose, setCompose] = usePreference('terminal.compose', true)
  const editing = compose && props.active && connected
  const {
    host,
    commandInput,
    submitBlankLine,
    focusCommand,
    rawPrompt,
    notice,
    copySelection,
    pasteClipboard,
    clearScreen: clearTerminal,
    selectAll
  } = useSerialTerminal({ ...props, connected, settings, editing, compose })
  const matches = rawPrompt ? matchCommands(props.rawCandidates, rawPrompt.prefix, true) : []
  /** 更新终端偏好并维持有效值。 */
  const changeSettings = (patch: Partial<TerminalSettings>): void => {
    setSettings((current) => normalizeTerminalSettings({ ...current, ...patch }))
  }

  useEffect(() => {
    localStorage.setItem(terminalSettingsKey, JSON.stringify(settings))
  }, [settings])

  useEffect(() => {
    const close = (): void => setMenu(null)
    window.addEventListener('pointerdown', close)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('blur', close)
    }
  }, [])

  /** 清屏后同步关闭本地操作菜单。 */
  const clearScreen = (): void => {
    clearTerminal()
    setMenu(null)
  }
  return (
    <section
      id="workspace-terminal"
      role="tabpanel"
      aria-labelledby="workspace-tab-terminal"
      className="serial-terminal-panel"
      data-terminal-theme={settings.theme}
      hidden={!props.active}
    >
      <SerialTerminalToolbar
        port={props.port}
        openedPorts={props.openedPorts}
        connected={connected}
        compose={compose}
        onComposeChange={setCompose}
        encoding={props.display.encoding}
        settingsControl={
          <SerialTerminalSettings
            settings={settings}
            onSettingsChange={changeSettings}
            command={props.command}
            framing={props.framing}
          />
        }
        onPortChange={props.onPortChange}
        onCopy={copySelection}
        onPaste={pasteClipboard}
        onClear={clearScreen}
      />
      <div
        className={`serial-terminal-surface${compose ? ' command-mode' : ''}`}
        style={{ fontSize: settings.fontSize }}
      >
        <div
          className="serial-terminal-host"
          ref={host}
          onClick={focusCommand}
          onContextMenuCapture={(event) => {
            event.preventDefault()
            event.stopPropagation()
            if (settings.rightClickPaste && !event.ctrlKey && !event.shiftKey) void pasteClipboard()
            else
              setMenu({
                x: Math.min(event.clientX, window.innerWidth - 150),
                y: Math.min(event.clientY, window.innerHeight - 130)
              })
          }}
        />
        {editing && (
          <SerialTerminalCommandInput
            key={JSON.stringify([props.port, props.command.hex])}
            {...props.command}
            prompt={settings.trafficLabels ? '>' : props.port + '>'}
            onBlankLine={submitBlankLine}
            inputRef={commandInput}
            onClearScreen={clearScreen}
          />
        )}
        {rawPrompt && !editing && connected && props.active && matches.length > 0 && (
          <CommandSuggestions key={rawPrompt.prefix} {...rawPrompt} items={matches} />
        )}
      </div>
      {menu && props.active && (
        <div
          className="context-menu serial-terminal-menu"
          style={{ left: menu.x, top: menu.y }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button
            onClick={() => {
              void copySelection()
              setMenu(null)
            }}
          >
            复制选中
          </button>
          <button
            disabled={!connected}
            onClick={() => {
              void pasteClipboard()
              setMenu(null)
            }}
          >
            粘贴
          </button>
          <button
            onClick={() => {
              selectAll()
              setMenu(null)
            }}
          >
            全选
          </button>
          <button onClick={clearScreen}>清屏</button>
        </div>
      )}
      <div className="workspace-statusbar" role="status">
        {editing
          ? 'Enter 发送 · Shift+Enter 换行 · ↑↓ 历史 / 候选 · Tab 补全 · Ctrl+L 清屏'
          : notice || '设备回显 · Ctrl+C 中断 · Ctrl+Shift+C/V 复制/粘贴 · Ctrl+右键打开菜单'}
      </div>
    </section>
  )
}
