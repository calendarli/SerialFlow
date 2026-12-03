import { ReferenceCurve, defaultSettings, normalizeSettings, wavePoint } from '../lissajous/model'
import { drawXY, defaultView, type XYFrame } from '../lissajous/render'
import type { XYRequest, XYResponse } from '../lissajous/protocol'
import { XYSimulator } from '../lissajous/simulator'
import { XYWorkspace } from '../lissajous/workspace'
import { displaySamples, errorTrend, packedOverview } from '../lissajous/analysis'
import { XYReceiver } from '../lissajous/model'
import { formatDecimalValue } from '../plot-display'

const scope = self as unknown as {
  postMessage: (message: XYResponse, transfer?: Transferable[]) => void
  onmessage: (event: MessageEvent<XYRequest>) => void
}
let settings = defaultSettings
const workspace = new XYWorkspace(settings)
let reference = new ReferenceCurve(settings.reference)
let receiver = new XYReceiver(settings.receive)
let simulator = new XYSimulator(settings.simulation)
let running = false,
  generation = 0,
  dropped = 0
let simulationOrigin = performance.now(),
  simulationIndex = 0
let gap = true,
  firstTime: number | undefined,
  lastTime = 0,
  timeOffset = 0
let canvas: OffscreenCanvas | undefined
let context: OffscreenCanvasRenderingContext2D | null = null
let frozenFrame: XYFrame | undefined, cachedFrame: XYFrame | undefined
let dirty = true,
  trendTime = -Infinity
let trend: Float64Array = new Float64Array(),
  preview = reference.points

function notify(): void {
  scope.postMessage({ type: 'analysis', state: workspace.state() })
}
function invalidate(): void {
  frozenFrame = undefined
  cachedFrame = undefined
  dirty = true
  trendTime = -Infinity
}
function clockReset(): void {
  receiver = new XYReceiver(settings.receive)
  simulator = new XYSimulator(settings.simulation)
  simulationOrigin = performance.now()
  simulationIndex = 0
  dropped = 0
  gap = true
  firstTime = undefined
  lastTime = 0
  timeOffset = 0
  reference = new ReferenceCurve(settings.reference)
  invalidate()
}
function clear(): void {
  workspace.reset(settings)
  clockReset()
  notify()
}

async function captureImage(): Promise<void> {
  try {
    const session = workspace.snapshot('capture'),
      curve = new ReferenceCurve(session.settings.reference)
    const image = new OffscreenCanvas(1200, 800),
      ctx = image.getContext('2d')!
    const frame: XYFrame = {
      points: displaySamples(session.data, session.settings.tolerance),
      reference: curve.points,
      preview: new Float64Array(),
      referenceBounds: curve.bounds,
      tolerance: session.settings.tolerance,
      circle: curve.circle
        ? { x: curve.wave.ox, y: curve.wave.oy, radius: Math.abs(curve.wave.ax) }
        : null,
      overview: packedOverview(session.data, session.settings.tolerance)
    }
    drawXY(ctx, 1200, 800, 1, frame, { ...defaultView, fade: false })
    ctx.font = '12px "Segoe UI", sans-serif'
    ctx.textAlign = 'left'
    ctx.fillStyle = '#172033'
    ctx.fillText(
      '超差抓取 · t=' +
        formatDecimalValue(session.trigger?.at) +
        ' s · ' +
        frame.overview.count +
        ' 原始点',
      80,
      15
    )
    const blob = await image.convertToBlob({ type: 'image/png' })
    scope.postMessage({ type: 'capture-image', blob, createdAt: session.createdAt })
  } catch (error) {
    scope.postMessage({ type: 'notice', message: '抓取数据已保留，截图生成失败：' + String(error) })
  }
}
function append(x: number, y: number, time: number, breakBefore: boolean): void {
  firstTime ??= time
  let t = time - firstTime + timeOffset
  if (t < lastTime) {
    timeOffset += lastTime - t
    t = lastTime
    breakBefore = true
  }
  lastTime = t
  const event = workspace.push({
    x,
    y,
    t,
    gap: gap || breakBefore,
    distance: reference.distance(x, y)
  })
  gap = false
  dirty = true
  if (event) notify()
  if (event === 'capture') void captureImage()
}
setInterval(() => {
  if (workspace.mode === 'replay') {
    if (workspace.advance()) {
      dirty = true
      if (!workspace.isPlaying) notify()
    }
    return
  }
  if (!running || settings.source !== 'simulation') return
  const target = Math.floor(((performance.now() - simulationOrigin) / 1000) * settings.sampleRate)
  if (target - simulationIndex > 4096) {
    const skipped = target - simulationIndex - 4096
    dropped += skipped
    simulator.skip(skipped / settings.sampleRate)
    simulationIndex = target - 4096
    gap = true
  }
  while (simulationIndex < target) {
    simulationIndex++
    const [x, y, time] = simulator.next(settings.sampleRate)
    append(x, y, time, false)
  }
}, 20)
setInterval(() => {
  const state = workspace.state()
  if (
    state.recording ||
    state.playback?.playing ||
    state.trigger.status === 'collecting' ||
    state.trigger.status === 'armed'
  )
    notify()
}, 250)

