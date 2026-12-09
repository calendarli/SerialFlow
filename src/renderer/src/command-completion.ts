import type { SavedCommand } from './types'

export const commandHistoryKey = 'serialflow.commandHistory'
export type CommandUse = { text: string; hex: boolean; count: number; last: number }
export type CommandCandidate = CommandUse & { name: string }
const historyLimit = 200

/** 只收录可在一行中编辑的命令，限制本地历史的大小。 */
export function isCommandLine(text: unknown): text is string {
  return (
    typeof text === 'string' &&
    text.length <= 512 &&
    !!text.trim() &&
    !Array.from(text).some((ch) => ch < ' ' || ch === '\x7f')
  )
}

/** 兼容首次启动及损坏的本地历史。 */
export function loadCommandHistory(): CommandUse[] {
  try {
    const rows = JSON.parse(localStorage.getItem(commandHistoryKey) || '[]')
    return Array.isArray(rows)
      ? rows
          .filter(
            (row) =>
              row &&
              isCommandLine(row.text) &&
              typeof row.hex === 'boolean' &&
              Number.isSafeInteger(row.count) &&
              row.count > 0 &&
              Number.isFinite(row.last) &&
              row.last >= 0
          )
          .slice(0, historyLimit)
      : []
  } catch {
    return []
  }
}

/** 每次手动发送成功累计一次，并按最近使用顺序淘汰旧记录。 */
export function recordCommand(
  history: CommandUse[],
  text: string,
  hex: boolean,
  now = Date.now()
): CommandUse[] {
  if (!isCommandLine(text)) return history
  const previous = history.find((item) => item.text === text && item.hex === hex)
  return [
    { text, hex, count: (previous?.count ?? 0) + 1, last: now },
    ...history.filter((item) => item !== previous)
  ].slice(0, historyLimit)
}

/** 合并历史与可直接输入的快捷指令，匹配过程不执行脚本或修改设备参数。 */
export function commandCandidates(
  history: CommandUse[],
  commands: SavedCommand[],
  hex: boolean
): CommandCandidate[] {
  const entries = new Map<string, CommandCandidate>()
  for (const row of history) if (row.hex === hex) entries.set(row.text, { ...row, name: '' })
  for (const command of commands) {
    if (
      command.hex !== hex ||
      command.processingMode === 'program' ||
      typeof command.template !== 'string' ||
      command.template.includes('{{')
    )
      continue
    const text = hex
      ? command.template
      : command.template.replace(/\\r/g, '\r').replace(/\\n/g, '\n')
    if (!isCommandLine(text)) continue
    const entry = entries.get(text) ?? { text, hex, count: 0, last: 0, name: '' }
    entry.name ||= command.name
    entries.set(text, entry)
  }
  return [...entries.values()]
}

/** 综合发送次数、七天衰减的最近使用分和快捷指令加分，返回最多六条前缀匹配。 */
export function matchCommands(
  entries: CommandCandidate[],
  prefix: string,
  raw = false,
  now = Date.now()
): CommandCandidate[] {
  if (!prefix.trim()) return []
  const query = prefix.toLowerCase()
  const score = (item: CommandCandidate): number =>
    3 * Math.log2(1 + item.count) +
    (item.count ? 3 / (1 + Math.max(0, now - item.last) / 604800000) : 0) +
    (item.name ? 1 : 0)
  return entries
    .filter(
      (item) =>
        item.text !== prefix &&
        (raw
          ? item.text.startsWith(prefix)
          : item.text.toLowerCase().startsWith(query) || item.name.toLowerCase().startsWith(query))
    )
    .sort((a, b) => score(b) - score(a) || b.last - a.last || a.text.localeCompare(b.text))
    .slice(0, 6)
}
