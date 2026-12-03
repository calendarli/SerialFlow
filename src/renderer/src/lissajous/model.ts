import { parsePlotValues } from '../plot-data'

export type Wave = {
  ax: number
  ay: number
  fx: number
  fy: number
  phase: number
  ox: number
  oy: number
  duration: number
}
export const defaultWave: Wave = {
  ax: 1,
  ay: 1,
  fx: 1,
  fy: 1,
  phase: 90,
  ox: 0,
  oy: 0,
  duration: 1
}
export function normalizeWave(value: Partial<Wave> | null | undefined): Wave {
  const result = { ...defaultWave }
  for (const key of Object.keys(result) as (keyof Wave)[]) {
    const n = value?.[key]
    if (typeof n === 'number' && Number.isFinite(n))
      result[key] = key === 'duration' ? Math.max(0.000001, n) : n
  }
  return result
}
export function presetWave(preset: string): Wave {
  return {
    ...defaultWave,
    ...(preset === 'line'
      ? { phase: 0 }
      : preset === 'ellipse'
        ? { ay: 0.6 }
        : preset === 'lobes'
          ? { fy: 2, phase: 0 }
          : {})
  }
}
export function wavePoint(wave: Wave, time: number): [number, number] {
  return [
    wave.ox + wave.ax * Math.sin(2 * Math.PI * wave.fx * time),
    wave.oy + wave.ay * Math.sin(2 * Math.PI * wave.fy * time + (wave.phase * Math.PI) / 180)
  ]
}

type Box = { xmin: number; xmax: number; ymin: number; ymax: number }
type Node = Box & { indices?: number[]; left?: Node; right?: Node }
function segmentDistance(x: number, y: number, points: Float64Array, i: number): number {
  const ax = points[i * 2],
    ay = points[i * 2 + 1]
  const dx = points[i * 2 + 2] - ax,
    dy = points[i * 2 + 3] - ay
  const length = dx * dx + dy * dy
  const t = length ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length)) : 0
  return (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2
}
function boxDistance(x: number, y: number, box: Box): number {
  return Math.max(box.xmin - x, 0, x - box.xmax) ** 2 + Math.max(box.ymin - y, 0, y - box.ymax) ** 2
}

// The hierarchy makes closest-segment queries independent of a full reference scan.
export class ReferenceCurve {
  readonly points: Float64Array
  readonly bounds: Box
  readonly approximation: number
  readonly circle: boolean
  private root: Node
  constructor(readonly wave: Wave) {
    const cycles = Math.max(Math.abs(wave.fx), Math.abs(wave.fy)) * wave.duration
    const count = Math.min(8192, Math.max(512, Math.ceil(cycles * 128)))
    this.points = new Float64Array((count + 1) * 2)
    for (let i = 0; i <= count; i++)
      this.points.set(wavePoint(wave, (i / count) * wave.duration), i * 2)
    const boxes: Box[] = Array.from({ length: count }, (_, i) => ({
      xmin: Math.min(this.points[i * 2], this.points[i * 2 + 2]),
      xmax: Math.max(this.points[i * 2], this.points[i * 2 + 2]),
      ymin: Math.min(this.points[i * 2 + 1], this.points[i * 2 + 3]),
      ymax: Math.max(this.points[i * 2 + 1], this.points[i * 2 + 3])
    }))
    const build = (indices: number[]): Node => {
      const node: Node = { xmin: Infinity, xmax: -Infinity, ymin: Infinity, ymax: -Infinity }
      for (const i of indices) {
        node.xmin = Math.min(node.xmin, boxes[i].xmin)
        node.xmax = Math.max(node.xmax, boxes[i].xmax)
        node.ymin = Math.min(node.ymin, boxes[i].ymin)
        node.ymax = Math.max(node.ymax, boxes[i].ymax)
      }
      if (indices.length <= 8) node.indices = indices
      else {
        const axis = node.xmax - node.xmin >= node.ymax - node.ymin ? 'x' : 'y'
        indices.sort((a, b) =>
          axis === 'x'
            ? boxes[a].xmin + boxes[a].xmax - boxes[b].xmin - boxes[b].xmax
            : boxes[a].ymin + boxes[a].ymax - boxes[b].ymin - boxes[b].ymax
        )
        const mid = indices.length >> 1
        node.left = build(indices.slice(0, mid))
        node.right = build(indices.slice(mid))
      }
      return node
    }
    this.root = build(boxes.map((_, i) => i))
    this.bounds = {
      xmin: this.root.xmin,
      xmax: this.root.xmax,
      ymin: this.root.ymin,
      ymax: this.root.ymax
    }
    this.circle =
      wave.ax !== 0 &&
      Math.abs(wave.ax) === Math.abs(wave.ay) &&
      Math.abs(wave.fx) === Math.abs(wave.fy) &&
      Math.abs(Math.abs(wave.phase % 180) - 90) < 1e-10 &&
      wave.duration * Math.abs(wave.fx) >= 1
    this.approximation = this.circle
      ? 0
      : (Math.hypot(
          wave.ax * (2 * Math.PI * wave.fx) ** 2,
          wave.ay * (2 * Math.PI * wave.fy) ** 2
        ) *
          (wave.duration / count) ** 2) /
        8
  }
  distance(x: number, y: number): number {
    if (this.circle)
      return Math.abs(Math.hypot(x - this.wave.ox, y - this.wave.oy) - Math.abs(this.wave.ax))
    let best = Infinity
    const visit = (node: Node): void => {
      if (boxDistance(x, y, node) > best) return
      if (node.indices) {
        for (const i of node.indices) best = Math.min(best, segmentDistance(x, y, this.points, i))
      } else {
        const left = node.left!,
          right = node.right!
        if (boxDistance(x, y, left) < boxDistance(x, y, right)) {
          visit(left)
          visit(right)
        } else {
          visit(right)
          visit(left)
        }
      }
    }
    visit(this.root)
    return Math.sqrt(best)
  }
}

