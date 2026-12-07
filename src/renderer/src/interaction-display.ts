import type { InteractionEntry } from './types'
import type { DisplayEncoding } from './interaction-settings'
import { formatFirmwareTraffic } from './firmware-traffic-display'
import { bytesToHex, hexToBytes } from './serial-utils'

/** 根据交互区的格式显示实际收发数据，与发送输入格式和 CRC 开关无关。 */
export function formatInteractionEntry(
  entry: InteractionEntry,
  hex: boolean,
  encoding: DisplayEncoding
): string {
  if (entry.rawHex === undefined) return entry.text
  if (entry.kind === 'firmware-wire') return formatFirmwareTraffic(entry.rawHex, hex, encoding)
  // 普通记录保留接收时的流式解码结果，避免跨包字符被重新解码破坏。
  return hex ? (entry.rawHex ? bytesToHex(hexToBytes(entry.rawHex)) : '') : entry.text
}
