import { useEffect, useRef, useState } from 'react'
import type { Overview, Wave, XYSettings } from './model'
import { drawXY, type XYView } from './render'
import type { XYRequest, XYResponse } from './protocol'

export function useXYEngine(
  settings: XYSettings,
  view: XYView,
  draft: Wave,
  active: boolean,
  frozen: boolean,
  running: boolean
): {
  canvasRef: React.RefObject<HTMLDivElement | null>
  overview: Overview | null
  error: string
  ready: boolean
  backend: string
  clear: () => void
} {
  const canvasRef = useRef<HTMLDivElement>(null)
  const workerRef = useRef<Worker | null>(null)
  const generation = useRef(0)
  const inputs = useRef({ settings, view, draft, active, frozen, running })
  inputs.current = { settings, view, draft, active, frozen, running }
  const [overview, setOverview] = useState<Overview | null>(null)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  const [backend, setBackend] = useState('Worker')
  const resetQueue = useRef<() => void>(() => {})
  const applied = useRef<XYSettings | null>(null)
  const simulationTimer = useRef<number | null>(null)
  const previewTimer = useRef<number | null>(null)
  const invalidate = useRef(true)
  useEffect(() => {
    const host = canvasRef.current
    if (!host) return
    const worker = new Worker(new URL('../workers/lissajous.worker.ts', import.meta.url), {
      type: 'module'
    })
    workerRef.current = worker
    let canvas = document.createElement('canvas')
    canvas.setAttribute('aria-label', '李萨如曲线：参考与实测轨迹')
    host.replaceChildren(canvas)
    let mainContext: CanvasRenderingContext2D | null = null
    let transferred = false,
      failed = false,
      framePending = false,
      bytesPending = false
    let queued: Uint8Array[] = [],
      queuedBytes = 0,
      dropped = 0
    let queueTime = 0,
      lastFrame = 0,
      lastSummary = -Infinity
    let size = { width: 600, height: 400, dpr: 1 }
    const send = (request: XYRequest, transfer?: Transferable[]): void =>
      worker.postMessage(request, transfer ?? [])
    const reset = (): void => {
      queued = []
      queuedBytes = 0
      dropped = 0
      bytesPending = false
    }
    resetQueue.current = reset
    const flush = (): void => {
      if (bytesPending || !queued.length || failed) return
      const chunks: Uint8Array[] = []
      let bytes = 0
      while (queued.length && bytes < 262144) {
        const chunk = queued[0]
        const size = Math.min(chunk.byteLength, 262144 - bytes)
        chunks.push(chunk.subarray(0, size))
        if (size === chunk.byteLength) queued.shift()
        else queued[0] = chunk.subarray(size)
        bytes += size
        queuedBytes -= size
      }
      bytesPending = true
      send({ type: 'bytes', chunks, received: queueTime, dropped, generation: generation.current })
      dropped = 0
    }
    const fail = (message: string): void => {
      failed = true
      framePending = false
      reset()
      setError(message)
      setReady(false)
    }
    worker.onmessage = ({ data }: MessageEvent<XYResponse>) => {
      if (data.type === 'ready') {
        setReady(true)
        setError('')
        invalidate.current = true
      } else if (data.type === 'ack') {
        if (data.generation !== generation.current) return
        bytesPending = false
        flush()
      } else if (data.type === 'error') fail(data.message)
      else if (data.type === 'frame') {
        framePending = false
        if (data.generation !== generation.current) return
        canvas.dataset.frame = String(Number(canvas.dataset.frame || 0) + 1)
        canvas.dataset.renderMs = String(data.durationMs)
        if (!data.workerCanvas) {
          if (transferred) {
            canvas = document.createElement('canvas')
            canvas.setAttribute('aria-label', '李萨如曲线：参考与实测轨迹')
            host.replaceChildren(canvas)
            transferred = false
          }
          mainContext ??= canvas.getContext('2d')
          if (mainContext) {
            const w = Math.round(size.width * size.dpr),
              h = Math.round(size.height * size.dpr)
            if (canvas.width !== w || canvas.height !== h) {
              canvas.width = w
              canvas.height = h
            }
            drawXY(mainContext, size.width, size.height, size.dpr, data.frame, inputs.current.view)
          }
          setBackend('Worker 统计 · Canvas 绘图')
        } else setBackend('Worker 绘图与统计')
        if (
          performance.now() - lastSummary >= 250 ||
          inputs.current.frozen ||
          !inputs.current.running
        ) {
          lastSummary = performance.now()
          setOverview(data.frame.overview)
        }
      }
    }
    worker.onerror = (event) => fail(`XY Worker 运行失败：${event.message}`)
    worker.onmessageerror = () => fail('XY Worker 数据传输失败，请重新打开应用')
    if (typeof canvas.transferControlToOffscreen === 'function') {
      try {
        const offscreen = canvas.transferControlToOffscreen()
        transferred = true
        send({ type: 'canvas', canvas: offscreen }, [offscreen])
      } catch {
        /* Canvas remains available for the main-thread fallback. */
      }
    }
    const observer = new ResizeObserver(([entry]) => {
      if (!entry.contentRect.width || !entry.contentRect.height) return
      size = {
        width: entry.contentRect.width,
        height: entry.contentRect.height,
        dpr: Math.min(2, window.devicePixelRatio || 1)
      }
      invalidate.current = true
    })
    observer.observe(host)
    const offData = window.api.onData(({ path, chunks }) => {
      const current = inputs.current
      if (
        !current.running ||
        current.settings.source !== 'serial' ||
        path !== current.settings.port ||
        failed
      )
        return
      queueTime = performance.now() / 1000
      for (const chunk of chunks) {
        if (chunk.byteLength > 4194304) {
          dropped += chunk.byteLength
          continue
        }
        while (
          queued.length &&
          (queuedBytes + chunk.byteLength > 4194304 || queued.length >= 1024)
        ) {
          const lost = queued.shift()!
          queuedBytes -= lost.byteLength
          dropped += lost.byteLength
        }
        queued.push(chunk)
        queuedBytes += chunk.byteLength
      }
      flush()
    })
    const offStatus = window.api.onStatus(({ path, open }) => {
      if (!open && path === inputs.current.settings.port) {
        reset()
        send({ type: 'disconnect' })
      }
    })
    // At most one render request and one serial batch may be in flight.
    const timer = window.setInterval(() => {
      const current = inputs.current
      if (
        !current.active ||
        document.hidden ||
        failed ||
        framePending ||
        ((!current.running || current.frozen) && !invalidate.current)
      )
        return
      if (performance.now() - lastFrame < 32) return
      lastFrame = performance.now()
      framePending = true
      invalidate.current = false
      send({
        type: 'frame',
        ...size,
        view: current.view,
        frozen: current.frozen,
        generation: generation.current
      })
    }, 33)
    return () => {
      window.clearInterval(timer)
      observer.disconnect()
      offData()
      offStatus()
      worker.terminate()
      if (simulationTimer.current !== null) window.clearTimeout(simulationTimer.current)
      simulationTimer.current = null
      if (previewTimer.current !== null) window.clearTimeout(previewTimer.current)
      previewTimer.current = null
      workerRef.current = null
      host.replaceChildren()
      resetQueue.current = () => {}
    }
  }, [])
  useEffect(() => {
    const simulationOnly =
      applied.current !== null &&
      JSON.stringify({ ...settings, simulation: null }) ===
        JSON.stringify({ ...applied.current, simulation: null })
    if (simulationOnly) {
      // Throttle the latest value rather than waiting for a continuous drag to stop.
      if (simulationTimer.current === null)
        simulationTimer.current = window.setTimeout(() => {
          simulationTimer.current = null
          const latest = inputs.current.settings
          workerRef.current?.postMessage({
            type: 'simulation',
            wave: latest.simulation
          } satisfies XYRequest)
          if (applied.current)
            applied.current = { ...applied.current, simulation: latest.simulation }
          invalidate.current = true
        }, 16)
      return
    }
    if (simulationTimer.current !== null) window.clearTimeout(simulationTimer.current)
    simulationTimer.current = null
    const timer = window.setTimeout(() => {
      generation.current++
      resetQueue.current()
      setOverview(null)
      workerRef.current?.postMessage({
        type: 'configure',
        settings,
        generation: generation.current
      } satisfies XYRequest)
      invalidate.current = true
      applied.current = settings
    }, 120)
    return () => window.clearTimeout(timer)
  }, [settings])
  useEffect(() => {
    workerRef.current?.postMessage({ type: 'run', running } satisfies XYRequest)
    if (!running) resetQueue.current()
    invalidate.current = true
  }, [running])
  useEffect(() => {
    if (previewTimer.current === null)
      previewTimer.current = window.setTimeout(() => {
        previewTimer.current = null
        workerRef.current?.postMessage({
          type: 'preview',
          wave: inputs.current.draft
        } satisfies XYRequest)
        invalidate.current = true
      }, 33)
  }, [draft])
  useEffect(() => {
    invalidate.current = true
  }, [view, frozen, active])
  return {
    canvasRef,
    overview,
    error,
    ready,
    backend,
    clear: () => {
      resetQueue.current()
      workerRef.current?.postMessage({ type: 'clear' } satisfies XYRequest)
      setOverview(null)
      invalidate.current = true
    }
  }
}