export type Sample = { x: number; y: number; t: number; gap: boolean; distance: number }
export type Overview = {
  count: number
  seconds: number
  rate: number
  mean: number
  rms: number
  max: number
  within: number
  xmin: number
  xmax: number
  ymin: number
  ymax: number
  invalid: number
  dropped: number
  latest: string
  approximation: number
}
// Bounded monotonic queues retain exact extrema while old raw samples leave the window.
class Extrema {
  private ids: Float64Array
  private values: Float64Array
  private head = 0
  private size = 0
  constructor(
    capacity: number,
    private maximum: boolean
  ) {
    this.ids = new Float64Array(capacity)
    this.values = new Float64Array(capacity)
  }
  push(id: number, value: number): void {
    const capacity = this.ids.length
    while (this.size) {
      const end = (this.head + this.size - 1) % capacity
      if (this.maximum ? this.values[end] > value : this.values[end] < value) break
      this.size--
    }
    const end = (this.head + this.size) % capacity
    this.ids[end] = id
    this.values[end] = value
    this.size++
  }
  expire(id: number): void {
    while (this.size && this.ids[this.head] <= id) {
      this.head = (this.head + 1) % this.ids.length
      this.size--
    }
  }
  get value(): number {
    return this.size ? this.values[this.head] : 0
  }
}
export class XYBuffer {
  private data: Float64Array
  private head = 0
  length = 0
  private nextId = 0
  private sum = 0
  private squareSum = 0
  private within = 0
  private extrema: Extrema[]
  get firstId(): number {
    return this.nextId - this.length + 1
  }
  snapshot(): Float64Array {
    const result = new Float64Array(this.length * 5)
    const first = Math.min(this.length, this.capacity - this.head)
    result.set(this.data.subarray(this.head * 5, (this.head + first) * 5))
    if (first < this.length) result.set(this.data.subarray(0, (this.length - first) * 5), first * 5)
    return result
  }
  constructor(
    readonly capacity: number,
    readonly tolerance: number
  ) {
    this.data = new Float64Array(capacity * 5)
    this.extrema = [false, true, false, true, true].map((max) => new Extrema(capacity, max))
  }
  at(i: number): Sample {
    const offset = ((this.head + i) % this.capacity) * 5
    return {
      x: this.data[offset],
      y: this.data[offset + 1],
      t: this.data[offset + 2],
      gap: this.data[offset + 3] === 1,
      distance: this.data[offset + 4]
    }
  }
  private remove(): void {
    const sample = this.at(0)
    this.sum -= sample.distance
    this.squareSum -= sample.distance ** 2
    if (sample.distance <= this.tolerance) this.within--
    const id = this.nextId - this.length + 1
    for (const queue of this.extrema) queue.expire(id)
    this.head = (this.head + 1) % this.capacity
    this.length--
  }
  trim(before: number): void {
    while (this.length && this.at(0).t < before) this.remove()
  }
  push(sample: Sample): void {
    if (this.length === this.capacity) this.remove()
    const offset = ((this.head + this.length) % this.capacity) * 5
    this.data.set([sample.x, sample.y, sample.t, sample.gap ? 1 : 0, sample.distance], offset)
    this.length++
    this.nextId++
    this.sum += sample.distance
    this.squareSum += sample.distance ** 2
    if (sample.distance <= this.tolerance) this.within++
    const values = [sample.x, sample.x, sample.y, sample.y, sample.distance]
    this.extrema.forEach((queue, i) => queue.push(this.nextId, values[i]))
  }
  overview(): Omit<Overview, 'invalid' | 'dropped' | 'latest' | 'approximation'> {
    const seconds = this.length > 1 ? Math.max(0, this.at(this.length - 1).t - this.at(0).t) : 0
    return {
      count: this.length,
      seconds,
      rate: seconds ? (this.length - 1) / seconds : 0,
      mean: this.length ? Math.max(0, this.sum / this.length) : 0,
      rms: this.length ? Math.sqrt(Math.max(0, this.squareSum / this.length)) : 0,
      max: this.extrema[4].value,
      within: this.length ? this.within / this.length : 0,
      xmin: this.extrema[0].value,
      xmax: this.extrema[1].value,
      ymin: this.extrema[2].value,
      ymax: this.extrema[3].value
    }
  }
  // Uniform temporal buckets preserve order; never apply time-plot min/max reduction to XY.
  display(limit = 12000): Float64Array {
    const stride = Math.max(1, Math.ceil(this.length / limit))
    const result: number[] = []
    let gap = true
    for (let i = 0; i < this.length; i++) {
      const point = this.at(i)
      gap ||= point.gap
      if (i % stride !== 0 && i !== this.length - 1) continue
      result.push(point.x, point.y, gap ? 1 : 0, point.distance > this.tolerance ? 1 : 0)
      gap = false
    }
    return Float64Array.from(result)
  }
}

