import type { Overview } from './model'
import { decimalTicks, formatDecimalValue } from '../plot-display'
import type { AnalysisState, FitResult, Viewport } from './analysis'

export type XYView = {
  reference: boolean
  preview: boolean
  tolerance: boolean
  points: boolean
  fade: boolean
  equal: boolean
  auto: boolean
  xmin: number
  xmax: number
  ymin: number
  ymax: number
  zoom: number
  panX: number
  panY: number
  lineWidth: number
  color: string
  referenceColor: string
  trend?: boolean
  fitted?: boolean
}
export const defaultView: XYView = {
  reference: true,
  preview: false,
  tolerance: true,
  points: false,
  fade: true,
  equal: true,
  auto: true,
  xmin: -1.2,
  xmax: 1.2,
  ymin: -1.2,
  ymax: 1.2,
  zoom: 1,
  panX: 0,
  panY: 0,
  lineWidth: 1.5,
  color: '#2563eb',
  referenceColor: '#718096',
  trend: false,
  fitted: true
}
export type XYFrame = {
  analysis?: AnalysisState
  trend?: Float64Array
  fit?: FitResult | null
  viewport?: Viewport
  points: Float64Array
  reference: Float64Array
  preview: Float64Array
  overview: Overview
  tolerance: number
  circle: { x: number; y: number; radius: number } | null
  referenceBounds: { xmin: number; xmax: number; ymin: number; ymax: number }
}
type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
export function drawXY(
  ctx: Context,
  width: number,
  height: number,
  dpr: number,
  frame: XYFrame,
  view: XYView
): Viewport {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, width, height)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, width, height)
  const top = 24,
    h = Math.max(1, height - 68)
  let { xmin, xmax, ymin, ymax } = view.auto ? frame.referenceBounds : view
  if (view.auto && frame.overview.count) {
    xmin = Math.min(xmin, frame.overview.xmin)
    xmax = Math.max(xmax, frame.overview.xmax)
    ymin = Math.min(ymin, frame.overview.ymin)
    ymax = Math.max(ymax, frame.overview.ymax)
  }
  ctx.font = '11px "Segoe UI", sans-serif'
  const labels = [...decimalTicks(xmin, xmax), ...decimalTicks(ymin, ymax)].map(formatDecimalValue)
  const labelWidth = Math.max(0, ...labels.map((label) => ctx.measureText(label).width))
  const left = Math.min(width * 0.4, Math.max(58, labelWidth + 14))
  const w = Math.max(1, width - left - 24)
  const cx = (xmin + xmax) / 2,
    cy = (ymin + ymax) / 2
  let rx = (Math.max(1e-9, (xmax - xmin) / 2) * (view.auto ? 1.15 : 1)) / view.zoom
  let ry = (Math.max(1e-9, (ymax - ymin) / 2) * (view.auto ? 1.15 : 1)) / view.zoom
  if (view.equal) {
    const unit = Math.max(rx / w, ry / h)
    rx = unit * w
    ry = unit * h
  }
  xmin = cx - rx + view.panX * rx * 2
  xmax = cx + rx + view.panX * rx * 2
  ymin = cy - ry + view.panY * ry * 2
  ymax = cy + ry + view.panY * ry * 2
  const sx = w / (xmax - xmin),
    sy = h / (ymax - ymin)
  const px = (x: number): number => left + (x - xmin) * sx
  const py = (y: number): number => top + h - (y - ymin) * sy
  const xTicks = decimalTicks(
    xmin,
    xmax,
    Math.max(2, Math.min(6, Math.floor(w / (labelWidth + 20))))
  )
  const yTicks = decimalTicks(ymin, ymax)
  for (const value of xTicks) {
    const x = px(value)
    ctx.strokeStyle = '#e3e9f1'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(x, top)
    ctx.lineTo(x, top + h)
    ctx.stroke()
    ctx.fillStyle = '#718096'
    ctx.textAlign = 'center'
    ctx.fillText(formatDecimalValue(value), x, top + h + 18)
  }
  for (const value of yTicks) {
    const y = py(value)
    ctx.strokeStyle = '#e3e9f1'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(left, y)
    ctx.lineTo(left + w, y)
    ctx.stroke()
    ctx.fillStyle = '#718096'
    ctx.textAlign = 'right'
    ctx.fillText(formatDecimalValue(value), left - 8, y + 4)
  }
  ctx.fillStyle = '#718096'
  ctx.textAlign = 'right'
  ctx.fillText('X', left + w + 16, top + h + 4)
  ctx.textAlign = 'left'
  ctx.fillText('Y', left - 14, top - 10)
  ctx.save()
  ctx.beginPath()
  ctx.rect(left, top, w, h)
  ctx.clip()
  ctx.strokeStyle = '#c2cddd'
  ctx.beginPath()
  ctx.moveTo(px(0), top)
  ctx.lineTo(px(0), top + h)
  ctx.moveTo(left, py(0))
  ctx.lineTo(left + w, py(0))
  ctx.stroke()
  const curve = (points: Float64Array): void => {
    ctx.beginPath()
    for (let i = 0; i < points.length; i += 2) {
      if (!i) ctx.moveTo(px(points[i]), py(points[i + 1]))
      else ctx.lineTo(px(points[i]), py(points[i + 1]))
    }
    ctx.stroke()
  }
  if (view.reference && view.tolerance && frame.tolerance > 0 && frame.circle) {
    const circle = frame.circle
    ctx.fillStyle = '#10b98116'
    ctx.beginPath()
    ctx.ellipse(
      px(circle.x),
      py(circle.y),
      (circle.radius + frame.tolerance) * sx,
      (circle.radius + frame.tolerance) * sy,
      0,
      0,
      Math.PI * 2
    )
    const inner = Math.max(0, circle.radius - frame.tolerance)
    if (inner)
      ctx.ellipse(px(circle.x), py(circle.y), inner * sx, inner * sy, 0, 0, Math.PI * 2, true)
    ctx.fill('evenodd')
  }
  if (view.reference) {
    if (view.tolerance && !frame.circle && view.equal && frame.tolerance > 0) {
      ctx.lineWidth = Math.min(200, frame.tolerance * sx * 2)
      ctx.strokeStyle = '#10b98116'
      ctx.lineJoin = 'round'
      ctx.lineCap = 'round'
      curve(frame.reference)
    }
    ctx.lineWidth = 1.5
    ctx.strokeStyle = view.referenceColor
    ctx.setLineDash([6, 5])
    curve(frame.reference)
    ctx.setLineDash([])
  }
  if (view.preview) {
    ctx.strokeStyle = '#d97706'
    ctx.lineWidth = 1
    ctx.setLineDash([3, 4])
    curve(frame.preview)
    ctx.setLineDash([])
  }
  ctx.lineWidth = view.lineWidth
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  const count = frame.points.length / 4
  // Eight temporal bands provide inexpensive persistence without an unbounded image history.
  for (let band = 0; band < (view.fade ? 8 : 1); band++) {
    const bands = view.fade ? 8 : 1
    const start = Math.floor((count * band) / bands),
      end = Math.floor((count * (band + 1)) / bands)
    ctx.globalAlpha = view.fade ? 0.15 + (band / 7) * 0.85 : 1
    for (const outlier of [false, true]) {
      ctx.strokeStyle = outlier ? '#e35454' : view.color
      ctx.fillStyle = ctx.strokeStyle
      ctx.beginPath()
      for (let i = start; i < end; i++) {
        const p = i * 4,
          x = px(frame.points[p]),
          y = py(frame.points[p + 1])
        if (Boolean(frame.points[p + 3]) !== outlier) continue
        if (view.points) {
          ctx.moveTo(x + 1.5, y)
          ctx.arc(x, y, 1.5, 0, 2 * Math.PI)
        } else if (!frame.points[p + 2] && i > 0) {
          ctx.moveTo(px(frame.points[p - 4]), py(frame.points[p - 3]))
          ctx.lineTo(x, y)
        }
      }
      if (view.points) ctx.fill()
      else ctx.stroke()
    }
  }
  ctx.globalAlpha = 1
  // Draw measurement overlays last, including fits that coincide with the samples.
  if (view.fitted !== false && frame.fit) {
    ctx.strokeStyle = '#9333ea'
    ctx.lineWidth = 2
    ctx.setLineDash([8, 3, 2, 3])
    curve(frame.fit.points)
    ctx.setLineDash([])
  }
  for (const [name, cursor] of Object.entries(frame.analysis?.cursors ?? {})) {
    if (!cursor || cursor.expired) continue
    const x = px(cursor.x),
      y = py(cursor.y)
    ctx.fillStyle = name === 'a' ? '#0891b2' : '#db2777'
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.arc(x, y, 5, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.font = 'bold 12px "Segoe UI", sans-serif'
    ctx.textAlign = 'left'
    ctx.fillText(name.toUpperCase(), x + 8, y - 8)
  }
  if (count) {
    ctx.fillStyle = view.color
    ctx.beginPath()
    ctx.arc(
      px(frame.points[(count - 1) * 4]),
      py(frame.points[(count - 1) * 4 + 1]),
      3,
      0,
      Math.PI * 2
    )
    ctx.fill()
  }
  ctx.restore()
  if (count) {
    const x = px(frame.points[(count - 1) * 4])
    const y = py(frame.points[(count - 1) * 4 + 1])
    ctx.fillStyle = view.color
    ctx.beginPath()
    if (x >= left && x <= left + w) {
      ctx.moveTo(x + 3, top + h + 6)
      ctx.arc(x, top + h + 6, 3, 0, Math.PI * 2)
    }
    if (y >= top && y <= top + h) {
      ctx.moveTo(left - 3, y)
      ctx.arc(left - 6, y, 3, 0, Math.PI * 2)
    }
    ctx.fill()
  }
  return { left, top, width: w, height: h, xmin, xmax, ymin, ymax }
}