scope.onmessage = ({ data }) => {
  try {
    if (data.type === 'configure') {
      settings = normalizeSettings(data.settings)
      generation = data.generation
      clear()
    } else if (data.type === 'run') {
      if (data.running && !running) {
        simulationOrigin = performance.now() - (simulationIndex / settings.sampleRate) * 1000
        receiver.reset()
        gap = true
      }
      running = data.running
    } else if (data.type === 'clear') clear()
    else if (data.type === 'disconnect') {
      receiver.reset()
      gap = true
    } else if (data.type === 'canvas') {
      canvas = data.canvas
      context = canvas.getContext('2d')
    } else if (data.type === 'simulation') {
      settings = { ...settings, simulation: data.wave }
      workspace.settings = settings
      simulator.update(data.wave)
    } else if (data.type === 'preview') {
      preview = new Float64Array(2049 * 2)
      for (let i = 0; i <= 2048; i++)
        preview.set(wavePoint(data.wave, (i / 2048) * data.wave.duration), i * 2)
      dirty = true
    } else if (data.type === 'record') {
      workspace.record(data.enabled, data.capacity)
      notify()
    } else if (data.type === 'trigger') {
      workspace.arm(data.options)
      notify()
    } else if (data.type === 'fit-result') {
      workspace.fit = data.result
      dirty = true
      notify()
    } else if (data.type === 'clear-cursors') {
      workspace.cursors = { a: null, b: null }
      dirty = true
      notify()
    } else if (data.type === 'pick') {
      workspace.pick(data.which, data.x, data.y, data.viewport)
      dirty = true
      scope.postMessage({ type: 'picked', state: workspace.state() })
    } else if (data.type === 'snapshot') {
      const session = workspace.snapshot(data.source)
      scope.postMessage({ type: 'snapshot', id: data.id, purpose: data.purpose, session }, [
        session.data.buffer as ArrayBuffer
      ])
    } else if (data.type === 'load-replay' || data.type === 'load-source') {
      const session = data.type === 'load-replay' ? data.session : workspace.snapshot(data.source)
      workspace.load(session)
      settings = workspace.settings
      running = false
      clockReset()
      notify()
    } else if (data.type === 'playback') {
      workspace.playback(data.action, data.value)
      settings = workspace.settings
      if (data.action === 'live') {
        running = false
        clockReset()
      } else invalidate()
      notify()
    } else if (data.type === 'bytes') {
      if (
        data.generation === generation &&
        running &&
        workspace.mode === 'live' &&
        settings.source === 'serial'
      ) {
        if (data.dropped) {
          receiver.reset(true)
          gap = true
          dropped += data.dropped
        }
        for (const chunk of data.chunks) receiver.push(chunk, data.received, append)
        dirty = true
      }
      scope.postMessage({ type: 'ack', generation: data.generation })
    } else if (data.type === 'frame') {
      const started = performance.now()
      if (data.generation !== generation) return
      workspace.setFrozen(data.frozen)
      if (!data.frozen) frozenFrame = undefined
      const buffer = workspace.buffer
      const base: XYFrame = frozenFrame
        ? { ...frozenFrame, preview }
        : !dirty && cachedFrame
          ? cachedFrame
          : {
              points: buffer.display(),
              reference: reference.points,
              preview,
              referenceBounds: reference.bounds,
              tolerance: settings.tolerance,
              circle: reference.circle
                ? {
                    x: settings.reference.ox,
                    y: settings.reference.oy,
                    radius: Math.abs(settings.reference.ax)
                  }
                : null,
              overview: {
                ...buffer.overview(),
                invalid: receiver.invalid,
                dropped,
                latest: receiver.latest,
                approximation: reference.approximation
              }
            }
      if (!data.frozen) {
        cachedFrame = base
        dirty = false
      }
      if (data.frozen) frozenFrame = base
      if (data.view.trend && started - trendTime >= 250) {
        trend = base.overview.count
          ? errorTrend(workspace.snapshot('view').data)
          : new Float64Array()
        trendTime = started
      }
      const frame: XYFrame = {
        ...base,
        analysis: workspace.state(),
        fit: workspace.fit,
        trend: data.view.trend ? trend : undefined
      }
      if (canvas && context) {
        const w = Math.round(data.width * data.dpr),
          h = Math.round(data.height * data.dpr)
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w
          canvas.height = h
        }
        frame.viewport = drawXY(context, data.width, data.height, data.dpr, frame, data.view)
      }
      const payload = context
        ? {
            ...frame,
            points: new Float64Array(),
            reference: new Float64Array(),
            preview: new Float64Array()
          }
        : frame
      scope.postMessage({
        type: 'frame',
        frame: payload,
        generation,
        workerCanvas: Boolean(context),
        durationMs: performance.now() - started
      })
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    scope.postMessage({
      type: ['bytes', 'frame', 'configure', 'canvas'].includes(data.type) ? 'error' : 'notice',
      message,
      ...(data.type === 'snapshot' ? { id: data.id } : {})
    })
    if (data.type === 'bytes') scope.postMessage({ type: 'ack', generation: data.generation })
    if (data.type === 'pick') scope.postMessage({ type: 'picked', state: workspace.state() })
  }
}
scope.postMessage({ type: 'ready' })
