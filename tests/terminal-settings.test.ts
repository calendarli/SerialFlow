import { expect, test } from 'bun:test'
import { normalizeTerminalSettings } from '../src/renderer/src/terminal-settings'

test('终端默认采用深色、设备回车及 DEL 退格', () => {
  expect(normalizeTerminalSettings(null)).toEqual({
    theme: 'dark',
    fontSize: 14,
    enter: '\r',
    backspace: '\x7f',
    copyOnSelect: true,
    rightClickPaste: true,
    trafficLabels: false
  })
})

test('保留用户终端设置，并兼容旧版或损坏的配置', () => {
  const settings = {
    theme: 'light',
    fontSize: 18,
    enter: '\r\n',
    backspace: '\x08',
    copyOnSelect: false,
    rightClickPaste: false,
    trafficLabels: true
  } as const
  expect(normalizeTerminalSettings(settings)).toEqual(settings)
  expect(
    normalizeTerminalSettings({
      theme: 'unknown',
      fontSize: 'large',
      enter: 'bad',
      backspace: 'bad'
    })
  ).toEqual(normalizeTerminalSettings(null))
  expect(normalizeTerminalSettings({ fontSize: 999 }).fontSize).toBe(24)
  expect(normalizeTerminalSettings({ fontSize: 1 }).fontSize).toBe(10)
})
