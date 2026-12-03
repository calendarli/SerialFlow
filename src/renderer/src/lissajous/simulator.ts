import type { Wave } from './model'

// Integrate frequency rather than recomputing f*t: live edits preserve oscillator phase.
export class XYSimulator {
  private current: Wave
  private target: Wave
  private phaseX = 0
  private phaseY = 0
  time = 0
  constructor(wave: Wave) {
    this.current = { ...wave }
    this.target = { ...wave }
  }
  update(wave: Wave): void {
    this.target = { ...wave }
  }
  next(rate: number): [number, number, number] {
    const dt = 1 / rate
    const alpha = 1 - Math.exp(-dt / 0.035)
    const c = this.current,
      target = this.target
    for (const key of ['ax', 'ay', 'fx', 'fy', 'phase', 'ox', 'oy'] as const)
      c[key] += (target[key] - c[key]) * alpha
    const point: [number, number, number] = [
      c.ox + c.ax * Math.sin(this.phaseX),
      c.oy + c.ay * Math.sin(this.phaseY + (c.phase * Math.PI) / 180),
      this.time
    ]
    this.phaseX = (this.phaseX + 2 * Math.PI * c.fx * dt) % (2 * Math.PI)
    this.phaseY = (this.phaseY + 2 * Math.PI * c.fy * dt) % (2 * Math.PI)
    this.time += dt
    return point
  }
  skip(seconds: number): void {
    this.phaseX = (this.phaseX + 2 * Math.PI * this.current.fx * seconds) % (2 * Math.PI)
    this.phaseY = (this.phaseY + 2 * Math.PI * this.current.fy * seconds) % (2 * Math.PI)
    this.time += seconds
  }
}
