import { usePreference } from '../user-preferences'
import { memo, useEffect, useRef, useState } from 'react'
import {
  espChips,
  type FirmwareFamily,
  type FirmwareListenState,
  type FirmwareRequest,
  type FirmwareState,
  type FirmwareTool
} from '@common/firmware'

import { serialPortLabel, type SerialPortInfo } from '@common/serial-port'

const storageKey = 'serialflow.firmware.settings.v1'
const defaults: FirmwareRequest = {
  family: 'stm32',
  transport: 'uart',
  port: '',
  probe: '',
  chip: 'auto',
  baudRate: 115200,
  files: [],
  verify: true,
  reset: true,
  restorePort: false,
  listenForC: false,
  eraseAll: false,
  manualBoot: false,
  connectMode: 'NORMAL',
  toolPath: ''
}
function loadSettings(): { request: FirmwareRequest; tools: Record<FirmwareFamily, string> } {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || '{}')
    const family = saved.family === 'tft' ? 'tft' : saved.family === 'esp32' ? 'esp32' : 'stm32'
    const tools = {
      tft: '',
      stm32: typeof saved.tools?.stm32 === 'string' ? saved.tools.stm32 : '',
      esp32: typeof saved.tools?.esp32 === 'string' ? saved.tools.esp32 : ''
    }
    return {
      tools,
      request: {
        ...defaults,
        family,
        port: typeof saved.port === 'string' ? saved.port : '',
        probe: typeof saved.probe === 'string' ? saved.probe : '',
        files: Array.isArray(saved.files)
          ? saved.files
              .slice(0, 16)
              .filter(
                (file: FirmwareRequest['files'][number]) =>
                  file &&
                  typeof file.path === 'string' &&
                  typeof file.name === 'string' &&
                  typeof file.address === 'string' &&
                  Number.isSafeInteger(file.size) &&
                  file.size >= 0
              )
          : [],
        eraseAll: family !== 'tft' && saved.transport !== 'ymodem' && saved.eraseAll === true,
        tftUseDetectedBaud: saved.tftUseDetectedBaud !== false,
        transport:
          family === 'stm32' && ['swd', 'ymodem'].includes(saved.transport)
            ? saved.transport
            : 'uart',
        baudRate:
          Number.isInteger(saved.baudRate) && saved.baudRate >= 1200 && saved.baudRate <= 3000000
            ? saved.baudRate
            : 115200,
        chip: espChips.includes(saved.chip) ? saved.chip : 'auto',
        verify: family === 'tft' || saved.transport === 'ymodem' ? false : saved.verify !== false,
        reset: family === 'tft' || saved.transport === 'ymodem' ? false : saved.reset !== false,
        restorePort: saved.restorePort === true,
        listenForC: false,
        manualBoot: family === 'esp32' && saved.manualBoot === true,
        connectMode: saved.connectMode === 'UR' ? 'UR' : 'NORMAL',
        toolPath: tools[family]
      }
    }
  } catch {
    return { request: defaults, tools: { stm32: '', esp32: '', tft: '' } }
  }
}
const errorText = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error)).replace(
    /^Error invoking remote method '[^']+': (?:Error: )?/,
    ''
  )
