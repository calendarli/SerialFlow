import { describe, expect, test } from 'bun:test'
import {
  ReferenceCurve,
  XYBuffer,
  XYReceiver,
  defaultWave,
  defaultReceive,
  normalizeSettings,
  normalizeWave,
  presetWave,
  wavePoint,
  type Sample
} from '../src/renderer/src/lissajous/model'
import { XYSimulator } from '../src/renderer/src/lissajous/simulator'

describe('live simulation parameter edits', () => {
  test('fast retargeting eases the first sample and converges without restarting the clock', () => {
    const simulator = new XYSimulator(defaultWave)
    for (let i = 0; i < 1000; i++) simulator.next(2000)
    simulator.update({ ...defaultWave, ay: 20 })
    const first = simulator.next(2000)
    expect(Math.abs(first[1])).toBeLessThan(1.001)
    for (let i = 0; i < 150; i++) simulator.next(2000)
    simulator.update({ ...defaultWave, ay: 0.6, phase: -90 })
    let previous = simulator.next(2000)
    let maxStep = 0
    for (let i = 0; i < 3000; i++) {
      const next = simulator.next(2000)
      maxStep = Math.max(maxStep, Math.hypot(next[0] - previous[0], next[1] - previous[1]))
      previous = next
    }
    expect(maxStep).toBeLessThan(0.1)
    expect(simulator.time).toBeGreaterThan(2)
    expect(Math.abs(previous[1])).toBeLessThanOrEqual(0.6001)
  })
  test('phase wrap follows the short arc instead of sweeping through 180 degrees', () => {
    const simulator = new XYSimulator({ ...defaultWave, fx: 0, fy: 0, phase: 179 })
    simulator.update({ ...defaultWave, fx: 0, fy: 0, phase: -179 })
    for (let i = 0; i < 1000; i++) {
      expect(Math.abs(simulator.next(2000)[1])).toBeLessThan(0.018)
    }
  })
  test('reversing a phase edit immediately does not accumulate a whole revolution', () => {
    const wave = { ...defaultWave, fx: 0, fy: 0 }
    const simulator = new XYSimulator(wave)
    simulator.update({ ...wave, phase: -90 })
    simulator.next(2000)
    simulator.update(wave)
    for (let i = 0; i < 2000; i++) expect(simulator.next(2000)[1]).toBeGreaterThan(0.99)
  })
  test('frequency changes preserve phase and time; amplitude and phase edits transition smoothly', () => {
    const simulator = new XYSimulator(defaultWave)
    let previous = simulator.next(1000)
    for (let i = 1; i < 126; i++) previous = simulator.next(1000)
    const time = simulator.time
    simulator.update({ ...defaultWave, fx: 17, fy: 13, ax: 2, phase: 180 })
    const next = simulator.next(1000)
    expect(next[2]).toBeCloseTo(time, 12)
    expect(Math.abs(next[0] - previous[0])).toBeLessThan(0.04)
    expect(Math.abs(next[1] - previous[1])).toBeLessThan(0.05)
    expect(simulator.time).toBeGreaterThan(time)
  })
  test('fixed-rate oscillator stays on the ideal circle; skipping advances logical time', () => {
    const simulator = new XYSimulator(defaultWave)
    for (let i = 0; i < 10000; i++) {
      const [x, y] = simulator.next(50000)
      if (i % 100 === 0) expect(Math.hypot(x, y)).toBeCloseTo(1, 12)
    }
    simulator.skip(0.5)
    expect(simulator.time).toBeCloseTo(0.7, 10)
  })
})

