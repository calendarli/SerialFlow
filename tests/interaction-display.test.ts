import { expect, test } from 'bun:test'
import { formatInteractionEntry } from '../src/renderer/src/interaction-display'
import type { InteractionEntry } from '../src/renderer/src/types'

/** 构造带实际字节的记录，模拟截图中的文本加 CRC 发送。 */
function entry(patch: Partial<InteractionEntry> = {}): InteractionEntry {
  return {
    id: 1,
    direction: 'tx',
    port: 'COM1',
    bytes: 9,
    text: '\nubuntuޛ',
    rawHex: '0A 75 62 75 6E 74 75 DE 9B',
    ...patch
  }
}

test('带 CRC 的 TX 在文本视图显示文本，在 HEX 视图保留完整发送字节', () => {
  expect(formatInteractionEntry(entry(), false, 'utf-8')).toBe('\nubuntuޛ')
  expect(formatInteractionEntry(entry(), true, 'utf-8')).toBe('0A 75 62 75 6E 74 75 DE 9B')
})

test('HEX 输入的可读内容可以切回文本，RX 同样支持历史格式切换', () => {
  for (const direction of ['rx', 'tx'] as const) {
    const record = entry({ direction, text: 'root\r', rawHex: '72 6F 6F 74 0D', bytes: 5 })
    expect(formatInteractionEntry(record, false, 'utf-8')).toBe('root\r')
    expect(formatInteractionEntry(record, true, 'utf-8')).toBe('72 6F 6F 74 0D')
  }
})

test('跨包字符沿用流式解码结果，不按单包重新解码', () => {
  expect(formatInteractionEntry(entry({ text: '', rawHex: 'E4 B8' }), false, 'utf-8')).toBe('')
  expect(formatInteractionEntry(entry({ text: '中', rawHex: 'AD' }), false, 'utf-8')).toBe('中')
})

test('旧记录和固件通讯保持兼容', () => {
  expect(formatInteractionEntry(entry({ text: 'legacy', rawHex: undefined }), true, 'utf-8')).toBe(
    'legacy'
  )
  const firmware = entry({ kind: 'firmware-wire', rawHex: '410D' })
  expect(formatInteractionEntry(firmware, true, 'utf-8')).toBe('41 0D')
  expect(formatInteractionEntry(firmware, false, 'utf-8')).toBe('A\\x0D')
})
