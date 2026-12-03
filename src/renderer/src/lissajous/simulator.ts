import type { Wave } from './model'

// Integrate frequency rather than recomputing f*t: live edits preserve oscillator phase.
export class XYSimulator {
  private current: Wave
  private target: Wave
  private velocity = { ax: 0, ay: 0, fx: 0, fy: 0, phase: 0, ox: 0, oy: 0 }
  private phaseX = 0
  private phaseY = 0
  time = 0
  constructor(wave: Wave) {
    this.current = { ...wave }
    this.target = { ...wave }
  }
  update(wave: Wave): void {
    const phaseDelta = ((((wave.phase - this.current.phase + 180) % 360) + 360) % 360) - 180
    this.target = { ...wave, phase: this.current.phase + phaseDelta }
  }
  next(rate: number): [number, number, number] {
    const dt = 1 / rate
    // Exact critically damped response, ~300 ms to 95%. Retargeting preserves velocity.
    const omega = 16
    const decay = Math.exp(-omega * dt)
    const c = this.current,
      target = this.target
    for (const key of ['ax', 'ay', 'fx', 'fy', 'phase', 'ox', 'oy'] as const) {
      const error = c[key] - target[key]
      const motion = this.velocity[key] + omega * error
      c[key] = target[key] + (error + motion * dt) * decay
      this.velocity[key] = (this.velocity[key] - omega * motion * dt) * decay
    }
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