export type ReceiveOptions = {
  mode: 'delimiter' | 'chunk'
  delimiter: string
  x: string
  y: string
  clock: 'receive' | 'period' | 'device'
  rate: number
  timeField: string
  timeScale: number
  gx: number
  gy: number
  bx: number
  by: number
}
export const defaultReceive: ReceiveOptions = {
  mode: 'delimiter',
  delimiter: '\\n',
  x: 'X',
  y: 'Y',
  clock: 'receive',
  rate: 1000,
  timeField: 't',
  timeScale: 0.001,
  gx: 1,
  gy: 1,
  bx: 0,
  by: 0
}
// One decoder per selected source, with bounded partial-frame memory and resync after overflow.
export class XYReceiver {
  private decoder = new TextDecoder()
  private pending = ''
  private discarding = false
  private count = 0
  private lastTime: number | undefined
  private epoch = 0
  private gap = true
  invalid = 0
  latest = ''
  constructor(readonly options: ReceiveOptions) {}
  reset(discardPartial = false): void {
    this.decoder = new TextDecoder()
    this.pending = ''
    this.discarding = discardPartial
    this.lastTime = undefined
    this.count = 0
    this.epoch = 0
    this.gap = true
  }
  push(
    chunk: Uint8Array,
    received: number,
    emit: (x: number, y: number, t: number, gap: boolean) => void
  ): void {
    const text = this.decoder.decode(chunk, { stream: true })
    const delimiter =
      this.options.delimiter.replace(/\\r/g, '\r').replace(/\\n/g, '\n').replace(/\\t/g, '\t') ||
      '\n'
    const frame = (source: string): void => {
      if (!source.trim()) return
      this.latest = source.slice(0, 160)
      const values = parsePlotValues(source)
      const rawX = values?.[this.options.x],
        rawY = values?.[this.options.y]
      const x = rawX === undefined ? NaN : rawX * this.options.gx + this.options.bx
      const y = rawY === undefined ? NaN : rawY * this.options.gy + this.options.by
      let t = this.options.clock === 'period' ? this.count / this.options.rate : received
      this.count++
      if (this.options.clock === 'device')
        t = (values?.[this.options.timeField] ?? NaN) * this.options.timeScale
      if (![x, y, t].every(Number.isFinite)) {
        this.invalid++
        this.gap = true
        return
      }
      if (this.lastTime !== undefined && t + this.epoch < this.lastTime) {
        this.epoch = this.lastTime - t
        this.gap = true
      }
      t += this.epoch
      this.lastTime = t
      emit(x, y, t, this.gap)
      this.gap = false
    }
    if (this.options.mode === 'chunk') {
      if (text.length > 65536) {
        this.invalid++
        this.gap = true
        return
      }
      frame(text)
      return
    }
    this.pending += text
    let start = 0,
      end: number
    while ((end = this.pending.indexOf(delimiter, start)) >= 0) {
      if (!this.discarding && end - start <= 65536) frame(this.pending.slice(start, end))
      else {
        if (!this.discarding) this.invalid++
        this.gap = true
      }
      this.discarding = false
      start = end + delimiter.length
    }
    this.pending = this.pending.slice(start)
    if (this.pending.length > 65536) {
      if (!this.discarding) this.invalid++
      this.discarding = true
      this.pending = this.pending.slice(-(delimiter.length - 1 || 1))
      this.gap = true
    }
  }
}

