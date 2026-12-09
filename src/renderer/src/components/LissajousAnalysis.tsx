import { useIntegerPreference, usePreference } from '../user-preferences'
import { useRef } from 'react'
import { Numeric } from './XYNumberInput'
import { formatDecimalValue as format } from '../plot-display'
import { defaultTrigger } from '../lissajous/analysis'
import { downloadXYBlob, type useXYEngine } from '../lissajous/use-xy-engine'

export type XYTool = 'cursors' | 'fit' | 'capture' | 'record'
type Engine = ReturnType<typeof useXYEngine>
type Props = {
  engine: Engine
  tab: XYTool
  onTabChange: (tab: XYTool) => void
  measuring: boolean
  onMeasuringChange: (enabled: boolean) => void
  activeCursor: 'a' | 'b'
  onCursorChange: (which: 'a' | 'b') => void
  onStart: () => void
  onLoad: () => void
}
const tools: [XYTool, string][] = [
  ['cursors', 'XY 游标'],
  ['fit', '圆 / 椭圆'],
  ['capture', '超差抓取'],
  ['record', '录制回放']
]

export function LissajousAnalysisTools(props: Props): React.JSX.Element {
  const { engine, tab } = props
  const [trigger, setTrigger] = usePreference('xy.trigger', defaultTrigger)
  const [recordLimit, setRecordLimit] = useIntegerPreference('xy.recordLimit', 1000000, 1, 1000000)
  const file = useRef<HTMLInputElement>(null)
  const state = engine.analysis
  const replaying = state.mode === 'replay'
  const loadSource = (source: 'recording' | 'capture'): void => {
    props.onLoad()
    engine.command({ type: 'load-source', source })
    props.onTabChange('record')
  }
  return (
    <div className="xy-analysis-tools">
      <div className="xy-tool-tabs" role="group" aria-label="分析工具">
        {tools.map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={tab === id}
            data-testid={`xy-tool-${id}`}
            onClick={() => props.onTabChange(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {engine.busy && (
        <p className="xy-note" role="status">
          正在后台处理原始样本…采集继续运行。
        </p>
      )}
      {engine.notice && (
        <p className="xy-warning" role="status">
          {engine.notice}
        </p>
      )}
      {tab === 'cursors' && (
        <section className="xy-tool-card">
          <h4>XY 测量游标</h4>
          <label className="xy-check">
            <input
              type="checkbox"
              checked={props.measuring}
              onChange={(event) => props.onMeasuringChange(event.target.checked)}
            />
            启用 A / B 游标
          </label>
          <div className="xy-tool-actions">
            {(['a', 'b'] as const).map((which) => (
              <button
                key={which}
                type="button"
                aria-pressed={props.activeCursor === which}
                onClick={() => {
                  props.onMeasuringChange(true)
                  props.onCursorChange(which)
                }}
              >
                选择 {which.toUpperCase()}
              </button>
            ))}
            <button type="button" onClick={() => engine.command({ type: 'clear-cursors' })}>
              清除游标
            </button>
          </div>
          <p className="xy-note">
            点击或拖动吸附到原始采样点；拖动已有标记可调整位置。按住 Alt 拖动可平移画面。
          </p>
          <XYCursorResults engine={engine} />
        </section>
      )}
      {tab === 'fit' && (
        <section className="xy-tool-card">
          <h4>原始样本拟合</h4>
          <div className="xy-tool-actions">
            <button
              type="button"
              data-testid="xy-fit-circle"
              disabled={engine.busy}
              onClick={() => engine.fitShape('circle')}
            >
              拟合圆
            </button>
            <button
              type="button"
              data-testid="xy-fit-ellipse"
              disabled={engine.busy}
              onClick={() => engine.fitShape('ellipse')}
            >
              拟合椭圆
            </button>
            <button
              type="button"
              disabled={!engine.fit}
              onClick={() => engine.command({ type: 'fit-result', result: null })}
            >
              清除拟合
            </button>
          </div>
          <p className="xy-note">
            使用当前视窗全部原始有效点，紫色线为拟合快照。锁定参考保持不变。
          </p>
          <XYFitResults engine={engine} />
        </section>
      )}
      {tab === 'capture' && (
        <section className="xy-tool-card">
          <h4>超差触发抓取</h4>
          <div className="xy-two-columns">
            <Numeric
              label="触发偏差阈值"
              value={trigger.threshold}
              min={0}
              onChange={(threshold) => setTrigger({ ...trigger, threshold })}
            />
            <Numeric
              label="持续时间 / ms"
              value={trigger.holdMs}
              min={0}
              onChange={(holdMs) => setTrigger({ ...trigger, holdMs })}
            />
            <Numeric
              label="触发前 / s"
              value={trigger.before}
              min={0}
              onChange={(before) => setTrigger({ ...trigger, before })}
            />
            <Numeric
              label="触发后 / s"
              value={trigger.after}
              min={0}
              onChange={(after) => setTrigger({ ...trigger, after })}
            />
          </div>
          <Numeric
            label="抓取点数上限"
            value={trigger.capacity}
            min={1}
            max={1000000}
            step={1000}
            onChange={(capacity) => setTrigger({ ...trigger, capacity })}
          />
          <div className="xy-tool-actions">
            <button
              type="button"
              className="primary"
              data-testid="xy-trigger-arm"
              disabled={replaying}
              onClick={() => {
                engine.command({ type: 'trigger', options: trigger })
                props.onStart()
              }}
            >
              {state.trigger.status === 'complete' ? '重新布防' : '布防抓取'}
            </button>
            <button
              type="button"
              onClick={() => engine.command({ type: 'trigger', options: null })}
            >
              解除布防
            </button>
          </div>
          <p className="xy-note">
            单次触发，保留异常前后数据和截图；缺测重置持续时间。重新布防会替换上次抓取，保存文件后可再次使用。
          </p>
          <XYCaptureResults engine={engine} onLoad={() => loadSource('capture')} />
        </section>
      )}
      {tab === 'record' && (
        <section className="xy-tool-card">
          <h4>录制与文件</h4>
          <Numeric
            label="录制点数上限"
            value={recordLimit}
            min={1}
            max={1000000}
            step={1000}
            onChange={setRecordLimit}
          />
          <div className="xy-tool-actions">
            <button
              type="button"
              className="primary"
              data-testid="xy-record"
              disabled={replaying}
              onClick={() => {
                engine.command({ type: 'record', enabled: !state.recording, capacity: recordLimit })
                if (!state.recording) props.onStart()
              }}
            >
              {state.recording ? '停止录制' : '开始录制'}
            </button>
            <button
              type="button"
              data-testid="xy-load-recording"
              disabled={!state.hasRecording || state.recording}
              onClick={() => loadSource('recording')}
            >
              回放录制
            </button>
            <button type="button" disabled={engine.busy} onClick={() => file.current?.click()}>
              导入文件
            </button>
            <input
              ref={file}
              type="file"
              accept=".json,.csv"
              hidden
              data-testid="xy-import"
              aria-label="导入 XY 录制文件"
              onChange={(event) => {
                const selected = event.target.files?.[0]
                if (selected) {
                  props.onLoad()
                  engine.importFile(selected)
                }
                event.target.value = ''
              }}
            />
          </div>
          <p data-testid="xy-record-status" role="status">
            {state.recording ? '录制中' : state.hasRecording ? '片段已保留' : '尚未录制'} ·{' '}
            {state.recorded.toLocaleString()} 点
          </p>
          {state.recordFull && (
            <p className="xy-note">已达到点数上限，自动停止录制，已有样本完整保留。</p>
          )}
          <div className="xy-tool-actions">
            <button
              type="button"
              data-testid="xy-export-json"
              disabled={!state.hasRecording || engine.busy}
              onClick={() => engine.exportSession('recording', 'json')}
            >
              导出 JSON
            </button>
            <button
              type="button"
              data-testid="xy-export-csv"
              disabled={!state.hasRecording || engine.busy}
              onClick={() => engine.exportSession('recording', 'csv')}
            >
              导出 CSV
            </button>
            <button
              type="button"
              disabled={engine.busy}
              onClick={() => engine.exportSession('view', 'csv')}
            >
              导出当前视窗
            </button>
          </div>
          <p className="xy-note">
            片段暂存内存，离开工作区前请导出。文件保留完整采样精度、时间、偏差、断点和开始时的配置；界面显示四位小数。
          </p>
          {replaying && <p className="xy-note">下方「回放」面板可拖动定位、逐点查看和调整速度。</p>}
        </section>
      )}
    </div>
  )
}

export function XYCursorResults({ engine }: { engine: Engine }): React.JSX.Element {
  const { a, b } = engine.analysis.cursors
  return (
    <div className="xy-cursor-results" data-testid="xy-cursor-results">
      <table>
        <thead>
          <tr>
            <th>游标</th>
            <th>X</th>
            <th>Y</th>
            <th>时间 / s</th>
            <th>参考偏差</th>
          </tr>
        </thead>
        <tbody>
          {(
            [
              ['A', a],
              ['B', b]
            ] as const
          ).map(([name, point]) => (
            <tr key={name}>
              <td>
                {name}
                {point?.expired && '（已离开窗口）'}
              </td>
              <td>{format(point?.x)}</td>
              <td>{format(point?.y)}</td>
              <td>{format(point?.t)}</td>
              <td>{format(point?.distance)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {a && b && (
        <div className="xy-analysis-values">
          <span>ΔX {format(b.x - a.x)}</span>
          <span>ΔY {format(b.y - a.y)}</span>
          <span>Δt {format(b.t - a.t)} s</span>
          <span>点间距离 {format(Math.hypot(b.x - a.x, b.y - a.y))}</span>
        </div>
      )}
      {(!a || !b) && <p className="xy-note">启用游标后，在绘图区选取 A 和 B 两个点。</p>}
    </div>
  )
}
export function XYFitResults({ engine }: { engine: Engine }): React.JSX.Element {
  const fit = engine.fit
  if (!fit)
    return (
      <p className="xy-note" data-testid="xy-fit-result">
        选择圆或椭圆，计算当前视窗的拟合结果。
      </p>
    )
  const rows = [
    ['中心 X', fit.cx],
    ['中心 Y', fit.cy],
    [fit.kind === 'circle' ? '半径' : '长半轴', fit.major],
    ...(fit.kind === 'ellipse'
      ? [
          ['短半轴', fit.minor],
          ['倾斜角 / °', fit.angle]
        ]
      : []),
    ['RMS 径向残差', fit.rms],
    ['最大径向残差', fit.max],
    ['角度覆盖 / %', fit.coverage]
  ] as [string, number][]
  return (
    <div data-testid="xy-fit-result">
      <table>
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label}>
              <td>{label}</td>
              <td>{format(value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="xy-note">
        {fit.count.toLocaleString()} 个原始点 · {format(fit.start)}～{format(fit.end)} s · 紫色为
        {fit.kind === 'circle' ? '圆' : '椭圆'}拟合快照
      </p>
      {fit.coverage < 75 && <p className="xy-warning">轨迹角度覆盖不足，短弧拟合可能不稳定。</p>}
      {fit.kind === 'ellipse' && (
        <p className="xy-note">椭圆为归一化代数最小二乘拟合，残差为径向距离。</p>
      )}
    </div>
  )
}
export function XYCaptureResults({
  engine,
  onLoad
}: {
  engine: Engine
  onLoad: () => void
}): React.JSX.Element {
  const trigger = engine.analysis.trigger
  const names = {
    off: '未布防',
    armed: '等待持续超差',
    collecting: '正在采集触发后数据',
    complete: '抓取完成'
  }
  return (
    <div className="xy-capture-results">
      <p role="status" data-testid="xy-capture-status">
        {names[trigger.status]} · {trigger.count.toLocaleString()} 点
        {trigger.time !== null && ' · t=' + format(trigger.time) + ' s'}
      </p>
      {trigger.truncated && (
        <p className="xy-warning">受已采集历史或容量限制，前后片段未完整覆盖设置时长。</p>
      )}
      <div className="xy-tool-actions">
        <button
          type="button"
          data-testid="xy-load-capture"
          disabled={trigger.status !== 'complete'}
          onClick={onLoad}
        >
          查看抓取
        </button>
        <button
          type="button"
          disabled={trigger.status !== 'complete' || engine.busy}
          onClick={() => engine.exportSession('capture', 'json')}
        >
          导出抓取 JSON
        </button>
        <button
          type="button"
          disabled={trigger.status !== 'complete' || engine.busy}
          onClick={() => engine.exportSession('capture', 'csv')}
        >
          导出抓取 CSV
        </button>
        <button
          type="button"
          data-testid="xy-capture-png"
          disabled={!engine.captureImage}
          onClick={() => {
            if (engine.captureImage)
              downloadXYBlob(engine.captureImage, 'SerialFlow-XY-capture-' + Date.now() + '.png')
          }}
        >
          保存截图
        </button>
      </div>
    </div>
  )
}
export function XYReplayControls({
  engine,
  onLoad
}: {
  engine: Engine
  onLoad: () => void
}): React.JSX.Element {
  const replay = engine.analysis.playback
  if (!replay)
    return <p className="xy-note">选择已录制片段、抓取数据或导入 JSON / CSV 后开始回放。</p>
  return (
    <div className="xy-replay" data-testid="xy-replay">
      <strong>{replay.name}</strong>
      <span>
        {replay.index + 1} / {replay.count.toLocaleString()} 点 ·{' '}
        {format(replay.time - replay.start)} / {format(replay.end - replay.start)} s
      </span>
      <input
        type="range"
        min={0}
        max={Math.max(0, replay.count - 1)}
        step={1}
        value={replay.index}
        aria-label="回放进度"
        data-testid="xy-replay-seek"
        onChange={(event) => {
          onLoad()
          engine.command({ type: 'playback', action: 'seek', value: Number(event.target.value) })
        }}
      />
      <div className="xy-tool-actions">
        <button
          type="button"
          data-testid="xy-replay-play"
          onClick={() => {
            onLoad()
            engine.command({ type: 'playback', action: replay.playing ? 'pause' : 'play' })
          }}
        >
          {replay.playing ? '暂停回放' : '播放'}
        </button>
        <button
          type="button"
          data-testid="xy-replay-prev"
          onClick={() => {
            onLoad()
            engine.command({ type: 'playback', action: 'step', value: -1 })
          }}
        >
          上一点
        </button>
        <button
          type="button"
          data-testid="xy-replay-next"
          onClick={() => {
            onLoad()
            engine.command({ type: 'playback', action: 'step', value: 1 })
          }}
        >
          下一点
        </button>
        <select
          aria-label="回放速度"
          value={replay.speed}
          onChange={(event) =>
            engine.command({ type: 'playback', action: 'speed', value: Number(event.target.value) })
          }
        >
          {[0.25, 0.5, 1, 2, 4, 8, 16].map((speed) => (
            <option key={speed} value={speed}>
              {format(speed)}×
            </option>
          ))}
        </select>
        <button
          type="button"
          data-testid="xy-replay-live"
          onClick={() => {
            onLoad()
            engine.command({ type: 'playback', action: 'live' })
          }}
        >
          返回实时
        </button>
      </div>
      <p className="xy-note">回放使用文件内的参考和偏差，停止实时采集。返回实时后恢复原配置。</p>
    </div>
  )
}
