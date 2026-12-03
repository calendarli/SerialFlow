import type { Overview, Sample, XYSettings } from './model'

// Packed raw samples: x, y, seconds, break-before, reference deviation.
export const sampleStride = 5
export const maxSessionSamples = 1000000
export type Session = {
  version: 1
  name: string
  createdAt: string
  settings: XYSettings
  data: Float64Array
  trigger?: TriggerOptions & { at: number; truncated: boolean }
}
export type CursorPoint = Sample & { id: number; expired: boolean }
export type Cursors = { a: CursorPoint | null; b: CursorPoint | null }
export type Viewport = {
  left: number
  top: number
  width: number
  height: number
  xmin: number
  xmax: number
  ymin: number
  ymax: number
}
export type FitResult = {
  kind: 'circle' | 'ellipse'
  cx: number
  cy: number
  major: number
  minor: number
  angle: number
  rms: number
  max: number
  count: number
  coverage: number
  start: number
  end: number
  points: Float64Array
}
export type TriggerOptions = {
  threshold: number
  holdMs: number
  before: number
  after: number
  capacity: number
}
export const defaultTrigger: TriggerOptions = {
  threshold: 0.05,
  holdMs: 20,
  before: 1,
  after: 1,
  capacity: 200000
}
export type AnalysisState = {
  mode: 'live' | 'replay'
  cursors: Cursors
  recording: boolean
  recorded: number
  recordFull: boolean
  hasRecording: boolean
  trigger: {
    id: string
    status: 'off' | 'armed' | 'collecting' | 'complete'
    count: number
    time: number | null
    truncated: boolean
  }
  playback: {
    count: number
    index: number
    start: number
    end: number
    time: number
    speed: number
    playing: boolean
    name: string
    settings: XYSettings
  } | null
}
export const emptyAnalysis: AnalysisState = {
  mode: 'live',
  cursors: { a: null, b: null },
  recording: false,
  recorded: 0,
  recordFull: false,
  hasRecording: false,
  trigger: { id: '', status: 'off', count: 0, time: null, truncated: false },
  playback: null
}
export function unpackSample(data: Float64Array, index: number): Sample {
  const i = index * sampleStride
  return {
    x: data[i],
    y: data[i + 1],
    t: data[i + 2],
    gap: Boolean(data[i + 3]),
    distance: data[i + 4]
  }
}
export class SampleArchive {
  private data: Float64Array
  private head = 0
  length = 0
  get firstTime(): number {
    return this.length ? this.data[this.head * sampleStride + 2] : Infinity
  }
  constructor(readonly capacity: number) {
    this.data = new Float64Array(capacity * sampleStride)
  }
  push(sample: Sample): void {
    const i = ((this.head + this.length) % this.capacity) * sampleStride
    this.data.set([sample.x, sample.y, sample.t, Number(sample.gap), sample.distance], i)
    if (this.length < this.capacity) this.length++
    else this.head = (this.head + 1) % this.capacity
  }
  snapshot(since = -Infinity): Float64Array {
    let start = 0
    while (
      start < this.length &&
      this.data[((this.head + start) % this.capacity) * sampleStride + 2] < since
    )
      start++
    const result = new Float64Array((this.length - start) * sampleStride)
    for (let i = start; i < this.length; i++) {
      const offset = ((this.head + i) % this.capacity) * sampleStride
      result.set(this.data.subarray(offset, offset + sampleStride), (i - start) * sampleStride)
    }
    return result
  }
}
export class DeviationTrigger {
  status: AnalysisState['trigger']['status'] = 'armed'
  private history: SampleArchive
  private capture: SampleArchive | null = null
  private highSince: number | null = null
  time: number | null = null
  truncated = false
  constructor(readonly options: TriggerOptions) {
    this.history = new SampleArchive(options.capacity)
  }
  get count(): number {
    return this.capture?.length ?? 0
  }
  push(sample: Sample): boolean {
    if (this.status === 'complete') return false
    if (this.status === 'armed') {
      this.history.push(sample)
      if (sample.gap || sample.distance <= this.options.threshold) this.highSince = null
      if (sample.distance > this.options.threshold) this.highSince ??= sample.t
      if (this.highSince === null || sample.t - this.highSince + 1e-12 < this.options.holdMs / 1000)
        return false
      this.time = sample.t
      this.capture = new SampleArchive(this.options.capacity)
      const before = this.history.snapshot(sample.t - this.options.before)
      for (let i = 0; i < before.length / sampleStride; i++)
        this.capture.push(unpackSample(before, i))
      this.truncated = this.history.firstTime > sample.t - this.options.before + 1e-9
      this.status = 'collecting'
    } else {
      if (this.capture!.length < this.options.capacity) this.capture!.push(sample)
      else this.truncated = true
    }
    if (
      sample.t >= this.time! + this.options.after ||
      this.capture!.length >= this.options.capacity
    ) {
      this.truncated ||= sample.t < this.time! + this.options.after
      this.status = 'complete'
      return true
    }
    return false
  }
  snapshot(): Float64Array {
    return this.capture?.snapshot() ?? new Float64Array()
  }
}

