import { fitShape, type Session, type FitResult } from '../lissajous/analysis'
import { parseSession, sessionText } from '../lissajous/session'
import type { XYSettings } from '../lissajous/model'

export type AnalysisJob =
  | { id: number; kind: 'fit'; data: Float64Array; shape: FitResult['kind'] }
  | { id: number; kind: 'import'; file: File; settings: XYSettings }
  | { id: number; kind: 'export'; session: Session; format: 'csv' | 'json' }
export type AnalysisReply =
  | { id: number; kind: 'fit'; result: FitResult }
  | { id: number; kind: 'import'; session: Session }
  | { id: number; kind: 'export'; blob: Blob; name: string }
  | { id: number; kind: 'error'; message: string }
const scope = self as unknown as {
  onmessage: (event: MessageEvent<AnalysisJob>) => void
  postMessage: (reply: AnalysisReply, transfer?: Transferable[]) => void
}
scope.onmessage = async ({ data: job }) => {
  try {
    if (job.kind === 'fit') {
      const result = fitShape(job.data, job.shape)
      scope.postMessage({ id: job.id, kind: 'fit', result }, [result.points.buffer])
    } else if (job.kind === 'import') {
      if (job.file.size > 256 * 1024 * 1024) throw new Error('录制文件超过 256 MiB，请拆分后导入')
      const session = parseSession(await job.file.text(), job.file.name, job.settings)
      scope.postMessage({ id: job.id, kind: 'import', session }, [session.data.buffer])
    } else {
      const text = sessionText(job.session, job.format)
      const blob = new Blob([text], {
        type: job.format === 'json' ? 'application/json' : 'text/csv;charset=utf-8'
      })
      scope.postMessage({
        id: job.id,
        kind: 'export',
        blob,
        name: `SerialFlow-XY-${Date.now()}.${job.format}`
      })
    }
  } catch (error) {
    scope.postMessage({
      id: job.id,
      kind: 'error',
      message: error instanceof Error ? error.message : String(error)
    })
  }
}