const formatBytes = (bytes: number): string =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`

export const FirmwareFlashPanel = memo(function FirmwareFlashPanel({
  openedPorts
}: {
  openedPorts: string[]
}): React.JSX.Element {
  const [initial] = useState(loadSettings)
  const [request, setRequest] = useState(initial.request)
  const [toolPaths, setToolPaths] = useState(initial.tools)
  const [ports, setPorts] = useState<SerialPortInfo[]>([])
  const [probes, setProbes] = useState<string[]>([])
  const [tool, setTool] = useState<FirmwareTool | null>(null)
  const [state, setState] = useState<FirmwareState | null>(null)
  const [listenState, setListenState] = useState<FirmwareListenState | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [advanced, setAdvanced] = usePreference('firmware.advanced', false)
  const [showLogs, setShowLogs] = usePreference('firmware.showLogs', false)
  const [now, setNow] = useState(() => Date.now())
  const logRef = useRef<HTMLPreElement>(null)
  const toolSequence = useRef(0)
  const busy = pending || Boolean(state?.busy)
  const serial = request.transport !== 'swd'
  const ymodem = request.transport === 'ymodem'
  const tft = request.family === 'tft'
  const native = ymodem || tft
  const listening = Boolean(listenState && listenState.status !== 'error')
  const stm = request.family === 'stm32'
  const patch = (values: Partial<FirmwareRequest>): void =>
    setRequest((current) => ({ ...current, ...values }))
  useEffect(() => {
    if (busy || listening) return
    setRequest((current) => {
      if (current.transport === 'swd' || current.port || openedPorts.length !== 1) return current
      return { ...current, port: openedPorts[0] }
    })
  }, [openedPorts, busy, listening])
  const perform = async (work: () => Promise<void>): Promise<void> => {
    setPending(true)
    setError('')
    try {
      await work()
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setPending(false)
    }
  }

  useEffect(() => {
    let alive = true
    let received = false
    let receivedListen = false
    const unsubscribePorts = window.api.onPortsChanged(setPorts)
    const unsubscribe = window.api.onFirmwareProgress((next) => {
      received = true
      setState(next)
      if (next.outcome === 'error' || (next.operation === 'detect' && !next.busy)) setShowLogs(true)
    })
    const unsubscribeListen = window.api.onFirmwareListen((next) => {
      receivedListen = true
      setListenState(next)
      if (!next || next.status === 'error')
        setRequest((current) => ({ ...current, listenForC: false }))
      if (next?.status === 'error') setError(next.error || 'Ymodem 监听失败')
    })
    void window.api
      .getFirmwareListenState()
      .then((next) => {
        if (!alive || receivedListen) return
        setListenState(next)
        if (next && next.status !== 'error')
          setRequest((current) => ({
            ...current,
            family: 'stm32',
            transport: 'ymodem',
            port: next.port,
            baudRate: next.baudRate,
            verify: false,
            reset: false,
            listenForC: true
          }))
      })
      .catch((cause) => {
        if (alive) setError(errorText(cause))
      })
    void window.api
      .getFirmwareState()
      .then((next) => {
        if (alive && !received) setState(next)
      })
      .catch((cause) => {
        if (alive) setError(errorText(cause))
      })
    void window.api
      .listPorts()
      .then((next) => {
        if (alive) setPorts(next)
      })
      .catch((cause) => {
        if (alive) setError(errorText(cause))
      })
    return () => {
      alive = false
      unsubscribe()
      unsubscribeListen()
      unsubscribePorts()
    }
  }, [setShowLogs])

  useEffect(() => {
    const sequence = ++toolSequence.current
    if (request.transport === 'ymodem' || request.family === 'tft') {
      setTool(null)
      return
    }
    void window.api
      .getFirmwareTool(request.family, request.toolPath)
      .then((next) => {
        if (sequence === toolSequence.current) setTool(next)
      })
      .catch((cause) => {
        if (sequence === toolSequence.current) setError(errorText(cause))
      })
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps -- This is a request generation counter, not a DOM ref; invalidate pending requests.
      toolSequence.current++
    }
  }, [request.family, request.toolPath, request.transport])

  useEffect(() => {
    const settings = {
      family: request.family,
      transport: request.transport,
      port: request.port,
      probe: request.probe,
      eraseAll: request.eraseAll,
      files: request.files,
      baudRate: request.baudRate,
      tftUseDetectedBaud: request.tftUseDetectedBaud !== false,
      chip: request.chip,
      verify: request.verify,
      reset: request.reset,
      restorePort: request.restorePort,
      manualBoot: request.manualBoot,
      connectMode: request.connectMode
    }
    try {
      localStorage.setItem(storageKey, JSON.stringify({ ...settings, tools: toolPaths }))
    } catch {
      /* Optional preference persistence. */
    }
  }, [request, toolPaths])
  useEffect(() => {
    if (!state?.busy) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [state?.busy])
  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [state?.logs, showLogs])

  const changeFamily = (family: FirmwareFamily): void => {
    setTool(null)
    patch({
      family,
      transport: 'uart',
      files: [],
      toolPath: toolPaths[family],
      eraseAll: false,
      verify: family !== 'tft',
      reset: family === 'esp32',
      manualBoot: false,
      listenForC: false
    })
    setError('')
  }
  const refresh = (): Promise<void> =>
    perform(async () => {
      if (serial) setPorts(await window.api.listPorts())
      else {
        const next = await window.api.listFirmwareProbes(request.toolPath)
        setProbes(next)
        patch({
          probe: next.includes(request.probe) ? request.probe : next.length === 1 ? next[0] : ''
        })
        if (!next.length) setError('未检测到 ST-LINK，请检查连接、供电与驱动')
      }
    })
  const chooseFiles = (): Promise<void> =>
    perform(async () => {
      const files = await window.api.chooseFirmwareFiles(request.family, request.transport)
      if (files.length)
        patch({ files: stm || tft ? files : [...request.files, ...files].slice(0, 16) })
    })
  const chooseTool = (): Promise<void> =>
    perform(async () => {
      const path = await window.api.chooseFirmwareTool(request.family)
      if (path) {
        setTool(null)
        setToolPaths((current) => ({ ...current, [request.family]: path }))
        patch({ toolPath: path })
      }
    })
  const start = (operation: 'detect' | 'flash'): Promise<void> =>
    perform(async () => {
      const id = await window.api.startFirmware(request, operation)
      if (id) {
        setState(await window.api.getFirmwareState())
        setShowLogs(operation === 'detect')
      }
    })
  const toggleListen = (enabled: boolean): Promise<void> =>
    perform(async () => {
      if (enabled) {
        await window.api.startFirmwareListen({ ...request, listenForC: true })
        patch({ listenForC: true })
      } else {
        await window.api.stopFirmwareListen()
        patch({ listenForC: false })
      }
    })
  const targetReady = serial
    ? openedPorts.includes(request.port) || (listening && listenState?.port === request.port)
    : probes.includes(request.probe)
  const filesReady =
    request.files.length > 0 &&
    request.files.every((file) =>
      tft
        ? /\.tft$/i.test(file.path)
        : ymodem
          ? /\.bin$/i.test(file.path)
          : /\.hex$/i.test(file.path) || /^(0x[0-9a-f]+|\d+)$/i.test(file.address.trim())
    )
  const elapsed = state
    ? Math.max(0, Math.round(((state.finishedAt || now) - state.startedAt) / 1000))
    : 0
  const progressPercent =
    state?.percent ??
    (state?.totalBytes !== undefined && state.transferredBytes !== undefined
      ? Math.floor((state.transferredBytes * 100) / state.totalBytes)
      : null)
  const statusTone = error
    ? 'error'
    : listening
      ? listenState?.status === 'ready'
        ? 'success'
        : 'active'
      : state?.busy
        ? 'active'
        : state?.outcome || 'idle'
  const statusLabel =
    error ||
    (listening
      ? listenState?.status === 'ready'
        ? `已收到并回复 0x43（${listenState.receivedCount} 次），可以开始烧录`
        : listenState?.status === 'opening'
          ? '正在打开 Ymodem 监听串口…'
          : '正在监听设备发来的 0x43…'
      : state?.phase || '就绪：选择设备与固件后开始烧录')
  const statusIcon =
    statusTone === 'success'
      ? '✓'
      : statusTone === 'error'
        ? '!'
        : statusTone === 'cancelled'
          ? '×'
          : '•'

  return (
    <section className="firmware-panel" aria-label="固件烧录">
      <div className="firmware-scroll">
        <fieldset disabled={busy} className="firmware-fields">
          <div className="firmware-row">
            <label>
              芯片
              <select
                aria-label="芯片系列"
                disabled={listening}
                value={request.family}
                onChange={(e) => changeFamily(e.target.value as FirmwareFamily)}
              >
                <option value="stm32">STM32</option>
                <option value="esp32">ESP32 系列</option>
                <option value="tft">串口屏（TFT）</option>
              </select>
            </label>
            <label>
              方式
              <select
                aria-label="烧录方式"
                disabled={listening}
                value={request.transport}
                onChange={(e) => {
                  const transport = e.target.value as FirmwareRequest['transport']
                  patch({
                    transport,
                    files: [],
                    verify: !tft && transport !== 'ymodem',
                    reset: false,
                    eraseAll: false
                  })
                }}
              >
                <option value="uart">{tft ? 'UART（串口屏）' : 'UART（芯片内置）'}</option>
                {stm && <option value="ymodem">Ymodem（设备升级）</option>}
                {stm && <option value="swd">ST-LINK / SWD</option>}
              </select>
            </label>
            {serial ? (
              <label>
                端口
                <select
                  aria-label="烧录串口"
                  disabled={listening}
                  value={targetReady || busy ? request.port : ''}
                  onChange={(e) => patch({ port: e.target.value })}
                >
                  <option value="">选择已打开串口</option>
                  {request.port && !openedPorts.includes(request.port) && (busy || listening) && (
                    <option value={request.port}>{request.port} · 烧录占用中</option>
                  )}
                  {openedPorts.map((path) => (
                    <option key={path} value={path}>
                      {ports.find((port) => port.path === path)
                        ? serialPortLabel(ports.find((port) => port.path === path)!)
                        : path}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <label>
                探针
                <select
                  aria-label="ST-LINK 探针"
                  value={request.probe}
                  onChange={(e) => patch({ probe: e.target.value })}
                >
                  <option value="">选择探针</option>
                  {request.probe && !probes.includes(request.probe) && (
                    <option value={request.probe}>{request.probe} · 待检测</option>
                  )}
                  {probes.map((probe) => (
                    <option key={probe}>{probe}</option>
                  ))}
                </select>
              </label>
            )}
            <button onClick={() => void refresh()}>刷新</button>
            {tft && (
              <>
                <label>
                  <input
                    type="checkbox"
                    checked={request.tftUseDetectedBaud !== false}
                    onChange={(e) => patch({ tftUseDetectedBaud: e.target.checked })}
                  />
                  使用联机波特率下载
                </label>
                <button
                  title="先验证 115200 波特率联机，再进入下载模式"
                  onClick={() => patch({ tftUseDetectedBaud: false, baudRate: 115200 })}
                >
                  高速 115200
                </button>
                {request.tftUseDetectedBaud === false && (
                  <label>
                    下载波特率
                    <input
                      aria-label="烧录波特率"
                      type="number"
                      min="1200"
                      max="3000000"
                      value={request.baudRate}
                      onChange={(e) => patch({ baudRate: Number(e.target.value) })}
                    />
                  </label>
                )}
              </>
            )}
            {request.family === 'esp32' && (
              <label>
                型号
                <select
                  aria-label="ESP32 型号"
                  value={request.chip}
                  onChange={(e) => patch({ chip: e.target.value })}
                >
                  {espChips.map((chip) => (
                    <option key={chip} value={chip}>
                      {chip === 'auto' ? '自动识别' : chip.toUpperCase()}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button onClick={() => void chooseFiles()}>
              {tft ? '选择 TFT' : stm ? '选择固件' : '添加 BIN'}
            </button>
            <button
              className="firmware-link"
              aria-expanded={advanced}
              onClick={() => setAdvanced(!advanced)}
            >
              高级设置 {advanced ? '▴' : '▾'}
            </button>
          </div>
          {request.files.length === 0 ? (
            <p className="firmware-hint">
              {tft
                ? '请选择与屏幕型号匹配的 TFT 文件，无需填写地址。'
                : stm
                  ? ymodem
                    ? '请选择 BIN 固件；设备 Bootloader 决定写入地址。'
                    : '请选择 HEX 或 BIN 固件，HEX 地址从文件读取。'
                  : '添加一个合并 BIN，或多个分区 BIN；请按构建产物填写每个文件的写入地址。'}
            </p>
          ) : (
            <div className="firmware-files">
              {request.files.map((file, index) => (
                <div className="firmware-file" key={`${file.path}-${index}`}>
                  <span title={file.path}>
                    {file.name} <small>{(file.size / 1024).toFixed(1)} KB</small>
                  </span>
                  {!native && (
                    <label>
                      地址
                      {stm && /\.hex$/i.test(file.path) ? (
                        <span className="firmware-auto-address">从 HEX 读取</span>
                      ) : (
                        <input
                          aria-label={`${file.name} 写入地址`}
                          value={file.address}
                          placeholder="0x…（按构建配置）"
                          onChange={(e) =>
                            patch({
                              files: request.files.map((f, i) =>
                                i === index ? { ...f, address: e.target.value } : f
                              )
                            })
                          }
                        />
                      )}
                    </label>
                  )}
                  <button
                    aria-label={`移除 ${file.name}`}
                    onClick={() => patch({ files: request.files.filter((_, i) => i !== index) })}
                  >
                    移除
                  </button>
                </div>
              ))}
            </div>
          )}
          {advanced && (
            <div className="firmware-advanced">
              <div className="firmware-row">
                {serial && !tft && (
                  <label>
                    波特率
                    <input
                      aria-label="烧录波特率"
                      disabled={listening}
                      type="number"
                      min="1200"
                      max="3000000"
                      value={request.baudRate}
                      onChange={(e) => patch({ baudRate: Number(e.target.value) })}
                    />
                  </label>
                )}
                {stm && !serial && (
                  <label>
                    连接模式
                    <select
                      value={request.connectMode}
                      onChange={(e) => patch({ connectMode: e.target.value as 'NORMAL' | 'UR' })}
                    >
                      <option value="NORMAL">正常连接</option>
                      <option value="UR">复位下连接（需 NRST）</option>
                    </select>
                  </label>
                )}
                {request.family === 'esp32' && (
                  <label>
                    <input
                      type="checkbox"
                      checked={request.manualBoot}
                      onChange={(e) => patch({ manualBoot: e.target.checked })}
                    />
                    手动进入下载模式
                  </label>
                )}
                {!native && (
                  <label>
                    <input
                      type="checkbox"
                      checked={request.eraseAll}
                      onChange={(e) => patch({ eraseAll: e.target.checked })}
                    />
                    整片擦除（清除全部数据）
                  </label>
                )}
              </div>
              {!native && (
                <div className="firmware-row firmware-tool-path">
                  <span title={tool?.path || request.toolPath}>
                    {request.toolPath || tool?.path || '自动查找工具'}
                  </span>
                  <button onClick={() => void chooseTool()}>选择工具</button>
                  <button
                    onClick={() => {
                      setTool(null)
                      patch({ toolPath: '' })
                      setToolPaths((current) => ({ ...current, [request.family]: '' }))
                    }}
                  >
                    自动查找
                  </button>
                  <button
                    onClick={() =>
                      void perform(async () =>
                        setTool(await window.api.getFirmwareTool(request.family, request.toolPath))
                      )
                    }
                  >
                    重新检测
                  </button>
                </div>
              )}
            </div>
          )}
          <div className="firmware-row firmware-options">
            {ymodem && (
              <label title="勾选后占用所选串口，持续等待设备发来 0x43；每次收到都回复 0x43。握手完成后再点击开始烧录。">
                <input
                  type="checkbox"
                  checked={request.listenForC}
                  disabled={!targetReady && !request.listenForC}
                  onChange={(e) => void toggleListen(e.target.checked)}
                />
                监听 C 选口握手
              </label>
            )}
            {!native &&
              (stm ? (
                <label>
                  <input
                    type="checkbox"
                    checked={request.verify}
                    onChange={(e) => patch({ verify: e.target.checked })}
                  />
                  烧录后校验
                </label>
              ) : (
                <span>✓ 自动校验写入数据</span>
              ))}
            {!tft && (!stm || !serial) && (
              <label>
                <input
                  type="checkbox"
                  checked={request.reset}
                  onChange={(e) => patch({ reset: e.target.checked })}
                />
                完成后复位
              </label>
            )}
            {serial && (
              <label>
                <input
                  type="checkbox"
                  checked={request.restorePort}
                  disabled={listening}
                  onChange={(e) => patch({ restorePort: e.target.checked })}
                />
                结束后恢复原串口连接
              </label>
            )}
            {!native && (
              <span className={tool?.available ? 'firmware-tool-ok' : 'firmware-tool-missing'}>
                {tool
                  ? tool.available
                    ? `${stm ? 'CubeProgrammer' : 'esptool'} ${tool.version}`
                    : tool.error
                  : '正在检测烧录工具…'}
              </span>
            )}
          </div>
        </fieldset>
        <p className="firmware-hint">
          {tft
            ? '淘晶驰串口屏：默认使用联机波特率下载，按屏幕确认跳过相同资源。完成后请检查屏幕显示。'
            : stm
              ? ymodem
                ? '先让设备自带 Bootloader 进入 Ymodem 接收状态；仅发送 BIN，须收到接收端 C 握手和各阶段确认。传输成功不等于已独立校验 Flash。'
                : serial
                  ? '按芯片手册设置 BOOT 并复位进入系统 Bootloader；烧录完成后恢复 BOOT 配置并手动复位。'
                  : '连接 SWDIO、SWCLK、GND 和目标电压参考；复位下连接还需要 NRST。'
              : '支持 DTR/RTS 的开发板可自动下载；否则勾选手动模式，按 BOOT/RESET 进入下载状态。'}
          {serial && ' 烧录时独占所选串口，自动发送任务不会自动恢复。'}
        </p>
        {showLogs && (
          <pre className="firmware-log" ref={logRef} aria-label="烧录日志">
            {state?.logs.join('\n') || '暂无日志'}
          </pre>
        )}
      </div>
      <div className="firmware-footer">
        <div className={`firmware-status firmware-status-${statusTone}`} role="status">
          <div className="firmware-status-heading">
            <span className="firmware-status-icon" aria-hidden="true">
              {statusIcon}
            </span>
            <span className="firmware-status-title" title={statusLabel}>
              {statusLabel}
            </span>
            {!error && !listening && state?.operation === 'flash' && (
              <strong className="firmware-status-percent">
                {progressPercent === null ? '进行中' : `${progressPercent}%`}
              </strong>
            )}
          </div>
          {!error && !listening && state?.operation === 'flash' && (
            <div
              className={`firmware-progress-track ${progressPercent === null && state.busy ? 'is-indeterminate' : ''}`}
              role="progressbar"
              aria-label="固件传输进度"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progressPercent ?? undefined}
            >
              <span
                className="firmware-progress-fill"
                style={{ width: `${progressPercent ?? 0}%` }}
              />
            </div>
          )}
          {!error && listening && listenState && (
            <div className="firmware-status-meta">
              {listenState.port} · {listenState.baudRate} baud · 等待点击开始烧录
            </div>
          )}
          {!error && !listening && state && (
            <div className="firmware-status-meta">
              {state.totalBytes !== undefined && state.transferredBytes !== undefined && (
                <span>
                  {formatBytes(state.transferredBytes)} / {formatBytes(state.totalBytes)}
                </span>
              )}
              <span>用时 {elapsed} 秒</span>
            </div>
          )}
          {!listening && state?.restoreWarning && (
            <span className="firmware-error">{state.restoreWarning}</span>
          )}
        </div>
        <div className="firmware-actions">
          <button onClick={() => setShowLogs(!showLogs)} aria-expanded={showLogs}>
            {showLogs ? '收起日志' : '查看日志'}
          </button>
          <button
            disabled={!state}
            onClick={() =>
              void perform(async () => {
                await window.api.saveFirmwareLog()
              })
            }
          >
            导出日志
          </button>
          {state?.busy ? (
            <button
              className="send-cancel-button"
              onClick={() =>
                void window.api
                  .cancelFirmware(state.id)
                  .catch((cause) => setError(errorText(cause)))
              }
            >
              停止
            </button>
          ) : (
            <>
              {!ymodem && (
                <button
                  disabled={busy || !targetReady || (!tft && !tool?.available)}
                  onClick={() => void start('detect')}
                >
                  {tft ? '联机检测' : '检测芯片'}
                </button>
              )}
              <button
                className="send-button"
                disabled={
                  busy ||
                  !targetReady ||
                  !filesReady ||
                  (ymodem && request.listenForC && listenState?.status !== 'ready') ||
                  (!native && !tool?.available)
                }
                onClick={() => void start('flash')}
              >
                开始烧录
              </button>
            </>
          )}
        </div>
      </div>
    </section>
  )
})