export function nearestSample(
  data: Float64Array,
  firstId: number,
  px: number,
  py: number,
  viewport: Viewport
): CursorPoint | null {
  return nearestSource(
    { length: data.length / sampleStride, at: (i) => unpackSample(data, i) },
    firstId,
    px,
    py,
    viewport
  )
}
export function nearestSource(
  source: { length: number; at: (index: number) => Sample },
  firstId: number,
  px: number,
  py: number,
  viewport: Viewport
): CursorPoint | null {
  let nearest = -1,
    best = Infinity
  const sx = viewport.width / (viewport.xmax - viewport.xmin),
    sy = viewport.height / (viewport.ymax - viewport.ymin)
  for (let i = 0; i < source.length; i++) {
    const sample = source.at(i)
    const x = viewport.left + (sample.x - viewport.xmin) * sx
    const y = viewport.top + viewport.height - (sample.y - viewport.ymin) * sy
    if (
      x < viewport.left ||
      x > viewport.left + viewport.width ||
      y < viewport.top ||
      y > viewport.top + viewport.height
    )
      continue
    const d = (x - px) ** 2 + (y - py) ** 2
    if (d < best) {
      best = d
      nearest = i
    }
  }
  return nearest < 0 ? null : { ...source.at(nearest), id: firstId + nearest, expired: false }
}

// Error trends retain bucket extrema in sample order; statistics never use this display reduction.
export function errorTrend(data: Float64Array, buckets = 500): Float64Array {
  const count = data.length / sampleStride
  if (!count) return new Float64Array()
  const output: number[] = []
  const size = Math.max(1, Math.ceil(count / buckets))
  let broken = true
  for (let start = 0; start < count; start += size) {
    const end = Math.min(count, start + size)
    let min = start,
      max = start
    let hasGap = false
    for (let i = start; i < end; i++) {
      if (data[i * sampleStride + 4] < data[min * sampleStride + 4]) min = i
      if (data[i * sampleStride + 4] > data[max * sampleStride + 4]) max = i
      if (data[i * sampleStride + 3]) hasGap = true
    }
    const indices = [...new Set([start, min, max, end - 1])].sort((a, b) => a - b)
    for (const index of indices) {
      output.push(
        data[index * sampleStride + 2],
        data[index * sampleStride + 4],
        Number(broken || hasGap)
      )
      broken = false
    }
  }
  return Float64Array.from(output)
}

