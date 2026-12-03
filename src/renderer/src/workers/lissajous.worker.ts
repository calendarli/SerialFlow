import {
  ReferenceCurve,
  XYBuffer,
  XYReceiver,
  defaultSettings,
  normalizeSettings,
  wavePoint
} from '../lissajous/model'
import { drawXY, type XYFrame } from '../lissajous/render'
import type { XYRequest, XYResponse } from '../lissajous/protocol'
import { XYSimulator } from '../lissajous/simulator'

const scope = self as unknown as {
  postMessage: (message: XYResponse, transfer?: Transferable[]) => void
  onmessage: (event: MessageEvent<XYRequest>) => void
}
let settings = defaultSettings
let reference = new ReferenceCurve(settings.reference)
let buffer = new XYBuffer(settings.capacity, settings.tolerance)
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
let frozenFrame: XYFrame | undefined
let cachedFrame: XYFrame | undefined
let dirty = true
let preview = reference.points

function clear(): void {
  buffer = new XYBuffer(settings.capacity, settings.tolerance)
  receiver = new XYReceiver(settings.receive)
  simulator = new XYSimulator(settings.simulation)
  simulationOrigin = performance.now()
  simulationIndex = 0
  dropped = 0
  gap = true
  firstTime = undefined
  lastTime = 0
  timeOffset = 0
  frozenFrame = undefined
  cachedFrame = undefined
  dirty = true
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
  if (settings.windowSeconds) buffer.trim(t - settings.windowSeconds)
  buffer.push({ x, y, t, gap: gap || breakBefore, distance: reference.distance(x, y) })
  gap = false
  dirty = true
}
setInterval(() => {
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

scope.onmessage = ({ data }) => {
  try {
    if (data.type === 'configure') {
      settings = normalizeSettings(data.settings)
      generation = data.generation
      reference = new ReferenceCurve(settings.reference)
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
      simulator.update(data.wave)
    } else if (data.type === 'preview') {
      preview = new Float64Array(2049 * 2)
      for (let i = 0; i <= 2048; i++)
        preview.set(wavePoint(data.wave, (i / 2048) * data.wave.duration), i * 2)
      dirty = true
    } else if (data.type === 'bytes') {
      if (data.generation === generation && running && settings.source === 'serial') {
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
      if (!data.frozen) frozenFrame = undefined
      const frame: XYFrame = frozenFrame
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
        cachedFrame = frame
        dirty = false
      }
      if (data.frozen) frozenFrame = frame
      if (canvas && context) {
        const w = Math.round(data.width * data.dpr),
          h = Math.round(data.height * data.dpr)
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w
          canvas.height = h
        }
        drawXY(context, data.width, data.height, data.dpr, frame, data.view)
      }
      // Offscreen rendering only sends small statistics; fallback transfers bounded display geometry.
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
    scope.postMessage({
      type: 'error',
      message: error instanceof Error ? error.message : String(error)
    })
    if (data.type === 'bytes') scope.postMessage({ type: 'ack', generation: data.generation })
  }
}
scope.postMessage({ type: 'ready' })
