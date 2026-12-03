import type { Wave, XYSettings } from './model'
import type { XYFrame, XYView } from './render'

export type XYRequest =
  | { type: 'configure'; settings: XYSettings; generation: number }
  | { type: 'run'; running: boolean }
  | { type: 'clear' | 'disconnect' }
  | { type: 'bytes'; chunks: Uint8Array[]; received: number; dropped: number; generation: number }
  | { type: 'preview'; wave: Wave }
  | { type: 'simulation'; wave: Wave }
  | { type: 'canvas'; canvas: OffscreenCanvas }
  | {
      type: 'frame'
      width: number
      height: number
      dpr: number
      view: XYView
      frozen: boolean
      generation: number
    }
export type XYResponse =
  | { type: 'ready' }
  | { type: 'ack'; generation: number }
  | { type: 'frame'; frame: XYFrame; generation: number; workerCanvas: boolean; durationMs: number }
  | { type: 'error'; message: string }
