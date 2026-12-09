export const terminalSettingsKey = 'serialflow.terminalSettings'
export type TerminalSettings = {
  theme: 'dark' | 'light'
  fontSize: number
  enter: '\r' | '\r\n' | '\n'
  backspace: '\x7f' | '\x08'
  copyOnSelect: boolean
  rightClickPaste: boolean
  trafficLabels: boolean
}

/** 为终端提供独立设置，旧版本或无效缓存使用常见串口终端默认值。 */
export function normalizeTerminalSettings(value: unknown): TerminalSettings {
  const source = value as Partial<TerminalSettings> | null
  return {
    theme: source?.theme === 'light' ? 'light' : 'dark',
    fontSize:
      typeof source?.fontSize === 'number' && Number.isInteger(source.fontSize)
        ? Math.min(24, Math.max(10, source.fontSize))
        : 14,
    enter: source?.enter === '\n' || source?.enter === '\r\n' ? source.enter : '\r',
    backspace: source?.backspace === '\x08' ? '\x08' : '\x7f',
    copyOnSelect: source?.copyOnSelect !== false,
    rightClickPaste: source?.rightClickPaste !== false,
    trafficLabels: source?.trafficLabels === true
  }
}

/** 读取本地偏好；损坏的配置不阻止终端打开。 */
export function loadTerminalSettings(): TerminalSettings {
  try {
    return normalizeTerminalSettings(
      JSON.parse(localStorage.getItem(terminalSettingsKey) || 'null')
    )
  } catch {
    return normalizeTerminalSettings(null)
  }
}
