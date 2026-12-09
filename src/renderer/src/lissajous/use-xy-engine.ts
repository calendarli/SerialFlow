import { useEffect, useRef, useState } from 'react'
import { useChoice } from '../user-preferences'
import type { Overview, Wave, XYSettings } from './model'
import { drawXY, type XYView } from './render'
import type { XYRequest, XYResponse, XYAnalysisCommand } from './protocol'
import { emptyAnalysis, type AnalysisState, type FitResult, type Viewport } from './analysis'
import type { AnalysisJob, AnalysisReply } from '../workers/lissajous-analysis.worker'
import { drawErrorTrend } from './trend'

export function downloadXYBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob),
    link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 30000)
}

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
  trendRef: React.RefObject<HTMLCanvasElement | null>
  analysis: AnalysisState
  fit: FitResult | null
  busy: boolean
  notice: string
  captureImage: Blob | null
  command: (command: XYAnalysisCommand) => void
  fitShape: (shape: FitResult['kind']) => void
  exportSession: (source: 'recording' | 'capture' | 'view', format: 'json' | 'csv') => void
  importFile: (file: File) => void
  pick: (which: 'a' | 'b', x: number, y: number) => void
  hitCursor: (x: number, y: number) => 'a' | 'b' | null
} {
  const canvasRef = useRef<HTMLDivElement>(null)
  const trendRef = useRef<HTMLCanvasElement>(null)
  const workerRef = useRef<Worker | null>(null)
  const analysisWorkerRef = useRef<Worker | null>(null)
  const [analysis, setAnalysis] = useState<AnalysisState>(emptyAnalysis)
  const analysisRef = useRef(analysis)
  const [fit, setFit] = useState<FitResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [captureImage, setCaptureImage] = useState<Blob | null>(null)
  const viewport = useRef<Viewport | null>(null)
  const epoch = useRef(0),
    jobId = useRef(0)
  const job = useRef<{ id: number; epoch: number; kind: 'fit' | 'export' | 'import' } | null>(null)
  const pickPending = useRef<Extract<XYAnalysisCommand, { type: 'pick' }> | null>(null)
  const pickBusy = useRef(false)
  const seekPending = useRef<Extract<XYAnalysisCommand, { type: 'playback' }> | null>(null)
  const seekBusy = useRef(false)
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
  const [speed, setSpeed] = useChoice<number>('xy.replaySpeed', 1, [0.25, 0.5, 1, 2, 4, 8, 16])
  const currentSpeed = analysis.playback?.speed
  useEffect(() => {
    if (currentSpeed === undefined || currentSpeed === speed) return
    workerRef.current?.postMessage({
      type: 'playback',
      action: 'speed',
      value: speed
    } satisfies XYRequest)
    invalidate.current = true
  }, [currentSpeed, speed])
  useEffect(() => {
    const host = canvasRef.current
    if (!host) return
    const worker = new Worker(new URL('../workers/lissajous.worker.ts', import.meta.url), {
      type: 'module'
    })
    workerRef.current = worker
    const analysisWorker = new Worker(
      new URL('../workers/lissajous-analysis.worker.ts', import.meta.url),
      { type: 'module' }
    )
    analysisWorkerRef.current = analysisWorker
    const updateAnalysis = (state: AnalysisState): void => {
      analysisRef.current = state
      setAnalysis(state)
    }
    const flushPick = (): void => {
      if (pickBusy.current || !pickPending.current) return
      pickBusy.current = true
      worker.postMessage(pickPending.current)
      pickPending.current = null
    }
    analysisWorker.onmessage = ({ data }: MessageEvent<AnalysisReply>) => {
      if (!job.current || data.id !== job.current.id) return
      const task = job.current
      job.current = null
      setBusy(false)
      if (data.kind === 'error') {
        setNotice(data.message)
        return
      }
      if (data.kind === 'fit') {
        if (task.epoch !== epoch.current) return
        setFit(data.result)
        worker.postMessage({ type: 'fit-result', result: data.result } satisfies XYRequest)
      } else if (data.kind === 'import') {
        epoch.current++
        setFit(null)
        worker.postMessage({ type: 'load-replay', session: data.session } satisfies XYRequest, [
          data.session.data.buffer
        ])
        resetQueue.current()
      } else downloadXYBlob(data.blob, data.name)
      invalidate.current = true
    }
    analysisWorker.onerror = (event) => {
      job.current = null
      setBusy(false)
      setNotice('分析 Worker 运行失败：' + event.message)
    }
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
      if (data.type === 'analysis' || data.type === 'picked') {
        updateAnalysis(data.state)
        invalidate.current = true
        if (data.type === 'analysis' && seekBusy.current) {
          seekBusy.current = false
          if (seekPending.current) {
            seekBusy.current = true
            worker.postMessage(seekPending.current)
            seekPending.current = null
          }
        }
        if (data.type === 'picked') {
          pickBusy.current = false
          flushPick()
        }
      } else if (data.type === 'notice') {
        setNotice(data.message)
        if (job.current?.id === data.id) {
          job.current = null
          setBusy(false)
        }
      } else if (data.type === 'capture-image') {
        if (data.createdAt === analysisRef.current.trigger.id) setCaptureImage(data.blob)
      } else if (data.type === 'snapshot') {
        if (!job.current || data.id !== job.current.id) return
        const request: AnalysisJob =
          data.purpose === 'circle' || data.purpose === 'ellipse'
            ? { id: data.id, kind: 'fit', shape: data.purpose, data: data.session.data }
            : { id: data.id, kind: 'export', session: data.session, format: data.purpose }
        analysisWorker.postMessage(request, [data.session.data.buffer])
      } else if (data.type === 'ready') {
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
            viewport.current = drawXY(
              mainContext,
              size.width,
              size.height,
              size.dpr,
              data.frame,
              inputs.current.view
            )
          }
          setBackend('Worker 统计 · Canvas 绘图')
        } else setBackend('Worker 绘图与统计')
        if (data.frame.viewport) viewport.current = data.frame.viewport
        if (trendRef.current && inputs.current.view.trend)
          drawErrorTrend(trendRef.current, data.frame)
        if (
          performance.now() - lastSummary >= 250 ||
          inputs.current.frozen ||
          (!inputs.current.running && !data.frame.analysis?.playback?.playing)
        ) {
          lastSummary = performance.now()
          setOverview(data.frame.overview)
          if (data.frame.analysis) updateAnalysis(data.frame.analysis)
          setFit(data.frame.fit ?? null)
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
        analysisRef.current.mode === 'replay' ||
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
        (((!current.running && !analysisRef.current.playback?.playing) || current.frozen) &&
          !invalidate.current)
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
      analysisWorker.terminate()
      analysisWorkerRef.current = null
      job.current = null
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
      epoch.current++
      setFit(null)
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
    trendRef,
    analysis,
    fit,
    busy,
    notice,
    captureImage,
    command: (command) => {
      if (command.type === 'playback' && command.action === 'speed') {
        setSpeed(command.value ?? 1)
        return
      }
      if (command.type === 'playback' && command.action === 'seek') {
        seekPending.current = command
        if (!seekBusy.current) {
          seekBusy.current = true
          workerRef.current?.postMessage(command)
          seekPending.current = null
        }
        invalidate.current = true
        return
      }
      if (command.type === 'playback') {
        seekPending.current = null
        seekBusy.current = false
      }
      if (command.type === 'clear-cursors') pickPending.current = null
      if (command.type === 'trigger' && command.options) setCaptureImage(null)
      if (command.type === 'fit-result' && command.result === null) setFit(null)
      if (
        (command.type === 'playback' && command.action === 'live') ||
        command.type === 'load-source'
      ) {
        epoch.current++
        setFit(null)
      }
      workerRef.current?.postMessage(command)
      invalidate.current = true
    },
    fitShape: (shape) => {
      if (job.current) return
      const id = ++jobId.current
      job.current = { id, epoch: epoch.current, kind: 'fit' }
      setBusy(true)
      setNotice('')
      workerRef.current?.postMessage({
        type: 'snapshot',
        id,
        source: 'view',
        purpose: shape
      } satisfies XYRequest)
    },
    exportSession: (source, format) => {
      if (job.current) return
      const id = ++jobId.current
      job.current = { id, epoch: epoch.current, kind: 'export' }
      setBusy(true)
      setNotice('')
      workerRef.current?.postMessage({
        type: 'snapshot',
        id,
        source,
        purpose: format
      } satisfies XYRequest)
    },
    importFile: (file) => {
      if (job.current) return
      const id = ++jobId.current
      job.current = { id, epoch: epoch.current, kind: 'import' }
      setBusy(true)
      setNotice('')
      analysisWorkerRef.current?.postMessage({
        id,
        kind: 'import',
        file,
        settings: inputs.current.settings
      } satisfies AnalysisJob)
    },
    pick: (which, x, y) => {
      if (!viewport.current) return
      const v = viewport.current
      if (x < v.left || x > v.left + v.width || y < v.top || y > v.top + v.height) return
      pickPending.current = { type: 'pick', which, x, y, viewport: viewport.current }
      if (!pickBusy.current) {
        pickBusy.current = true
        workerRef.current?.postMessage(pickPending.current)
        pickPending.current = null
      }
    },
    hitCursor: (x, y) => {
      const v = viewport.current
      if (!v) return null
      for (const which of ['a', 'b'] as const) {
        const point = analysisRef.current.cursors[which]
        if (!point || point.expired) continue
        const px = v.left + ((point.x - v.xmin) / (v.xmax - v.xmin)) * v.width
        const py = v.top + v.height - ((point.y - v.ymin) / (v.ymax - v.ymin)) * v.height
        if (Math.hypot(px - x, py - y) <= 10) return which
      }
      return null
    },
    clear: () => {
      pickPending.current = null
      seekPending.current = null
      epoch.current++
      setFit(null)
      resetQueue.current()
      workerRef.current?.postMessage({ type: 'clear' } satisfies XYRequest)
      setOverview(null)
      invalidate.current = true
    }
  }
}
