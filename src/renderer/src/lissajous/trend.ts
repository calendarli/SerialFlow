import type { XYFrame } from './render'
import { formatDecimalValue as format } from '../plot-display'

export function drawErrorTrend(canvas: HTMLCanvasElement, frame: XYFrame): void {
  const rect = canvas.getBoundingClientRect()
  if (!rect.width || !rect.height) return
  const dpr = Math.min(2, window.devicePixelRatio || 1),
    width = rect.width,
    height = rect.height
  if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const data = frame.trend ?? new Float64Array(),
    count = data.length / 3
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, width, height)
  ctx.fillStyle = '#f8fafc'
  ctx.fillRect(0, 0, width, height)
  const left = 70,
    top = 24,
    w = Math.max(1, width - 90),
    h = Math.max(1, height - 47)
  const max = Math.max(frame.overview.max, frame.tolerance, 1e-9) * 1.1
  const start = count ? data[0] : 0,
    end = count ? data[data.length - 3] : 0
  const timed = end > start
  const x = (i: number): number =>
    left + (timed ? (data[i * 3] - start) / (end - start) : i / Math.max(1, count - 1)) * w
  const y = (value: number): number => top + h - (value / max) * h
  ctx.font = '11px "Segoe UI",sans-serif'
  ctx.fillStyle = '#5a6c86'
  ctx.textAlign = 'left'
  ctx.fillText('误差趋势 · ' + (timed ? '时间 / s' : '样本序号'), 12, 15)
  ctx.fillText(format(max), 8, top + 4)
  ctx.fillText('0.0000', 8, top + h)
  ctx.fillText(timed ? format(start) : '0', left, height - 5)
  ctx.textAlign = 'right'
  ctx.fillText(
    timed ? format(end) : String(Math.max(0, frame.overview.count - 1)),
    left + w,
    height - 5
  )
  ctx.strokeStyle = '#cbd5e1'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(left, top)
  ctx.lineTo(left, top + h)
  ctx.lineTo(left + w, top + h)
  ctx.stroke()
  ctx.save()
  ctx.beginPath()
  ctx.rect(left, top, w, h)
  ctx.clip()
  ctx.strokeStyle = '#e35454'
  ctx.setLineDash([4, 4])
  ctx.beginPath()
  ctx.moveTo(left, y(frame.tolerance))
  ctx.lineTo(left + w, y(frame.tolerance))
  ctx.stroke()
  ctx.setLineDash([])
  ctx.strokeStyle = '#0891b2'
  ctx.lineWidth = 1.3
  ctx.beginPath()
  for (let i = 0; i < count; i++) {
    if (!i || data[i * 3 + 2]) ctx.moveTo(x(i), y(data[i * 3 + 1]))
    else ctx.lineTo(x(i), y(data[i * 3 + 1]))
  }
  ctx.stroke()
  ctx.fillStyle = '#0891b2'
  for (let i = 0; i < count; i++)
    if (data[i * 3 + 2]) {
      ctx.beginPath()
      ctx.arc(x(i), y(data[i * 3 + 1]), 1.2, 0, Math.PI * 2)
      ctx.fill()
    }
  ctx.restore()
}