export function packedOverview(data: Float64Array, tolerance: number): Overview {
  const count = data.length / sampleStride
  let xmin = Infinity,
    xmax = -Infinity,
    ymin = Infinity,
    ymax = -Infinity,
    max = 0,
    sum = 0,
    squared = 0,
    within = 0
  for (let i = 0; i < data.length; i += sampleStride) {
    xmin = Math.min(xmin, data[i])
    xmax = Math.max(xmax, data[i])
    ymin = Math.min(ymin, data[i + 1])
    ymax = Math.max(ymax, data[i + 1])
    const distance = data[i + 4]
    sum += distance
    squared += distance * distance
    max = Math.max(max, distance)
    if (distance <= tolerance) within++
  }
  const seconds = count > 1 ? data[data.length - 3] - data[2] : 0
  return {
    count,
    seconds,
    rate: seconds ? (count - 1) / seconds : 0,
    mean: count ? sum / count : 0,
    rms: count ? Math.sqrt(squared / count) : 0,
    max,
    within: count ? within / count : 0,
    xmin: count ? xmin : 0,
    xmax: count ? xmax : 0,
    ymin: count ? ymin : 0,
    ymax: count ? ymax : 0,
    invalid: 0,
    dropped: 0,
    latest: '',
    approximation: 0
  }
}
export function displaySamples(data: Float64Array, tolerance: number, limit = 12000): Float64Array {
  const count = data.length / sampleStride,
    stride = Math.max(1, Math.ceil(count / limit)),
    output: number[] = []
  let gap = true
  for (let index = 0; index < count; index++) {
    const i = index * sampleStride
    gap ||= Boolean(data[i + 3])
    if (index % stride && index !== count - 1) continue
    output.push(data[i], data[i + 1], Number(gap), Number(data[i + 4] > tolerance))
    gap = false
  }
  return Float64Array.from(output)
}

