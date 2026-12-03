import type { Wave, XYSettings } from './model'
import type { XYFrame, XYView } from './render'
import type { AnalysisState, FitResult, Session, TriggerOptions, Viewport } from './analysis'

export type XYAnalysisCommand =
  | { type: 'record'; enabled: boolean; capacity: number }
  | { type: 'trigger'; options: TriggerOptions | null }
  | {
      type: 'snapshot'
      id: number
      source: 'view' | 'recording' | 'capture'
      purpose: 'circle' | 'ellipse' | 'json' | 'csv'
    }
  | { type: 'fit-result'; result: FitResult | null }
  | { type: 'load-replay'; session: Session }
  | { type: 'load-source'; source: 'recording' | 'capture' }
  | {
      type: 'playback'
      action: 'play' | 'pause' | 'seek' | 'step' | 'speed' | 'live'
      value?: number
    }
  | { type: 'pick'; which: 'a' | 'b'; x: number; y: number; viewport: Viewport }
  | { type: 'clear-cursors' }

export type XYRequest =
  | XYAnalysisCommand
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
  | { type: 'analysis'; state: AnalysisState }
  | { type: 'picked'; state: AnalysisState }
  | { type: 'notice'; message: string; id?: number }
  | {
      type: 'snapshot'
      id: number
      purpose: 'circle' | 'ellipse' | 'json' | 'csv'
      session: Session
    }
  | { type: 'capture-image'; blob: Blob; createdAt: string }
  | { type: 'ready' }
  | { type: 'ack'; generation: number }
  | { type: 'frame'; frame: XYFrame; generation: number; workerCanvas: boolean; durationMs: number }
  | { type: 'error'; message: string }
