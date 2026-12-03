import { describe, expect, test } from 'bun:test'
import {
  DeviationTrigger,
  errorTrend,
  fitShape,
  nearestSample,
  type Session
} from '../src/renderer/src/lissajous/analysis'
import { defaultSettings, type Sample } from '../src/renderer/src/lissajous/model'
import { indexAtTime, parseSession, sessionText } from '../src/renderer/src/lissajous/session'
import { XYWorkspace } from '../src/renderer/src/lissajous/workspace'

function ellipse(cx = 3, cy = -2, a = 2, b = 0.6, degrees = 32, count = 2000): Float64Array {
  const data = new Float64Array(count * 5),
    angle = (degrees * Math.PI) / 180
  for (let i = 0; i < count; i++) {
    const t = (i / count) * Math.PI * 2,
      u = a * Math.cos(t),
      v = b * Math.sin(t)
    data.set(
      [
        cx + Math.cos(angle) * u - Math.sin(angle) * v,
        cy + Math.sin(angle) * u + Math.cos(angle) * v,
        i / 1000,
        Number(i === 0),
        0.01
      ],
      i * 5
    )
  }
  return data
}
const point = (t: number, distance = 0, gap = false): Sample => ({
  x: Math.sin(t),
  y: Math.cos(t),
  t,
  distance,
  gap
})
describe('circle and ellipse raw-sample fitting', () => {
  test('recovers translated and rotated ellipse geometry from all samples', () => {
    const result = fitShape(ellipse(), 'ellipse')
    expect(result.cx).toBeCloseTo(3, 9)
    expect(result.cy).toBeCloseTo(-2, 9)
    expect(result.major).toBeCloseTo(2, 9)
    expect(result.minor).toBeCloseTo(0.6, 9)
    expect(result.angle).toBeCloseTo(32, 8)
    expect(result.rms).toBeLessThan(1e-10)
    expect(result.count).toBe(2000)
    expect(result.coverage).toBe(100)
  })
  test('circle fitting handles large offsets and tiny radii through normalization', () => {
    const result = fitShape(ellipse(1e6, -2e6, 0.01, 0.01, 0), 'circle')
    expect(result.cx).toBeCloseTo(1e6, 7)
    expect(result.cy).toBeCloseTo(-2e6, 7)
    expect(result.major).toBeCloseTo(0.01, 8)
    expect(result.rms).toBeLessThan(1e-8)
  })
  test('rejects insufficient and collinear data rather than inventing a fit', () => {
    expect(() => fitShape(new Float64Array(5), 'circle')).toThrow()
    const data = new Float64Array(100)
    for (let i = 0; i < 20; i++) data.set([i, i * 2, i, 0, 0], i * 5)
    expect(() => fitShape(data, 'ellipse')).toThrow()
    expect(() => fitShape(data, 'circle')).toThrow()
  })
})
test('error trend preserves an isolated raw peak', () => {
  const data = ellipse(0, 0, 1, 1, 0, 10000)
  data[4321 * 5 + 4] = 17
  const trend = errorTrend(data, 100)
  expect(trend.length).toBeLessThanOrEqual(100 * 4 * 3)
  expect(Array.from(trend).filter((_, i) => i % 3 === 1)).toContain(17)
})
test('XY cursor selects original points in screen space', () => {
  const data = Float64Array.from([1, 2, 5, 1, 0.3, 9, 8, 6, 0, 0.4])
  const cursor = nearestSample(data, 101, 111, 180, {
    left: 10,
    top: 0,
    width: 1000,
    height: 1000,
    xmin: 0,
    xmax: 10,
    ymin: 0,
    ymax: 10
  })
  expect(cursor).toMatchObject({ id: 101, x: 1, y: 2, t: 5, distance: 0.3, expired: false })
})
describe('one-shot deviation capture', () => {
  test('keeps pre/post samples, honors sustained exceedance and completes once', () => {
    const trigger = new DeviationTrigger({
      threshold: 0.1,
      holdMs: 100,
      before: 0.2,
      after: 0.2,
      capacity: 100
    })
    let fired = 0
    for (let i = 0; i < 100; i++) if (trigger.push(point(i / 100, i >= 40 ? 0.2 : 0))) fired++
    expect(fired).toBe(1)
    expect(trigger.status).toBe('complete')
    expect(trigger.time).toBeCloseTo(0.5, 10)
    const data = trigger.snapshot()
    expect(data[2]).toBeCloseTo(0.3, 10)
    expect(data[data.length - 3]).toBeCloseTo(0.7, 10)
  })
  test('invalid/disconnect gaps restart hold duration; capacity is explicit', () => {
    const trigger = new DeviationTrigger({
      threshold: 0.1,
      holdMs: 100,
      before: 0,
      after: 1,
      capacity: 3
    })
    trigger.push(point(0, 1))
    trigger.push(point(0.09, 1, true))
    trigger.push(point(0.11, 1))
    expect(trigger.status).toBe('armed')
    trigger.push(point(0.2, 1))
    trigger.push(point(0.21, 1))
    trigger.push(point(0.22, 1))
    expect(trigger.status).toBe('complete')
    expect(trigger.truncated).toBe(true)
  })
  test('a wrapped prehistory still covers the requested interval', () => {
    const trigger = new DeviationTrigger({
      threshold: 0.1,
      holdMs: 0,
      before: 0.2,
      after: 0.1,
      capacity: 40
    })
    for (let i = 0; i <= 110; i++) trigger.push(point(i / 100, i >= 100 ? 1 : 0))
    expect(trigger.status).toBe('complete')
    expect(trigger.truncated).toBe(false)
    expect(trigger.snapshot()[2]).toBeCloseTo(0.8, 10)
  })
})
describe('recordings and replay', () => {
  test('JSON and CSV round trips preserve full precision, breaks and settings', () => {
    const original: Session = {
      version: 1,
      name: 'QA',
      createdAt: '2026-12-03',
      settings: defaultSettings,
      data: ellipse()
    }
    for (const format of ['json', 'csv'] as const) {
      const restored = parseSession(sessionText(original, format), 'restored')
      expect(Array.from(restored.data)).toEqual(Array.from(original.data))
      expect(restored.settings.reference).toEqual(original.settings.reference)
    }
    expect(() => parseSession('{"version":1,"data":[1,2,"bad",0,0]}', 'bad')).toThrow()
    expect(() => parseSession('time,x,y\n2,1,2\n1,3,4', 'bad')).toThrow()
  })
  test('recording is independent of the rolling display cache and stops at its limit', () => {
    const workspace = new XYWorkspace({ ...defaultSettings, capacity: 100, windowSeconds: 0.1 })
    workspace.record(true, 200)
    for (let i = 0; i < 300; i++) workspace.push(point(i / 100))
    expect(workspace.buffer.length).toBeLessThan(20)
    expect(workspace.state()).toMatchObject({ recording: false, recordFull: true, recorded: 200 })
    expect(workspace.snapshot('recording').data.length).toBe(1000)
  })
  test('freeze keeps recording and a configuration reset preserves the recorded raw points', () => {
    const workspace = new XYWorkspace({ ...defaultSettings, capacity: 10, windowSeconds: 0 })
    workspace.push(point(0))
    workspace.setFrozen(true)
    workspace.record(true, 100)
    for (let i = 1; i <= 30; i++) workspace.push(point(i))
    expect(workspace.snapshot('view').data.length / 5).toBe(1)
    expect(workspace.snapshot('recording').data.length / 5).toBe(30)
    workspace.reset({ ...defaultSettings, tolerance: 0.2 })
    expect(workspace.state().recording).toBe(false)
    expect(workspace.snapshot('recording').settings.tolerance).toBe(defaultSettings.tolerance)
    expect(workspace.snapshot('recording').data[2]).toBe(1)
  })
  test('completed captures survive configuration changes while incomplete captures are cancelled', () => {
    const workspace = new XYWorkspace(defaultSettings)
    workspace.arm({ threshold: 0.1, holdMs: 0, before: 0, after: 0, capacity: 100 })
    workspace.push(point(0, 1))
    expect(workspace.state().trigger.status).toBe('complete')
    workspace.reset({ ...defaultSettings, tolerance: 0.2 })
    expect(workspace.snapshot('capture').settings.tolerance).toBe(defaultSettings.tolerance)
    expect(workspace.snapshot('capture').trigger?.at).toBe(0)
    workspace.arm({ threshold: 0.1, holdMs: 0, before: 1, after: 1, capacity: 100 })
    workspace.push(point(0, 1))
    workspace.reset(defaultSettings)
    expect(workspace.state().trigger.status).toBe('off')
    expect(() => workspace.snapshot('capture')).toThrow()
  })
  test('seek, single-step and speed play raw data; live resume restores settings', () => {
    const workspace = new XYWorkspace({ ...defaultSettings, windowSeconds: 0 })
    workspace.load({
      version: 1,
      name: 'Replay',
      createdAt: '',
      settings: { ...defaultSettings, windowSeconds: 0 },
      data: ellipse()
    })
    workspace.playback('seek', 100)
    workspace.playback('step', 1)
    expect(workspace.state().playback?.index).toBe(101)
    workspace.playback('speed', 2, 0)
    workspace.playback('play', 0, 0)
    workspace.advance(200)
    expect(workspace.state().playback?.index).toBeGreaterThanOrEqual(500)
    workspace.playback('live')
    expect(workspace.state().mode).toBe('live')
    expect(indexAtTime(ellipse(), 0.5)).toBe(500)
  })
  test('cursor IDs expire on rollover and a frozen snapshot retains original samples', () => {
    const workspace = new XYWorkspace({ ...defaultSettings, capacity: 3, windowSeconds: 0 })
    for (let i = 0; i < 3; i++) workspace.push({ ...point(i), x: i, y: i })
    workspace.pick('a', 0, 100, {
      left: 0,
      top: 0,
      width: 100,
      height: 100,
      xmin: 0,
      xmax: 3,
      ymin: 0,
      ymax: 3
    })
    workspace.setFrozen(true)
    for (let i = 3; i < 8; i++) workspace.push(point(i))
    expect(workspace.state().cursors.a?.expired).toBe(false)
    workspace.setFrozen(false)
    expect(workspace.state().cursors.a?.expired).toBe(true)
  })
})
