import { expect, test } from 'bun:test'
import {
  commandCandidates,
  matchCommands,
  recordCommand,
  type CommandUse
} from '../src/renderer/src/command-completion'
import type { SavedCommand } from '../src/renderer/src/types'

test('手动使用频率可以改变排序，最近使用加分并随时间衰减', () => {
  const now = 10 * 86400000
  let history: CommandUse[] = []
  history = recordCommand(history, 'GET NEW', false, now)
  history = recordCommand(history, 'GET OLD', false, 1)
  const ranked = () =>
    matchCommands(commandCandidates(history, [], false), 'ge', false, now).map((item) => item.text)
  expect(ranked()).toEqual(['GET NEW', 'GET OLD'])
  history = recordCommand(history, 'GET OLD', false, now)
  expect(ranked()).toEqual(['GET OLD', 'GET NEW'])
  expect(history).toHaveLength(2)
  expect(recordCommand(history, 'GET\nOLD', false)).toBe(history)
})

test('快捷指令与历史合并，隔离格式，直输只匹配可追加的区分大小写前缀', () => {
  const commands = [
    { template: 'GET ID', name: '读取编号', hex: false },
    { template: 'GET {{v}}', name: '参数', hex: false }
  ] as SavedCommand[]
  const history = recordCommand(recordCommand([], 'GET ID', false), 'AB CD', true)
  const entries = commandCandidates(history, commands, false)
  expect(entries).toHaveLength(1)
  expect(matchCommands(entries, '读取')[0].text).toBe('GET ID')
  expect(matchCommands(entries, 'ge', true)).toEqual([])
  expect(matchCommands(entries, 'GET ID')).toEqual([])
  expect(matchCommands(commandCandidates(history, commands, true), 'AB')[0].text).toBe('AB CD')
})