describe('Lissajous references', () => {
  test('four editable presets and unrestricted finite engineering parameters', () => {
    expect(presetWave('line').phase).toBe(0)
    expect(presetWave('circle').phase).toBe(90)
    expect(presetWave('ellipse').ay).toBe(0.6)
    expect(presetWave('lobes').fy).toBe(2)
    expect(normalizeWave({ phase: 720, fx: 25000, ax: 2000000 })).toMatchObject({
      phase: 720,
      fx: 25000,
      ax: 2000000
    })
    expect(normalizeWave({ fx: NaN }).fx).toBe(1)
    expect(normalizeSettings({ capacity: 1000000 }).capacity).toBe(1000000)
  })
  test('circle distances are analytical, include bias and signed amplitudes', () => {
    const reference = new ReferenceCurve({ ...defaultWave, ax: -2, ay: 2, ox: 10, oy: -3 })
    expect(reference.circle).toBe(true)
    expect(reference.distance(12.25, -3)).toBeCloseTo(0.25, 12)
    expect(reference.distance(10, -3)).toBe(2)
    expect(reference.approximation).toBe(0)
  })
  test('partial periods are open references, not a full analytical circle', () => {
    const reference = new ReferenceCurve({ ...defaultWave, duration: 0.25 })
    expect(reference.circle).toBe(false)
    expect(reference.distance(-1, 0)).toBeGreaterThan(1)
    expect(reference.bounds).not.toHaveProperty('left')
  })
  test('arbitrary curves find the nearest segment, including crossing lobes', () => {
    const reference = new ReferenceCurve({
      ...presetWave('lobes'),
      ox: 0.12,
      phase: 31,
      duration: 0.75
    })
    const brute = (x: number, y: number): number => {
      let min = Infinity
      const p = reference.points
      for (let i = 0; i < p.length - 2; i += 2) {
        const dx = p[i + 2] - p[i],
          dy = p[i + 3] - p[i + 1]
        const length = dx * dx + dy * dy
        const t = length
          ? Math.max(0, Math.min(1, ((x - p[i]) * dx + (y - p[i + 1]) * dy) / length))
          : 0
        min = Math.min(min, Math.hypot(x - p[i] - t * dx, y - p[i + 1] - t * dy))
      }
      return min
    }
    for (let i = 0; i < 70; i++) {
      const x = Math.sin(i * 13) * 2,
        y = Math.cos(i * 7) * 2
      expect(reference.distance(x, y)).toBeCloseTo(brute(x, y), 10)
    }
    const [x, y] = wavePoint(reference.wave, 0.3267)
    expect(reference.distance(x, y)).toBeLessThanOrEqual(reference.approximation)
  })
})

describe('raw rolling XY statistics', () => {
  const sample = (x: number, t = x): Sample => ({ x, y: -x, t, gap: false, distance: x / 10 })
  test('evicts old extrema, sums and tolerance counts exactly at capacity', () => {
    const buffer = new XYBuffer(3, 0.25)
    for (let i = 1; i <= 4; i++) buffer.push(sample(i))
    expect(buffer.overview()).toMatchObject({
      count: 3,
      seconds: 2,
      xmin: 2,
      xmax: 4,
      ymin: -4,
      ymax: -2,
      max: 0.4
    })
    expect(buffer.overview().mean).toBeCloseTo(0.3, 12)
    expect(buffer.overview().rms).toBeCloseTo(Math.sqrt(0.29 / 3), 12)
    expect(buffer.overview().within).toBeCloseTo(1 / 3, 12)
    buffer.trim(4)
    expect(buffer.overview()).toMatchObject({ count: 1, xmin: 4, xmax: 4, within: 0 })
    buffer.trim(5)
    expect(buffer.overview()).toMatchObject({ count: 0, mean: 0, max: 0 })
  })
  test('display reduction preserves gaps; statistics include unsampled peaks', () => {
    const buffer = new XYBuffer(100, 0.2)
    for (let i = 0; i < 100; i++) buffer.push({ ...sample(i === 51 ? 1000 : 1, i), gap: i === 51 })
    expect(buffer.overview().xmax).toBe(1000)
    const display = buffer.display(10)
    expect(display.length).toBeLessThanOrEqual(44)
    expect(display[6 * 4 + 2]).toBe(1)
    expect(buffer.overview().count).toBe(100)
  })
  test('long rolling windows match a raw scan after many ring wraps', () => {
    const buffer = new XYBuffer(137, 0.5)
    const raw: Sample[] = []
    for (let i = 0; i < 10000; i++) {
      const p = {
        x: Math.sin(i),
        y: Math.cos(i),
        t: i * 0.01,
        gap: false,
        distance: Math.abs(Math.sin(i / 3))
      }
      buffer.push(p)
      raw.push(p)
      while (raw.length > 137) raw.shift()
      if (i % 31 === 0) {
        buffer.trim(p.t - 0.9)
        while (raw.length && raw[0].t < p.t - 0.9) raw.shift()
      }
    }
    const stats = buffer.overview()
    expect(stats.mean).toBeCloseTo(raw.reduce((s, p) => s + p.distance, 0) / raw.length, 10)
    expect(stats.xmin).toBe(Math.min(...raw.map((p) => p.x)))
    expect(stats.max).toBe(Math.max(...raw.map((p) => p.distance)))
    expect(stats.within).toBe(raw.filter((p) => p.distance <= 0.5).length / raw.length)
  })
})

