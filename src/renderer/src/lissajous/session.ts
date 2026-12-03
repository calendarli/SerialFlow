import { ReferenceCurve, defaultSettings, normalizeSettings, type XYSettings } from './model'
import { maxSessionSamples, sampleStride, type Session } from './analysis'

export function sessionText(session: Session, format: 'json' | 'csv'): string {
  const metadata = {
    version: 1,
    name: session.name,
    createdAt: session.createdAt,
    settings: session.settings,
    trigger: session.trigger
  }
  if (format === 'json') return JSON.stringify({ ...metadata, data: Array.from(session.data) })
  const lines = [`# SerialFlow XY 1 ${JSON.stringify(metadata)}`, 'time,x,y,deviation,break']
  for (let i = 0; i < session.data.length; i += sampleStride)
    lines.push(
      [
        session.data[i + 2],
        session.data[i],
        session.data[i + 1],
        session.data[i + 4],
        session.data[i + 3]
      ].join(',')
    )
  return lines.join('\n')
}
export function parseSession(
  text: string,
  name: string,
  fallback: XYSettings = defaultSettings
): Session {
  let data: Float64Array,
    settings = fallback,
    createdAt = new Date().toISOString(),
    trigger: Session['trigger']
  if (text.trimStart().startsWith('{')) {
    const parsed = JSON.parse(text)
    if (
      parsed.version !== 1 ||
      !Array.isArray(parsed.data) ||
      !parsed.data.length ||
      parsed.data.length % sampleStride ||
      parsed.data.length > maxSessionSamples * sampleStride
    )
      throw new Error('不是有效的 SerialFlow XY v1 录制文件，或样本超过 1,000,000 点')
    settings = normalizeSettings(parsed.settings)
    trigger = parsed.trigger
    createdAt = typeof parsed.createdAt === 'string' ? parsed.createdAt : createdAt
    if (!parsed.data.every((value: unknown) => typeof value === 'number' && Number.isFinite(value)))
      throw new Error('录制文件包含非数值样本')
    data = Float64Array.from(parsed.data)
  } else {
    const lines = text
      .replace(/^\uFEFF/, '')
      .trim()
      .split(/\r?\n/)
    if (lines[0].startsWith('# SerialFlow XY 1 ')) {
      const metadata = JSON.parse(lines.shift()!.slice('# SerialFlow XY 1 '.length))
      settings = normalizeSettings(metadata.settings)
      trigger = metadata.trigger
      createdAt = metadata.createdAt || createdAt
    }
    const columns = (lines.shift() || '').split(',').map((value) => value.trim().toLowerCase())
    const x = columns.indexOf('x'),
      y = columns.indexOf('y')
    const t = columns.indexOf('time') >= 0 ? columns.indexOf('time') : columns.indexOf('t')
    const deviation = columns.indexOf('deviation'),
      gap = columns.indexOf('break')
    if ([x, y, t].some((index) => index < 0) || !lines.length || lines.length > maxSessionSamples)
      throw new Error('CSV 需要 time,x,y 列，样本数须为 1～1,000,000')
    const reference = new ReferenceCurve(settings.reference)
    data = new Float64Array(lines.length * sampleStride)
    lines.forEach((line, index) => {
      const cells = line.split(',')
      if ([x, y, t].some((column) => !cells[column]?.trim()))
        throw new Error(`CSV 第 ${index + 2} 行缺少坐标或时间`)
      const xx = Number(cells[x]),
        yy = Number(cells[y])
      data.set(
        [
          xx,
          yy,
          Number(cells[t]),
          gap < 0 ? Number(index === 0) : Number(cells[gap]),
          deviation < 0 ? reference.distance(xx, yy) : Number(cells[deviation])
        ],
        index * sampleStride
      )
    })
  }
  for (let i = 0; i < data.length; i += sampleStride) {
    if (
      ![data[i], data[i + 1], data[i + 2], data[i + 3], data[i + 4]].every(Number.isFinite) ||
      (data[i + 3] !== 0 && data[i + 3] !== 1) ||
      data[i + 4] < 0 ||
      (i && data[i + 2] < data[i - 3])
    )
      throw new Error('录制样本必须为有限数值、非负偏差和不回退的时间；断点为 0 或 1')
  }
  return { version: 1, name, createdAt, settings, data, trigger }
}

export function indexAtTime(data: Float64Array, time: number): number {
  let low = 0,
    high = data.length / sampleStride
  while (low < high) {
    const mid = (low + high) >>> 1
    if (data[mid * sampleStride + 2] <= time) low = mid + 1
    else high = mid
  }
  return Math.max(0, low - 1)
}