export type XYSettings = {
  source: 'serial' | 'simulation'
  port: string
  receive: ReceiveOptions
  simulation: Wave
  reference: Wave
  tolerance: number
  capacity: number
  windowSeconds: number
  sampleRate: number
}
export const defaultSettings: XYSettings = {
  source: 'simulation',
  port: '',
  receive: defaultReceive,
  simulation: defaultWave,
  reference: defaultWave,
  tolerance: 0.05,
  capacity: 100000,
  windowSeconds: 3,
  sampleRate: 2000
}
export function normalizeSettings(value?: Partial<XYSettings> | null): XYSettings {
  const finite = (n: unknown, fallback: number, min: number, max: number): number =>
    typeof n === 'number' && Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback
  const r = value?.receive
  return {
    source: value?.source === 'serial' ? 'serial' : 'simulation',
    port: typeof value?.port === 'string' ? value.port.slice(0, 1024) : '',
    simulation: normalizeWave(value?.simulation),
    reference: normalizeWave(value?.reference),
    tolerance: finite(value?.tolerance, 0.05, 0, 1000000),
    capacity: Math.round(finite(value?.capacity, 100000, 100, 1000000)),
    windowSeconds: finite(value?.windowSeconds, 3, 0, 1000000000),
    sampleRate: finite(value?.sampleRate, 2000, 1, 200000),
    receive: {
      mode: r?.mode === 'chunk' ? 'chunk' : 'delimiter',
      delimiter: typeof r?.delimiter === 'string' ? r.delimiter.slice(0, 32) : '\\n',
      x: typeof r?.x === 'string' ? r.x.slice(0, 128) : 'X',
      y: typeof r?.y === 'string' ? r.y.slice(0, 128) : 'Y',
      clock: r?.clock === 'period' || r?.clock === 'device' ? r.clock : 'receive',
      rate: finite(r?.rate, 1000, 0.001, 1000000),
      timeField: typeof r?.timeField === 'string' ? r.timeField.slice(0, 128) : 't',
      timeScale: finite(r?.timeScale, 0.001, 1e-9, 1000000),
      gx: finite(r?.gx, 1, -1000000, 1000000),
      gy: finite(r?.gy, 1, -1000000, 1000000),
      bx: finite(r?.bx, 0, -1000000, 1000000),
      by: finite(r?.by, 0, -1000000, 1000000)
    }
  }
}
