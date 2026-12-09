import { useChoice, usePreference } from '../user-preferences'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Activity, Circle, Pause, Play, RotateCcw, Settings2, Trash2 } from 'lucide-react'
import {
  normalizeSettings,
  normalizeWave,
  presetWave,
  type Wave,
  type XYSettings
} from '../lissajous/model'
import { defaultView, type XYView } from '../lissajous/render'
import { useXYEngine } from '../lissajous/use-xy-engine'
import { useXYLayout } from '../lissajous/use-xy-layout'
import type { TargetPortOption } from '../types'
import '../assets/lissajous.css'
import { formatDecimalValue as format } from '../plot-display'

import { NumberInput, Numeric } from './XYNumberInput'
import {
  LissajousAnalysisTools,
  XYCaptureResults,
  XYCursorResults,
  XYFitResults,
  XYReplayControls,
  type XYTool
} from './LissajousAnalysis'

const storageKey = 'serialflow.lissajous'
function loadSettings(): XYSettings {
  try {
    return normalizeSettings(JSON.parse(localStorage.getItem(storageKey) || 'null'))
  } catch {
    return normalizeSettings()
  }
}
const waveFields: {
  key: keyof Wave
  label: string
  unit: string
  min: number
  max: number
  step: number
}[] = [
  { key: 'ax', label: 'X 振幅', unit: '', min: 0, max: 2, step: 0.01 },
  { key: 'ay', label: 'Y 振幅', unit: '', min: 0, max: 2, step: 0.01 },
  { key: 'fx', label: 'X 频率', unit: 'Hz', min: 0.1, max: 10, step: 0.01 },
  { key: 'fy', label: 'Y 频率', unit: 'Hz', min: 0.1, max: 10, step: 0.01 },
  { key: 'phase', label: 'Y 相位差', unit: '°', min: -180, max: 180, step: 0.1 },
  { key: 'ox', label: 'X 偏置', unit: '', min: -2, max: 2, step: 0.01 },
  { key: 'oy', label: 'Y 偏置', unit: '', min: -2, max: 2, step: 0.01 },
  { key: 'duration', label: '参考时长', unit: 's', min: 0.1, max: 10, step: 0.01 }
]
type Ranges = Partial<Record<keyof Wave, { min: number; max: number; step: number }>>
function WaveEditor({
  value,
  onChange,
  prefix,
  reference = false
}: {
  value: Wave
  onChange: (wave: Wave) => void
  prefix: string
  reference?: boolean
}): React.JSX.Element {
  const [ranges, setRanges] = useState<Ranges>(() => {
    try {
      return JSON.parse(localStorage.getItem(`serialflow.xyRanges.${prefix}`) || '{}')
    } catch {
      return {}
    }
  })
  const [locked, setLocked] = usePreference(`xy.${prefix}.locked`, false)
  const [rangesExpanded, setRangesExpanded] = usePreference(`xy.${prefix}.rangesExpanded`, false)
  const change = (key: keyof Wave, next: number): void => {
    if (!Number.isFinite(next)) return
    const update = { ...value, [key]: next }
    if (locked && key === 'fx' && value.fx) update.fy = (next * value.fy) / value.fx
    if (locked && key === 'fy' && value.fy) update.fx = (next * value.fx) / value.fy
    onChange(normalizeWave(update))
  }
  const fieldInput = (field: (typeof waveFields)[number]): React.JSX.Element => {
    const stored = ranges?.[field.key]
    const range =
      stored &&
      Number.isFinite(stored.min) &&
      Number.isFinite(stored.max) &&
      stored.min < stored.max &&
      stored.step > 0
        ? stored
        : field
    const min = Math.min(range.min, value[field.key]),
      max = Math.max(range.max, value[field.key])
    return (
      <div className={`xy-wave-field ${field.key === 'phase' ? 'wide' : ''}`} key={field.key}>
        <label htmlFor={`${prefix}-${field.key}`}>
          {field.label}
          <small>{field.unit}</small>
        </label>
        <NumberInput
          id={`${prefix}-${field.key}`}
          step="any"
          value={value[field.key]}
          onValueChange={(next) => change(field.key, next)}
        />
        <input
          aria-label={`${prefix}${field.label}滑条`}
          type="range"
          min={min}
          max={max}
          step={range.step}
          value={value[field.key]}
          style={
            { '--xy-fill': `${((value[field.key] - min) / (max - min)) * 100}%` } as CSSProperties
          }
          onChange={(event) => change(field.key, Number(event.target.value))}
        />
      </div>
    )
  }
  return (
    <div className="xy-wave-editor">
      <div className="xy-editor-heading">
        <span>快捷预设</span>
        <small>选择后可自由调节</small>
      </div>
      <div className="xy-presets" aria-label={`${prefix}预设`}>
        {(
          [
            ['line', '斜线'],
            ['circle', '圆'],
            ['ellipse', '椭圆'],
            ['lobes', '多瓣']
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => onChange(presetWave(id))}
            aria-pressed={waveFields
              .filter((field) => field.key !== 'duration')
              .every((field) => value[field.key] === presetWave(id)[field.key])}
            data-preset={`${prefix}-${id}`}
          >
            {label}
          </button>
        ))}
      </div>
      {(
        [
          ['振幅', ['ax', 'ay']],
          ['频率', ['fx', 'fy']],
          ['相位与偏置', ['phase', 'ox', 'oy']],
          ...(reference ? [['参考范围', ['duration']]] : [])
        ] as [string, string[]][]
      ).map(([title, keys]) => (
        <section className="xy-wave-group" key={title} aria-label={`${prefix}${title}`}>
          <div className="xy-group-heading">
            <strong>{title}</strong>
            {title === '频率' && (
              <label className="xy-check">
                <input
                  type="checkbox"
                  checked={locked}
                  onChange={(event) => setLocked(event.target.checked)}
                />
                锁定比值<span>{value.fy ? format(value.fx / value.fy) : '—'} : 1</span>
              </label>
            )}
          </div>
          <div className="xy-field-grid">
            {waveFields.filter((field) => keys.includes(field.key)).map(fieldInput)}
          </div>
        </section>
      ))}
      <details
        className="xy-range-settings"
        open={rangesExpanded}
        onToggle={(event) => setRangesExpanded(event.currentTarget.open)}
      >
        <summary>滑条范围与步长</summary>
        <div className="xy-range-heading">
          <span>参数</span>
          <span>下限</span>
          <span>上限</span>
          <span>步长</span>
        </div>
        {waveFields
          .filter((field) => reference || field.key !== 'duration')
          .map((field) => (
            <div className="xy-range-row" key={field.key}>
              <span>{field.label}</span>
              {(['min', 'max', 'step'] as const).map((key) => (
                <input
                  key={key}
                  aria-label={`${prefix}${field.label}${key}`}
                  type="number"
                  step="any"
                  defaultValue={format(ranges?.[field.key]?.[key] ?? field[key])}
                  onBlur={(event) => {
                    const next = {
                      min: field.min,
                      max: field.max,
                      step: field.step,
                      ...ranges?.[field.key],
                      [key]: Number(event.target.value)
                    }
                    if (
                      !Object.values(next).every(Number.isFinite) ||
                      next.min >= next.max ||
                      next.step <= 0
                    )
                      return
                    const updated = { ...ranges, [field.key]: next }
                    setRanges(updated)
                    localStorage.setItem(`serialflow.xyRanges.${prefix}`, JSON.stringify(updated))
                  }}
                />
              ))}
            </div>
          ))}
      </details>
    </div>
  )
}
export function LissajousPanel({
  active,
  ports,
  openedPorts
}: {
  active: boolean
  ports: TargetPortOption[]
  openedPorts: string[]
}): React.JSX.Element {
  const [settings, setSettings] = useState(loadSettings)
  const [draft, setDraft] = useState<Wave>(() => settings.reference)
  const [view, setView] = usePreference<XYView>('xy.view', defaultView)
  const [running, setRunning] = useState(false)
  const [frozen, setFrozen] = useState(false)
  const [showSettings, setShowSettings] = usePreference('xy.settingsExpanded', true)
  const [gainExpanded, setGainExpanded] = usePreference('xy.gainExpanded', false)
  const [captureExpanded, setCaptureExpanded] = usePreference('xy.captureExpanded', false)
  const [settingsTab, setSettingsTab] = useChoice('xy.tab', 'signal', [
    'signal',
    'reference',
    'display',
    'tools'
  ])
  const [tool, setTool] = useChoice('xy.tool', 'cursors', ['cursors', 'fit', 'capture', 'record'])
  const [detail, setDetail] = useChoice('xy.detail', 'overview', [
    'overview',
    'cursors',
    'fit',
    'capture',
    'record'
  ])
  const [measuring, setMeasuring] = useState(false)
  const [activeCursor, setActiveCursor] = useChoice('xy.activeCursor', 'a', ['a', 'b'])
  const cursorDrag = useRef<'a' | 'b' | null>(null)
  const layout = useXYLayout()
  const [storageError, setStorageError] = useState('')
  const [referenceVersion, setReferenceVersion] = useState(1)
  const drag = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null)
  const engine = useXYEngine(settings, view, draft, active, frozen, running)
  const replaying = engine.analysis.mode === 'replay'
  const displayedSettings = engine.analysis.playback?.settings ?? settings
  const chooseTool = (next: XYTool): void => {
    setTool(next)
    setDetail(next)
  }
  const prepareReplay = (): void => {
    setRunning(false)
    setFrozen(false)
    setMeasuring(false)
  }
  useEffect(() => {
    if (replaying) {
      setRunning(false)
      setFrozen(false)
      setSettingsTab('tools')
      setTool('record')
      setDetail('record')
    }
  }, [replaying, setSettingsTab, setTool, setDetail])
  const change = (patch: Partial<XYSettings>): void => {
    setFrozen(false)
    setSettings((current) => normalizeSettings({ ...current, ...patch }))
  }
  const changeView = (patch: Partial<XYView>): void =>
    setView((current) => ({ ...current, ...patch }))
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(settings))
      setStorageError('')
    } catch {
      setStorageError('配置未能保存到本机，当前会话仍可使用')
    }
  }, [settings])
  const stats = engine.overview
  const referencePending = JSON.stringify(draft) !== JSON.stringify(settings.reference)
  const rows = [
    [
      'X 峰峰值',
      Math.abs(displayedSettings.reference.ax) * 2,
      stats?.count ? stats.xmax - stats.xmin : undefined
    ],
    [
      'Y 峰峰值',
      Math.abs(displayedSettings.reference.ay) * 2,
      stats?.count ? stats.ymax - stats.ymin : undefined
    ],
    [
      'X 中心（极值中点）',
      displayedSettings.reference.ox,
      stats?.count ? (stats.xmax + stats.xmin) / 2 : undefined
    ],
    [
      'Y 中心（极值中点）',
      displayedSettings.reference.oy,
      stats?.count ? (stats.ymax + stats.ymin) / 2 : undefined
    ]
  ] as const
  const minCycles = stats
    ? stats.seconds *
      Math.min(Math.abs(displayedSettings.reference.fx), Math.abs(displayedSettings.reference.fy))
    : 0
  return (
    <section
      className="xy-panel"
      id="workspace-xy"
      role="tabpanel"
      aria-labelledby="workspace-tab-xy"
      aria-label="李萨如曲线工作区"
      hidden={!active}
    >
      <div className="workspace-toolbar">
        <div className="xy-title">
          <Activity size={18} />
          <strong>李萨如曲线</strong>
          <span className={`xy-badge ${running ? 'live' : ''}`}>
            {replaying
              ? engine.analysis.playback?.playing
                ? '回放中'
                : '回放暂停'
              : frozen
                ? '画面已冻结'
                : running
                  ? '采集中'
                  : '待机'}
          </span>
        </div>
        <div className="workspace-toolbar-actions">
          <button
            type="button"
            className="primary"
            data-testid="xy-run"
            disabled={!engine.ready}
            onClick={() => {
              if (replaying) {
                prepareReplay()
                engine.command({ type: 'playback', action: 'live' })
              } else setRunning(!running)
            }}
          >
            {running ? <Pause size={14} /> : <Play size={14} />}
            {replaying ? '返回实时' : running ? '停止采集' : '开始采集'}
          </button>
          <button
            type="button"
            data-testid="xy-freeze"
            aria-pressed={frozen}
            onClick={() => setFrozen(!frozen)}
          >
            {frozen ? '恢复显示' : '冻结显示'}
          </button>
          <button
            type="button"
            title="清空实测数据，保留参考曲线"
            data-testid="xy-clear"
            disabled={replaying}
            onClick={() => {
              engine.clear()
              setFrozen(false)
            }}
          >
            <Trash2 size={14} />
            清空
          </button>
          <button
            type="button"
            onClick={() => changeView({ auto: true, zoom: 1, panX: 0, panY: 0 })}
          >
            <RotateCcw size={14} />
            适配
          </button>
          <button
            type="button"
            aria-pressed={showSettings}
            onClick={() => setShowSettings(!showSettings)}
          >
            <Settings2 size={14} />
            设置
          </button>
          <button
            type="button"
            data-testid="xy-cursors-toggle"
            aria-pressed={measuring}
            onClick={() => {
              setMeasuring(!measuring)
              setDetail('cursors')
            }}
          >
            XY 游标
          </button>
          <button
            type="button"
            data-testid="xy-trend-toggle"
            aria-pressed={Boolean(view.trend)}
            onClick={() => changeView({ trend: !view.trend })}
          >
            误差趋势
          </button>
          <button
            type="button"
            data-testid="xy-analysis-toggle"
            onClick={() => {
              setShowSettings(true)
              setSettingsTab('tools')
            }}
          >
            分析工具
          </button>
        </div>
      </div>
      {(engine.error || storageError) && (
        <div className="xy-warning" role="alert">
          {engine.error || storageError}
        </div>
      )}
      <div
        ref={layout.bodyRef}
        style={layout.style}
        className={`xy-body ${showSettings ? '' : 'settings-hidden'}`}
      >
        <div className="xy-main">
          <div className={`xy-plots ${view.trend ? 'with-trend' : ''}`}>
            <div
              className="xy-canvas-wrap"
              ref={engine.canvasRef}
              onWheel={(event) =>
                changeView({
                  zoom: Math.max(0.05, Math.min(10000, view.zoom * Math.exp(-event.deltaY * 0.001)))
                })
              }
              onPointerDown={(event) => {
                if (event.button !== 0) return
                event.currentTarget.setPointerCapture(event.pointerId)
                if (measuring && !event.altKey) {
                  const rect = event.currentTarget.getBoundingClientRect()
                  const which =
                    engine.hitCursor(event.clientX - rect.left, event.clientY - rect.top) ??
                    activeCursor
                  cursorDrag.current = which
                  setActiveCursor(which)
                  setDetail('cursors')
                  engine.pick(which, event.clientX - rect.left, event.clientY - rect.top)
                  return
                }
                drag.current = {
                  x: event.clientX,
                  y: event.clientY,
                  panX: view.panX,
                  panY: view.panY
                }
              }}
              onPointerMove={(event) => {
                if (cursorDrag.current) {
                  const rect = event.currentTarget.getBoundingClientRect()
                  engine.pick(
                    cursorDrag.current,
                    event.clientX - rect.left,
                    event.clientY - rect.top
                  )
                  return
                }
                if (!drag.current) return
                changeView({
                  panX:
                    drag.current.panX -
                    (event.clientX - drag.current.x) /
                      Math.max(1, event.currentTarget.clientWidth - 82),
                  panY:
                    drag.current.panY +
                    (event.clientY - drag.current.y) /
                      Math.max(1, event.currentTarget.clientHeight - 68)
                })
              }}
              onPointerUp={() => {
                drag.current = null
                if (cursorDrag.current === 'a') setActiveCursor('b')
                cursorDrag.current = null
              }}
              onPointerCancel={() => {
                drag.current = null
                cursorDrag.current = null
              }}
            />
            {view.trend && (
              <canvas
                className="xy-trend"
                data-testid="xy-error-trend"
                aria-label="参考偏差随时间变化"
                ref={engine.trendRef}
              />
            )}
            {engine.analysis.trigger.status === 'complete' && (
              <button
                type="button"
                className="xy-capture-toast"
                onClick={() => {
                  setShowSettings(true)
                  setSettingsTab('tools')
                  chooseTool('capture')
                }}
              >
                超差片段已抓取 · 查看
              </button>
            )}
          </div>
          <div className="xy-legend">
            <span>
              <i style={{ borderColor: view.referenceColor, borderTopStyle: 'dashed' }} />
              锁定参考 #{referenceVersion}
            </span>
            <span>
              <i style={{ borderColor: view.color }} />
              {replaying ? '回放轨迹' : settings.source === 'serial' ? '实测轨迹' : '模拟轨迹'}
            </span>
            <span>
              <i style={{ borderColor: '#e35454' }} />
              超差
            </span>
            {view.preview && referencePending && (
              <span className="xy-preview-label">橙色：待应用参考</span>
            )}
            {engine.fit && (
              <span>
                <i style={{ borderColor: '#9333ea', borderTopStyle: 'dashed' }} />
                拟合快照
              </span>
            )}
            <small>{measuring ? '点击 / 拖动选点 · Alt 拖动平移' : '滚轮缩放 · 拖动平移'}</small>
          </div>
          <div className="xy-resizer horizontal" {...layout.separator('overview')} />
          <section className="xy-overview" aria-label="数据总览" data-testid="xy-overview">
            <div className="xy-overview-title">
              <nav className="xy-detail-tabs" aria-label="分析结果">
                {(
                  [
                    ['overview', '总览'],
                    ['cursors', '游标'],
                    ['fit', '拟合'],
                    ['capture', '抓取'],
                    ['record', '回放']
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={detail === id}
                    onClick={() => setDetail(id)}
                  >
                    {label}
                  </button>
                ))}
              </nav>
              <span>
                {replaying
                  ? engine.analysis.playback?.name
                  : settings.source === 'simulation'
                    ? '模拟数据'
                    : settings.port || '未选择串口'}{' '}
                ·{' '}
                {frozen
                  ? '冻结区间'
                  : displayedSettings.windowSeconds
                    ? `最近 ${format(displayedSettings.windowSeconds)} 秒`
                    : '当前缓存'}{' '}
                · 参考 #{referenceVersion}
              </span>
            </div>
            <div hidden={detail !== 'overview'}>
              <div className="xy-metrics">
                {[
                  ['有效采样点', stats?.count.toLocaleString() ?? '0'],
                  ['平均轨迹偏差', stats?.count ? format(stats.mean) : '—'],
                  ['最大轨迹偏差', stats?.count ? format(stats.max) : '—'],
                  ['容差内占比', stats?.count ? `${format(stats.within * 100)}%` : '—']
                ].map(([label, value]) => (
                  <div key={label}>
                    <span>{label}</span>
                    <strong
                      data-metric={label}
                      className={value.length > 18 ? 'xy-long-number' : undefined}
                      title={value}
                    >
                      {value}
                    </strong>
                  </div>
                ))}
              </div>
              <table>
                <thead>
                  <tr>
                    <th>指标</th>
                    <th>预设值</th>
                    <th>
                      {replaying
                        ? '回放值'
                        : settings.source === 'simulation'
                          ? '模拟值'
                          : '实测值'}
                    </th>
                    <th>差值</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(([label, expected, actual]) => (
                    <tr key={label}>
                      <td>{label}</td>
                      <td>{format(expected)}</td>
                      <td>{format(actual)}</td>
                      <td>
                        {actual === undefined
                          ? '—'
                          : `${actual - expected > 0 ? '+' : ''}${format(actual - expected)}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="xy-stat-foot">
                <span>
                  区间 {format(stats?.seconds)} s · 观测采样率 {format(stats?.rate)} Hz · RMS 偏差{' '}
                  {stats?.count ? format(stats.rms) : '—'}
                </span>
                <span>
                  无效帧 {stats?.invalid ?? 0} · 丢弃 {stats?.dropped ?? 0}{' '}
                  {settings.source === 'serial' ? '字节' : '模拟点'}
                </span>
              </div>
              {stats && stats.count > 0 && minCycles < 1 && (
                <p className="xy-note">区间可能不足一个完整周期，峰峰值与中心仅反映当前窗口。</p>
              )}
              {stats && stats.approximation > 0 && (
                <p className="xy-note">
                  偏差为到参考折线的最短距离，理论离散误差上界约 {format(stats.approximation)}
                  ；参考时长定义比较范围。
                </p>
              )}
              {stats && stats.dropped > 0 && (
                <p className="xy-warning">
                  处理发生积压，已丢弃上述数据并断开轨迹；可降低输入速率或缩短参考时长。
                </p>
              )}
            </div>
            <div hidden={detail !== 'cursors'}>
              <XYCursorResults engine={engine} />
            </div>
            <div hidden={detail !== 'fit'}>
              <XYFitResults engine={engine} />
            </div>
            <div hidden={detail !== 'capture'}>
              <XYCaptureResults
                engine={engine}
                onLoad={() => {
                  prepareReplay()
                  engine.command({ type: 'load-source', source: 'capture' })
                }}
              />
            </div>
            <div hidden={detail !== 'record'}>
              <XYReplayControls engine={engine} onLoad={prepareReplay} />
            </div>
          </section>
        </div>
        <div
          className="xy-resizer vertical"
          hidden={!showSettings}
          {...layout.separator('settings')}
        />
        <aside className="xy-settings" hidden={!showSettings} aria-label="李萨如曲线设置">
          <div className="xy-settings-header">
            <strong>曲线设置</strong>
            <span>
              {settingsTab === 'signal'
                ? '信号输入与采集参数'
                : settingsTab === 'reference'
                  ? '理想基准 · 应用后锁定'
                  : settingsTab === 'display'
                    ? '坐标、轨迹与外观'
                    : '测量、拟合、抓取与录制'}
            </span>
            <nav
              className="xy-settings-tabs"
              role="tablist"
              aria-label="曲线设置分类"
              onKeyDown={(event) => {
                const tabs = (
                  replaying ? ['display', 'tools'] : ['signal', 'reference', 'display', 'tools']
                ) as readonly ('signal' | 'reference' | 'display' | 'tools')[]
                const index = tabs.indexOf(settingsTab)
                if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
                event.preventDefault()
                const next =
                  tabs[
                    event.key === 'Home'
                      ? 0
                      : event.key === 'End'
                        ? tabs.length - 1
                        : (index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length
                  ]
                setSettingsTab(next)
                event.currentTarget
                  .querySelector<HTMLButtonElement>(`#xy-settings-tab-${next}`)
                  ?.focus()
              }}
            >
              {(
                [
                  ['signal', '信号'],
                  ['reference', '参考'],
                  ['display', '显示'],
                  ['tools', '分析']
                ] as const
              ).map(([id, title]) => (
                <button
                  key={id}
                  id={`xy-settings-tab-${id}`}
                  type="button"
                  role="tab"
                  disabled={replaying && (id === 'signal' || id === 'reference')}
                  aria-selected={settingsTab === id}
                  aria-controls={`xy-settings-${id}`}
                  tabIndex={settingsTab === id ? 0 : -1}
                  onClick={() => setSettingsTab(id)}
                >
                  {title}
                </button>
              ))}
            </nav>
          </div>
          <section
            className="xy-settings-section"
            id="xy-settings-signal"
            role="tabpanel"
            aria-labelledby="xy-settings-tab-signal"
            hidden={settingsTab !== 'signal'}
          >
            <div className="xy-settings-section-title">
              <Activity size={14} />
              信号与采集
            </div>
            <div className="xy-settings-content">
              <label className="xy-input-label">
                数据源
                <select
                  aria-label="XY 数据源"
                  value={settings.source}
                  onChange={(event) =>
                    change({ source: event.target.value as XYSettings['source'] })
                  }
                >
                  <option value="simulation">参数模拟</option>
                  <option value="serial">串口接收</option>
                </select>
              </label>
              {settings.source === 'serial' ? (
                <>
                  <label className="xy-input-label">
                    接收串口
                    <select
                      aria-label="XY 接收串口"
                      value={settings.port}
                      onChange={(event) => change({ port: event.target.value })}
                    >
                      <option value="">选择串口</option>
                      {ports.map((port) => (
                        <option key={port.path} value={port.path}>
                          {port.name} · {port.path}
                        </option>
                      ))}
                    </select>
                  </label>
                  <p className="xy-note">
                    {openedPorts.includes(settings.port)
                      ? '串口已打开'
                      : '在左侧打开串口后接收；也可先开始采集等待连接。'}{' '}
                    XY 采集独立于收发页暂停和曲线勾选。
                  </p>
                  <label className="xy-input-label">
                    分帧方式
                    <select
                      value={settings.receive.mode}
                      onChange={(event) =>
                        change({
                          receive: {
                            ...settings.receive,
                            mode: event.target.value as 'delimiter' | 'chunk'
                          }
                        })
                      }
                    >
                      <option value="delimiter">文本分隔符（支持拆包、粘包）</option>
                      <option value="chunk">接收块（每块为完整文本帧）</option>
                    </select>
                  </label>
                  {settings.receive.mode === 'delimiter' && (
                    <label className="xy-input-label">
                      分隔符
                      <input
                        aria-label="XY 分隔符"
                        value={settings.receive.delimiter}
                        onChange={(event) =>
                          change({
                            receive: { ...settings.receive, delimiter: event.target.value }
                          })
                        }
                      />
                    </label>
                  )}
                  <div className="xy-two-columns">
                    {(['x', 'y'] as const).map((axis) => (
                      <label className="xy-input-label" key={axis}>
                        {axis.toUpperCase()} 字段
                        <input
                          aria-label={`XY ${axis.toUpperCase()}字段`}
                          value={settings.receive[axis]}
                          onChange={(event) =>
                            change({ receive: { ...settings.receive, [axis]: event.target.value } })
                          }
                        />
                      </label>
                    ))}
                  </div>
                  <p className="xy-note">
                    支持 X=0.3,Y=0.7；纯数值 0.3,0.7 选择 CH1 / CH2。同帧配对，缺测断线。
                  </p>
                  <label className="xy-input-label">
                    时间源
                    <select
                      value={settings.receive.clock}
                      onChange={(event) =>
                        change({
                          receive: {
                            ...settings.receive,
                            clock: event.target.value as 'receive' | 'period' | 'device'
                          }
                        })
                      }
                    >
                      <option value="receive">电脑接收时间</option>
                      <option value="period">固定采样率</option>
                      <option value="device">设备时间字段</option>
                    </select>
                  </label>
                  {settings.receive.clock === 'period' && (
                    <Numeric
                      label="设备采样率 / Hz"
                      value={settings.receive.rate}
                      onChange={(rate) => change({ receive: { ...settings.receive, rate } })}
                    />
                  )}
                  {settings.receive.clock === 'device' && (
                    <>
                      <label className="xy-input-label">
                        时间字段
                        <input
                          value={settings.receive.timeField}
                          onChange={(event) =>
                            change({
                              receive: { ...settings.receive, timeField: event.target.value }
                            })
                          }
                        />
                      </label>
                      <Numeric
                        label="每时间单位 / 秒"
                        value={settings.receive.timeScale}
                        onChange={(timeScale) =>
                          change({ receive: { ...settings.receive, timeScale } })
                        }
                      />
                    </>
                  )}
                  <details
                    open={gainExpanded}
                    onToggle={(event) => setGainExpanded(event.currentTarget.open)}
                  >
                    <summary>通道增益与偏置</summary>
                    <div className="xy-two-columns">
                      {(['gx', 'gy', 'bx', 'by'] as const).map((key) => (
                        <Numeric
                          key={key}
                          label={{ gx: 'X 增益', gy: 'Y 增益', bx: 'X 偏置', by: 'Y 偏置' }[key]}
                          value={settings.receive[key]}
                          onChange={(n) => change({ receive: { ...settings.receive, [key]: n } })}
                        />
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        change({
                          receive: {
                            ...settings.receive,
                            x: settings.receive.y,
                            y: settings.receive.x,
                            gx: settings.receive.gy,
                            gy: settings.receive.gx,
                            bx: settings.receive.by,
                            by: settings.receive.bx
                          }
                        })
                      }
                    >
                      交换 X / Y
                    </button>
                  </details>
                  {stats?.latest && (
                    <div className="xy-frame-preview">
                      <small>最近一帧</small>
                      <code>{stats.latest}</code>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <WaveEditor
                    prefix="模拟"
                    value={settings.simulation}
                    onChange={(simulation) => change({ simulation })}
                  />
                  {settings.sampleRate <
                    Math.max(Math.abs(settings.simulation.fx), Math.abs(settings.simulation.fy)) *
                      20 && <p className="xy-note">每周期采样点较少，轨迹可能出现折线或混叠。</p>}
                  <button
                    type="button"
                    onClick={() => change({ simulation: { ...settings.reference } })}
                  >
                    使用锁定参考参数模拟
                  </button>
                </>
              )}
              <details
                className="xy-capture-settings"
                open={captureExpanded}
                onToggle={(event) => setCaptureExpanded(event.currentTarget.open)}
              >
                <summary>采样与缓存</summary>
                <div className="xy-capture-content">
                  {settings.source === 'simulation' && (
                    <Numeric
                      label="模拟采样率 / Hz"
                      value={settings.sampleRate}
                      onChange={(sampleRate) => change({ sampleRate })}
                    />
                  )}
                  <Numeric
                    label="统计窗口 / 秒（0 = 当前缓存）"
                    value={settings.windowSeconds}
                    min={0}
                    onChange={(windowSeconds) => change({ windowSeconds })}
                  />
                  <Numeric
                    label="原始样本容量"
                    value={settings.capacity}
                    min={100}
                    max={1000000}
                    step={1000}
                    onChange={(capacity) => change({ capacity })}
                  />
                </div>
              </details>
              <p className="xy-note">
                模拟参数连续生效，保留轨迹与统计。其他采集配置改变时开启新一轮统计；冻结期间继续采集。
              </p>
            </div>
          </section>
          <section
            className="xy-settings-section"
            id="xy-settings-reference"
            role="tabpanel"
            aria-labelledby="xy-settings-tab-reference"
            hidden={settingsTab !== 'reference'}
          >
            <div className="xy-settings-section-title">
              <Circle size={14} />
              理想参考曲线 <span className="xy-locked">已锁定 #{referenceVersion}</span>
            </div>
            <div className="xy-settings-content">
              <WaveEditor
                prefix="参考"
                value={draft}
                onChange={(wave) => {
                  setDraft(wave)
                  changeView({ preview: true })
                }}
                reference
              />
              <label className="xy-check">
                <input
                  type="checkbox"
                  checked={view.preview}
                  onChange={(event) => changeView({ preview: event.target.checked })}
                />
                显示参数预览（橙色）
              </label>
              <button
                type="button"
                className="primary xy-apply"
                data-testid="xy-apply-reference"
                onClick={() => {
                  change({ reference: { ...draft } })
                  setReferenceVersion((current) => current + 1)
                  changeView({ preview: false })
                }}
              >
                应用并锁定参考 · 新一轮统计
              </button>
              {referencePending && <p className="xy-note">参数已修改，当前比较仍使用锁定参考。</p>}
              <Numeric
                label="允许轨迹偏差（坐标单位）"
                value={settings.tolerance}
                min={0}
                onChange={(tolerance) => change({ tolerance })}
              />
            </div>
          </section>
          <section
            className="xy-settings-section"
            id="xy-settings-display"
            role="tabpanel"
            aria-labelledby="xy-settings-tab-display"
            hidden={settingsTab !== 'display'}
          >
            <div className="xy-settings-section-title">
              <Settings2 size={14} />
              坐标与显示
            </div>
            <div className="xy-settings-content">
              {(
                [
                  ['reference', '显示锁定参考'],
                  ['tolerance', '显示容差带'],
                  ['equal', 'X / Y 等比例刻度'],
                  ['fade', '轨迹余辉'],
                  ['points', '散点模式'],
                  ['auto', '自动量程'],
                  ['trend', '显示误差趋势'],
                  ['fitted', '显示拟合曲线']
                ] as const
              ).map(([key, label]) => (
                <label className="xy-check" key={key}>
                  <input
                    type="checkbox"
                    checked={view[key]}
                    onChange={(event) => changeView({ [key]: event.target.checked })}
                  />
                  {label}
                </label>
              ))}
              {!view.auto && (
                <div className="xy-two-columns">
                  {(['xmin', 'xmax', 'ymin', 'ymax'] as const).map((key) => (
                    <Numeric
                      key={key}
                      label={key}
                      value={view[key]}
                      onChange={(n) => {
                        const next = { ...view, [key]: n }
                        if (next.xmin < next.xmax && next.ymin < next.ymax) changeView({ [key]: n })
                      }}
                    />
                  ))}
                </div>
              )}
              <Numeric
                label="线宽 / px"
                value={view.lineWidth}
                min={0.5}
                max={8}
                step={0.5}
                onChange={(lineWidth) =>
                  changeView({ lineWidth: Math.max(0.5, Math.min(8, lineWidth)) })
                }
              />
              <label className="xy-input-label">
                轨迹颜色
                <input
                  type="color"
                  value={view.color}
                  onChange={(event) => changeView({ color: event.target.value })}
                />
              </label>
              <label className="xy-input-label">
                参考颜色
                <input
                  type="color"
                  value={view.referenceColor}
                  onChange={(event) => changeView({ referenceColor: event.target.value })}
                />
              </label>
              {!view.equal && (
                <p className="xy-note">
                  非等比例刻度会改变视觉形状；任意参考的容差带仅在等比例刻度下绘制。
                </p>
              )}
            </div>
          </section>
          <section
            className="xy-settings-section"
            id="xy-settings-tools"
            role="tabpanel"
            aria-labelledby="xy-settings-tab-tools"
            hidden={settingsTab !== 'tools'}
          >
            <div className="xy-settings-section-title">
              <Settings2 size={14} />
              测量与分析
            </div>
            <div className="xy-settings-content">
              <LissajousAnalysisTools
                engine={engine}
                tab={tool}
                onTabChange={chooseTool}
                measuring={measuring}
                onMeasuringChange={setMeasuring}
                activeCursor={activeCursor}
                onCursorChange={setActiveCursor}
                onStart={() => setRunning(true)}
                onLoad={prepareReplay}
              />
            </div>
          </section>
        </aside>
      </div>
      <div className="workspace-statusbar xy-status">
        <span>{engine.backend} · 画面最多 30 Hz · 总览 4 Hz · 原始样本统计</span>
        <span>形状偏差，不代表时间或相位误差</span>
      </div>
    </section>
  )
}
