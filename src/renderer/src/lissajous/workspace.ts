import { XYBuffer, type Sample, type XYSettings } from './model'
import {
  DeviationTrigger,
  SampleArchive,
  maxSessionSamples,
  nearestSample,
  nearestSource,
  unpackSample,
  type AnalysisState,
  type Cursors,
  type FitResult,
  type Session,
  type TriggerOptions,
  type Viewport
} from './analysis'
import { indexAtTime } from './session'

export class XYWorkspace {
  buffer: XYBuffer
  mode: 'live' | 'replay' = 'live'
  fit: FitResult | null = null
  cursors: Cursors = { a: null, b: null }
  recording = false
  recordFull = false
  private recordingData: SampleArchive | null = null
  private recordingMeta: Omit<Session, 'data'> | null = null
  trigger: DeviationTrigger | null = null
  private captureMeta: Omit<Session, 'data'> | null = null
  private replay: Session | null = null
  private index = 0
  private playing = false
  private speed = 1
  private playOrigin = 0
  private playTime = 0
  private playIndex = 0
  private liveSettings: XYSettings
  private frozen: { data: Float64Array; firstId: number } | null = null
  constructor(public settings: XYSettings) {
    this.liveSettings = settings
    this.buffer = new XYBuffer(settings.capacity, settings.tolerance)
  }
  get viewFirstId(): number {
    return (
      this.frozen?.firstId ??
      (this.replay ? this.index - this.buffer.length + 2 : this.buffer.firstId)
    )
  }
  get isPlaying(): boolean {
    return this.playing
  }
  private metadata(name: string): Omit<Session, 'data'> {
    return {
      version: 1,
      name,
      createdAt: new Date().toISOString(),
      settings: structuredClone(this.settings)
    }
  }
  reset(settings: XYSettings): void {
    this.recording = false
    if (this.trigger && this.trigger.status !== 'complete') this.trigger = null
    this.settings = settings
    this.liveSettings = settings
    this.buffer = new XYBuffer(settings.capacity, settings.tolerance)
    this.fit = null
    this.cursors = { a: null, b: null }
    this.frozen = null
    this.replay = null
    this.mode = 'live'
    this.playing = false
  }
  push(sample: Sample): 'capture' | 'record-full' | null {
    if (this.mode !== 'live') return null
    if (this.settings.windowSeconds) this.buffer.trim(sample.t - this.settings.windowSeconds)
    this.buffer.push(sample)
    let event: 'capture' | 'record-full' | null = null
    if (this.recording && this.recordingData) {
      this.recordingData.push(sample)
      if (this.recordingData.length === this.recordingData.capacity) {
        this.recording = false
        this.recordFull = true
        event = 'record-full'
      }
    }
    if (this.trigger?.push(sample)) event = 'capture'
    return event
  }
  record(enabled: boolean, capacity: number): void {
    if (this.mode !== 'live' && enabled) throw new Error('请先返回实时采集再开始录制')
    if (enabled) {
      this.recordingData = new SampleArchive(
        Math.max(1, Math.min(maxSessionSamples, Math.round(capacity)))
      )
      this.recordingMeta = this.metadata('录制片段')
      this.recordFull = false
    }
    this.recording = enabled
  }
  arm(options: TriggerOptions | null): void {
    if (options && this.mode !== 'live') throw new Error('回放期间不能布防超差抓取')
    if (
      options &&
      (!Object.values(options).every(Number.isFinite) ||
        options.capacity < 1 ||
        options.capacity > maxSessionSamples ||
        options.before < 0 ||
        options.after < 0 ||
        options.holdMs < 0 ||
        options.threshold < 0)
    )
      throw new Error('抓取参数无效')
    this.trigger = options
      ? new DeviationTrigger({ ...options, capacity: Math.round(options.capacity) })
      : null
    this.captureMeta = options ? this.metadata('超差抓取') : null
  }
  setFrozen(frozen: boolean): void {
    if (!frozen) this.frozen = null
    else this.frozen ??= { data: this.buffer.snapshot(), firstId: this.viewFirstId }
  }
  pick(which: 'a' | 'b', x: number, y: number, viewport: Viewport): void {
    this.cursors[which] = this.frozen
      ? nearestSample(this.frozen.data, this.frozen.firstId, x, y, viewport)
      : nearestSource(this.buffer, this.viewFirstId, x, y, viewport)
  }
  snapshot(source: 'view' | 'recording' | 'capture'): Session {
    if (source === 'recording') {
      if (!this.recordingData?.length || !this.recordingMeta) throw new Error('暂无录制样本')
      return { ...this.recordingMeta, data: this.recordingData.snapshot() }
    }
    if (source === 'capture') {
      if (!this.trigger?.count || !this.captureMeta) throw new Error('暂无超差抓取数据')
      return {
        ...this.captureMeta,
        data: this.trigger.snapshot(),
        trigger: {
          ...this.trigger.options,
          at: this.trigger.time!,
          truncated: this.trigger.truncated
        }
      }
    }
    const data = this.frozen?.data.slice() ?? this.buffer.snapshot()
    if (!data.length) throw new Error('当前视窗没有有效样本')
    return { ...this.metadata(this.replay?.name ?? '当前视窗'), data }
  }
  load(session: Session): void {
    if (this.mode === 'live') this.liveSettings = this.settings
    this.recording = false
    if (this.trigger?.status !== 'complete') this.trigger = null
    this.replay = session
    this.settings = session.settings
    this.mode = 'replay'
    this.playing = false
    this.fit = null
    this.cursors = { a: null, b: null }
    this.frozen = null
    this.seek(session.data.length / 5 - 1)
  }
  private rebuild(): void {
    if (!this.replay) return
    const data = this.replay.data,
      endTime = data[this.index * 5 + 2]
    let start = Math.max(0, this.index - this.settings.capacity + 1)
    if (this.settings.windowSeconds) {
      while (start < this.index && data[start * 5 + 2] < endTime - this.settings.windowSeconds)
        start++
    }
    this.buffer = new XYBuffer(this.settings.capacity, this.settings.tolerance)
    for (let i = start; i <= this.index; i++) this.buffer.push(unpackSample(data, i))
    this.frozen = null
  }
  seek(index: number): void {
    if (!this.replay) return
    this.playing = false
    this.index = Math.max(0, Math.min(this.replay.data.length / 5 - 1, Math.round(index)))
    this.rebuild()
  }
  playback(
    action: 'play' | 'pause' | 'seek' | 'step' | 'speed' | 'live',
    value = 0,
    now = performance.now()
  ): void {
    if (action === 'live') {
      this.reset(this.liveSettings)
      return
    }
    if (!this.replay) return
    if (action === 'seek' || action === 'step') {
      this.seek(action === 'seek' ? value : this.index + value)
      return
    }
    this.advance(now)
    if (action === 'speed') this.speed = Math.max(0.1, Math.min(16, value))
    if (action === 'pause') this.playing = false
    if (action === 'play') {
      if (this.index === this.replay.data.length / 5 - 1) this.seek(0)
      this.playing = true
    }
    this.playOrigin = now
    this.playTime = this.replay.data[this.index * 5 + 2]
    this.playIndex = this.index
  }
  advance(now = performance.now()): boolean {
    if (!this.replay || !this.playing) return false
    const data = this.replay.data,
      last = data.length / 5 - 1
    const elapsed = (Math.max(0, now - this.playOrigin) / 1000) * this.speed
    const desired =
      data[last * 5 + 2] > data[2]
        ? indexAtTime(data, this.playTime + elapsed)
        : Math.min(last, this.playIndex + Math.floor(elapsed * this.settings.sampleRate))
    for (let i = this.index + 1; i <= desired; i++) this.buffer.push(unpackSample(data, i))
    this.index = desired
    if (this.settings.windowSeconds)
      this.buffer.trim(data[this.index * 5 + 2] - this.settings.windowSeconds)
    if (this.index === last) this.playing = false
    return true
  }
  state(): AnalysisState {
    const first = this.viewFirstId
    const count = this.frozen ? this.frozen.data.length / 5 : this.buffer.length
    const cursors = { ...this.cursors }
    for (const key of ['a', 'b'] as const) {
      const cursor = cursors[key]
      if (cursor)
        cursors[key] = { ...cursor, expired: cursor.id < first || cursor.id >= first + count }
    }
    const data = this.replay?.data
    return {
      mode: this.mode,
      cursors,
      recording: this.recording,
      recorded: this.recordingData?.length ?? 0,
      recordFull: this.recordFull,
      hasRecording: Boolean(this.recordingData?.length),
      trigger: {
        id: this.captureMeta?.createdAt ?? '',
        status: this.trigger?.status ?? 'off',
        count: this.trigger?.count ?? 0,
        time: this.trigger?.time ?? null,
        truncated: this.trigger?.truncated ?? false
      },
      playback: data
        ? {
            count: data.length / 5,
            index: this.index,
            start: data[2],
            end: data[data.length - 3],
            time: data[this.index * 5 + 2],
            speed: this.speed,
            playing: this.playing,
            name: this.replay!.name,
            settings: this.settings
          }
        : null
    }
  }
}