function solve(matrix: number[][], rhs: number[]): number[] {
  const a = matrix.map((row, i) => [...row, rhs[i]])
  const n = rhs.length
  for (let col = 0; col < n; col++) {
    let pivot = col
    for (let row = col + 1; row < n; row++)
      if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row
    if (Math.abs(a[pivot][col]) < 1e-12)
      throw new Error('采样分布退化，无法可靠拟合；请选取覆盖完整轨迹的数据')
    ;[a[pivot], a[col]] = [a[col], a[pivot]]
    const divisor = a[col][col]
    for (let j = col; j <= n; j++) a[col][j] /= divisor
    for (let row = 0; row < n; row++) {
      if (row === col) continue
      const factor = a[row][col]
      for (let j = col; j <= n; j++) a[row][j] -= factor * a[col][j]
    }
  }
  return a.map((row) => row[n])
}
export function fitShape(data: Float64Array, kind: FitResult['kind']): FitResult {
  const count = data.length / sampleStride
  if (count < (kind === 'circle' ? 3 : 5))
    throw new Error(kind === 'circle' ? '圆拟合至少需要 3 个有效点' : '椭圆拟合至少需要 5 个有效点')
  let mx = 0,
    my = 0
  for (let i = 0; i < count; i++) {
    mx += (data[i * sampleStride] - mx) / (i + 1)
    my += (data[i * sampleStride + 1] - my) / (i + 1)
  }
  let scale = 0
  for (let i = 0; i < count; i++)
    scale = Math.max(
      scale,
      Math.hypot(data[i * sampleStride] - mx, data[i * sampleStride + 1] - my)
    )
  if (!(scale > 0)) throw new Error('全部样本重合，无法拟合')
  const n = kind === 'circle' ? 3 : 5
  const matrix = Array.from({ length: n }, () => new Array<number>(n).fill(0)),
    rhs = new Array<number>(n).fill(0)
  for (let i = 0; i < count; i++) {
    const x = (data[i * sampleStride] - mx) / scale,
      y = (data[i * sampleStride + 1] - my) / scale
    const row = kind === 'circle' ? [x, y, 1] : [x * x, x * y, y * y, x, y]
    const target = kind === 'circle' ? x * x + y * y : 1
    for (let j = 0; j < n; j++) {
      rhs[j] += (row[j] * target) / count
      for (let k = 0; k < n; k++) matrix[j][k] += (row[j] * row[k]) / count
    }
  }
  const c = solve(matrix, rhs)
  let cx: number,
    cy: number,
    major: number,
    minor: number,
    angle = 0
  if (kind === 'circle') {
    cx = c[0] / 2
    cy = c[1] / 2
    major = Math.sqrt(c[2] + cx * cx + cy * cy)
    // Refine the algebraic initializer by geometric radial least squares.
    for (let iteration = 0; iteration < 8; iteration++) {
      const m = Array.from({ length: 3 }, () => [0, 0, 0]),
        b = [0, 0, 0]
      for (let i = 0; i < count; i++) {
        const dx = cx - (data[i * sampleStride] - mx) / scale,
          dy = cy - (data[i * sampleStride + 1] - my) / scale
        const radius = Math.hypot(dx, dy)
        if (!radius) continue
        const j = [dx / radius, dy / radius, -1],
          residual = radius - major
        for (let a = 0; a < 3; a++) {
          b[a] -= (j[a] * residual) / count
          for (let k = 0; k < 3; k++) m[a][k] += (j[a] * j[k]) / count
        }
      }
      const delta = solve(m, b)
      cx += delta[0]
      cy += delta[1]
      major += delta[2]
      if (Math.hypot(...delta) < 1e-10) break
    }
    minor = major
  } else {
    const [a, b, cc, d, e] = c
    const determinant = a * cc - (b * b) / 4
    if (!(determinant > 0) || a <= 0 || cc <= 0)
      throw new Error('数据不支持稳定的椭圆模型，请检查轨迹或选取完整周期')
    cx = ((b * e) / 2 - cc * d) / (2 * determinant)
    cy = ((b * d) / 2 - a * e) / (2 * determinant)
    const k = 1 + a * cx * cx + b * cx * cy + cc * cy * cy
    const spread = Math.hypot(a - cc, b)
    const small = (a + cc - spread) / 2,
      large = (a + cc + spread) / 2
    major = Math.sqrt(k / small)
    minor = Math.sqrt(k / large)
    angle = Math.abs(major - minor) < 1e-8 * major ? 0 : Math.atan2(b, a - cc) / 2 + Math.PI / 2
    angle = ((((angle + Math.PI / 2) % Math.PI) + Math.PI) % Math.PI) - Math.PI / 2
  }
  cx = mx + cx * scale
  cy = my + cy * scale
  major *= scale
  minor *= scale
  if (![cx, cy, major, minor].every(Number.isFinite) || minor <= 0)
    throw new Error('拟合未收敛到有效模型')
  const cos = Math.cos(angle),
    sin = Math.sin(angle),
    bins = new Uint8Array(72)
  let squared = 0,
    max = 0
  for (let i = 0; i < count; i++) {
    const dx = data[i * sampleStride] - cx,
      dy = data[i * sampleStride + 1] - cy
    const u = cos * dx + sin * dy,
      v = -sin * dx + cos * dy
    const norm = Math.hypot(u / major, v / minor)
    const residual = norm ? Math.hypot(u, v) * (1 - 1 / norm) : minor
    squared += (residual * residual) / count
    max = Math.max(max, Math.abs(residual))
    const phase = (Math.atan2(v / minor, u / major) + Math.PI * 2) % (Math.PI * 2)
    bins[Math.min(71, Math.floor((phase / (Math.PI * 2)) * 72))] = 1
  }
  const points = new Float64Array(514)
  for (let i = 0; i <= 256; i++) {
    const t = (i / 256) * Math.PI * 2,
      u = major * Math.cos(t),
      v = minor * Math.sin(t)
    points.set([cx + cos * u - sin * v, cy + sin * u + cos * v], i * 2)
  }
  return {
    kind,
    cx,
    cy,
    major,
    minor,
    angle: (angle * 180) / Math.PI,
    rms: Math.sqrt(squared),
    max,
    count,
    coverage: (bins.reduce((sum, value) => sum + value, 0) / bins.length) * 100,
    start: data[2],
    end: data[data.length - 3],
    points
  }
}