describe('independent XY serial framing and pairing', () => {
  const bytes = (s: string): Uint8Array => new TextEncoder().encode(s)
  test('split/coalesced frames pair same-frame fields; invalid frames break lines', () => {
    const receiver = new XYReceiver(defaultReceive)
    const points: number[][] = []
    const emit = (x: number, y: number, t: number, gap: boolean): void => {
      points.push([x, y, t, Number(gap)])
    }
    receiver.push(bytes('X=1,Y='), 1, emit)
    receiver.push(bytes('2\nX=3\nX=4,Y=5\n'), 2, emit)
    expect(points).toEqual([
      [1, 2, 2, 1],
      [4, 5, 2, 1]
    ])
    expect(receiver.invalid).toBe(1)
  })
  test('CSV mapping, transformation, fixed sample clocks and invalid time fields', () => {
    const receiver = new XYReceiver({
      ...defaultReceive,
      x: 'CH1',
      y: 'CH2',
      clock: 'period',
      rate: 10,
      gx: 2,
      by: -1
    })
    const times: number[][] = []
    receiver.push(bytes('1,2\n3,4\n'), 1000, (x, y, t) => times.push([x, y, t]))
    expect(times).toEqual([
      [2, 1, 0],
      [6, 3, 0.1]
    ])
    const device = new XYReceiver({ ...defaultReceive, clock: 'device' })
    device.push(bytes('X=1,Y=2\n'), 0, () => {
      throw new Error('Missing device time must not fabricate a timestamp')
    })
    expect(device.invalid).toBe(1)
  })
  test('UTF-8 fields and custom CRLF delimiter survive byte splits', () => {
    const receiver = new XYReceiver({ ...defaultReceive, delimiter: '\\r\\n', x: '横', y: '纵' })
    const frame = bytes('横=1,纵=2\r\n')
    const points: number[][] = []
    for (const byte of frame) receiver.push(Uint8Array.of(byte), 1, (x, y) => points.push([x, y]))
    expect(points).toEqual([[1, 2]])
  })
  test('device time rewind and disconnect produce gaps without joining sessions', () => {
    const receiver = new XYReceiver({ ...defaultReceive, clock: 'device', timeScale: 1 })
    const points: number[][] = []
    const emit = (x: number, _y: number, t: number, gap: boolean): void => {
      points.push([x, t, Number(gap)])
    }
    receiver.push(bytes('X=1,Y=0,t=10\nX=2,Y=0,t=1\nX=3,Y=0,t=2\n'), 0, emit)
    expect(points).toEqual([
      [1, 10, 1],
      [2, 10, 1],
      [3, 11, 0]
    ])
    receiver.push(bytes('X=9,'), 0, emit)
    receiver.reset()
    receiver.push(bytes('X=4,Y=0,t=3\n'), 0, emit)
    expect(points.at(-1)).toEqual([4, 3, 1])
  })
  test('oversized and dropped partial frames resynchronize at the next delimiter', () => {
    const receiver = new XYReceiver(defaultReceive)
    const values: number[] = []
    const emit = (x: number): void => {
      values.push(x)
    }
    receiver.push(bytes('a'.repeat(70000)), 0, emit)
    receiver.push(bytes('X=8,Y=9\nX=1,Y=2\n'), 0, emit)
    expect(values).toEqual([1])
    expect(receiver.invalid).toBe(1)
    receiver.reset(true)
    receiver.push(bytes('X=7,Y=8\nX=3,Y=4\n'), 0, emit)
    expect(values).toEqual([1, 3])
  })
})
