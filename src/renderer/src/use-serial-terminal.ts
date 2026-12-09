import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { InteractionTextDecoder, type InteractionDisplay } from './interaction-settings'
import { bytesToHex, encodeSerialData } from './serial-utils'
import type { TerminalSettings } from './terminal-settings'
import { trackTerminalCommand, type RawPrompt } from './terminal-completion'

export type TerminalTraffic =
  | { direction: 'rx'; path: string; chunks: Uint8Array[] }
  | {
      direction: 'tx'
      path: string
      command: string
      bytes: Uint8Array
      hex: boolean
      written: Promise<unknown>
    }

export type TerminalTransport = {
  subscribeTraffic: (listener: (event: TerminalTraffic) => void) => () => void
  subscribeStatus: Window['api']['onStatus']
  onInput: (port: string, bytes: Uint8Array) => Promise<boolean>
}
type Options = TerminalTransport & {
  active: boolean
  port: string
  connected: boolean
  editing: boolean
  compose: boolean
  rememberCommand: (text: string, hex: boolean) => void
  command: { hex: boolean; onTextChange: (text: string) => void }
  display: InteractionDisplay
  settings: TerminalSettings
}

type TerminalController = {
  rawPrompt: RawPrompt | null
  host: RefObject<HTMLDivElement | null>
  commandInput: RefObject<HTMLTextAreaElement | null>
  submitBlankLine: () => void
  notice: string
  copySelection: () => Promise<void>
  pasteClipboard: () => Promise<void>
  clearScreen: () => void
  focusCommand: () => void
  selectAll: () => void
}

/** 设备尚未换行时，下一条本地提示符占用独立的一行。 */
function outputOnCursorLine(term: Terminal): boolean {
  const buffer = term.buffer.active
  return (
    buffer.cursorX > 0 ||
    Boolean(buffer.getLine(buffer.baseY + buffer.cursorY)?.translateToString(true))
  )
}

/** 计算普通提示符前的换行数，复用设备已有的空行，首屏和清屏后从第一行开始。 */
function promptLineBreaks(term: Terminal): number {
  if (outputOnCursorLine(term)) return 2
  const buffer = term.buffer.active
  const row = buffer.baseY + buffer.cursorY
  return row > 0 && buffer.getLine(row - 1)?.translateToString(true) ? 1 : 0
}

/** 记录视图保留控制字节的可见表示。 */
function visibleControls(text: string): string {
  return text.replace(/\p{Cc}/gu, (ch) => {
    if (ch === '\r') return '\\r'
    if (ch === '\n') return '\\n'
    if (ch === '\t') return '\\t'
    return '\\x' + ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')
  })
}

/** 在命令记录中保留用户编辑的行和制表符，防止控制字符改写已提交的命令。 */
function submittedLine(
  event: Extract<TerminalTraffic, { direction: 'tx' }>,
  labels: boolean
): string {
  if (labels)
    return (
      'T: ' +
      (event.hex ? bytesToHex(event.bytes) : visibleControls(new TextDecoder().decode(event.bytes)))
    )
  const command = event.command
    .replace(/\r\n?|\n/g, '\r\n')
    .replace(/\p{Cc}/gu, (ch) => ('\r\n\t'.includes(ch) ? ch : visibleControls(ch)))
  return event.path + '>' + command
}

/** 适配 xterm 的显示与输入生命周期，通过注入接口复用已有串口通讯。 */
export function useSerialTerminal(props: Options): TerminalController {
  const { settings, connected, subscribeTraffic, subscribeStatus } = props
  const host = useRef<HTMLDivElement>(null)
  const commandInput = useRef<HTMLTextAreaElement>(null)
  const blankLine = useRef<(() => void) | null>(null)
  const terminal = useRef<Terminal | null>(null)
  const fit = useRef<FitAddon | null>(null)
  const latest = useRef(props)
  const generation = useRef(0)
  const decoder = useRef(new InteractionTextDecoder())
  const [notice, setNotice] = useState('')
  const settingsRef = useRef(settings)
  const [rawPrompt, setRawPrompt] = useState<RawPrompt | null>(null)
  const tracking = useRef<ReturnType<typeof trackTerminalCommand> | null>(null)
  const transcriptVersion = useRef(0)

  useLayoutEffect(() => {
    transcriptVersion.current += 1
  }, [props.compose, props.port])

  useLayoutEffect(() => {
    latest.current = props
    settingsRef.current = settings
  })

  /** 复制选中文本，Ctrl+C 始终保留给设备。 */
  const copySelection = useCallback(async (): Promise<void> => {
    try {
      const input = commandInput.current
      const selection =
        terminal.current?.getSelection() ||
        input?.value.slice(input.selectionStart, input.selectionEnd)
      if (selection) await navigator.clipboard.writeText(selection)
      setNotice(selection ? '已复制所选文本' : '请先选中终端文本')
    } catch {
      setNotice('复制失败，请检查剪贴板权限')
    }
  }, [])

  /** 粘贴到当前会话；异步读取期间切换端口或离开 TAB 时取消发送。 */
  const pasteClipboard = useCallback(async (): Promise<void> => {
    const term = terminal.current
    const version = generation.current
    if (!latest.current.active || !latest.current.connected) return
    try {
      const text = await navigator.clipboard.readText()
      if (term !== terminal.current || version !== generation.current || !latest.current.active)
        return
      const input = commandInput.current
      if (input) {
        input.setRangeText(text, input.selectionStart, input.selectionEnd, 'end')
        latest.current.command.onTextChange(input.value)
        input.focus()
      } else {
        term?.paste(text)
        term?.focus()
      }
    } catch {
      setNotice('粘贴失败，请检查剪贴板权限')
    }
  }, [])

  /** 清理本地屏幕，不发送设备命令。 */
  const clearScreen = (): void => {
    transcriptVersion.current += 1
    tracking.current?.reset()
    terminal.current?.reset()
    if (commandInput.current) commandInput.current.focus()
    else terminal.current?.focus()
    setNotice('已清空终端屏幕')
  }

  useEffect(() => {
    const element = host.current!
    // 切换端口或编码时重建解析器，同时丢弃旧端口尚未解析的异步输出。
    decoder.current.clear(props.port)
    const term = new Terminal({
      cursorBlink: false,
      cursorInactiveStyle: 'none',
      disableStdin: true,
      scrollback: 5000,
      screenReaderMode: true,
      // 保留设备的 CR/LF 和 ANSI 语义，避免额外本地回显泄露密码。
      convertEol: false
    })
    const fitAddon = new FitAddon()
    terminal.current = term
    fit.current = fitAddon
    term.loadAddon(fitAddon)
    term.open(element)
    term.textarea?.setAttribute('aria-label', '串口终端输入')
    if (term.textarea) term.textarea.disabled = true
    let pending = Promise.resolve()
    let disposed = false

    /** 按输入顺序提交；切换端口、断开或发送失败后丢弃旧会话的待发输入。 */
    const enqueue = (bytes: Uint8Array, line?: string): void => {
      const current = latest.current
      if (!current.active || !current.connected || current.editing) return
      const target = current.port
      const version = generation.current
      pending = pending.then(async () => {
        if (
          disposed ||
          version !== generation.current ||
          !latest.current.active ||
          latest.current.editing ||
          latest.current.port !== target ||
          !latest.current.connected
        )
          return
        try {
          if (!(await latest.current.onInput(target, bytes))) generation.current += 1
          else if (line) latest.current.rememberCommand(line, false)
        } catch {
          generation.current += 1
          setNotice('终端发送失败，请检查连接后重试')
        }
      })
    }
    const tracker = trackTerminalCommand(
      term,
      () =>
        latest.current.active &&
        latest.current.connected &&
        !latest.current.editing &&
        document.activeElement === term.textarea,
      setRawPrompt,
      (suffix) => enqueue(encodeSerialData(suffix, false))
    )
    tracking.current = tracker
    const input = term.onData((data) => {
      tracker.append(data)
      enqueue(encodeSerialData(data, false))
    })
    const binary = term.onBinary((data) =>
      enqueue(Uint8Array.from(data, (character) => character.charCodeAt(0) & 0xff))
    )
    term.attachCustomKeyEventHandler((event) => {
      // 复制粘贴快捷键独立于发送控制字符，Enter/Backspace 兼容不同串口控制台。
      const copy =
        (event.ctrlKey && event.shiftKey && event.code === 'KeyC') ||
        (event.ctrlKey && event.key === 'Insert')
      const paste =
        (event.ctrlKey && event.shiftKey && event.code === 'KeyV') ||
        (event.shiftKey && event.key === 'Insert')
      if (copy || paste) {
        event.preventDefault()
        if (event.type === 'keydown') void (copy ? copySelection() : pasteClipboard())
        return false
      }
      if (
        !event.ctrlKey &&
        !event.altKey &&
        !event.metaKey &&
        (event.key === 'Enter' || event.key === 'Backspace')
      ) {
        event.preventDefault()
        if (event.type === 'keydown') {
          const line = event.key === 'Enter' ? tracker.line() : ''
          if (event.key === 'Enter') tracker.reset()
          else tracker.backspace()
          enqueue(
            encodeSerialData(
              event.key === 'Enter' ? settingsRef.current.enter : settingsRef.current.backspace,
              false
            ),
            line
          )
        }
        return false
      }
      return true
    })
    const selection = term.onSelectionChange(() => {
      if (latest.current.active && settingsRef.current.copyOnSelect && term.hasSelection())
        void copySelection()
    })
    let transcript = Promise.resolve()
    let lastCompleteLine = -1
    /** 命令提交和异步应答共用队列；串口读到的半行可由后续数据继续写完。 */
    const record = (
      content: string | Promise<string | null>,
      kind: 'stream' | 'record' | 'prompt'
    ): void => {
      const version = transcriptVersion.current
      transcript = transcript.then(async () => {
        const text = await content
        if (text === null || disposed || version !== transcriptVersion.current) return
        if (kind === 'stream') {
          term.write(text)
          lastCompleteLine = -1
          return
        }
        // 已提交的命令与编辑中的提示符使用相同间距；连续的收发标记仍可合并绘制。
        if (kind === 'prompt' || lastCompleteLine !== version) {
          await new Promise<void>((done) => term.write('', done))
          if (disposed || version !== transcriptVersion.current) return
          const breaks =
            kind === 'prompt' ? promptLineBreaks(term) : Number(outputOnCursorLine(term))
          if (breaks) term.write('\r\n'.repeat(breaks))
        }
        term.writeln(text)
        lastCompleteLine = version
      })
    }
    blankLine.current = () => {
      const labels = latest.current.settings.trafficLabels
      record(labels ? '>' : props.port + '>', labels ? 'record' : 'prompt')
    }
    const offData = subscribeTraffic((event) => {
      const current = latest.current
      if (event.path !== current.port || !current.connected) return
      const labels = current.settings.trafficLabels
      if (event.direction === 'tx') {
        if (current.compose) {
          record(
            event.written.then(
              () => submittedLine(event, labels),
              () => null
            ),
            labels ? 'record' : 'prompt'
          )
        }
        return
      }
      for (const chunk of event.chunks) {
        const text = decoder.current.decode(event.path, chunk, current.display.encoding)
        if (!text) continue
        if (current.compose)
          record(labels ? 'R: ' + visibleControls(text) : text, labels ? 'record' : 'stream')
        else term.write(text)
      }
    })
    const offStatus = subscribeStatus(({ path }) => {
      if (path !== latest.current.port) return
      tracker.reset()
      generation.current += 1
      decoder.current.clear(path)
    })
    /** 根据可见区域调整终端字符网格。 */
    const resize = (): void => {
      if (element.clientWidth && element.clientHeight) fitAddon.fit()
    }
    const observer = new ResizeObserver(resize)
    observer.observe(element)
    resize()
    return () => {
      disposed = true
      blankLine.current = null
      generation.current += 1
      offData()
      offStatus()
      input.dispose()
      binary.dispose()
      selection.dispose()
      tracker.dispose()
      tracking.current = null
      observer.disconnect()
      term.dispose()
      terminal.current = null
      fit.current = null
    }
  }, [
    props.port,
    props.display.encoding,
    subscribeTraffic,
    subscribeStatus,
    copySelection,
    pasteClipboard
  ])

  useEffect(() => {
    generation.current += 1
    tracking.current?.reset()
    if (!connected) decoder.current.clear(props.port)
  }, [connected, props.active, props.editing, props.port])

  useEffect(() => {
    const term = terminal.current
    if (!term) return
    const dark = settings.theme === 'dark'
    const inputEnabled = props.active && connected && !props.editing
    term.options = {
      cursorBlink: inputEnabled,
      cursorInactiveStyle: inputEnabled ? 'outline' : 'none',
      fontSize: settings.fontSize,
      fontFamily: `"${props.display.rx.font}", monospace`,
      theme: {
        background: dark ? (props.compose ? '#0c0c0c' : '#1e1e1e') : '#ffffff',
        foreground: dark ? '#d8d8d8' : '#344258',
        cursor: dark ? '#d8d8d8' : '#344258',
        cursorAccent: dark ? '#1e1e1e' : '#ffffff',
        black: '#202020',
        red: '#e06c75',
        green: dark ? '#98c379' : '#16713c',
        yellow: dark ? '#e5c07b' : '#946600',
        blue: '#61afef',
        magenta: '#c678dd',
        cyan: '#56b6c2',
        white: '#d8d8d8',
        brightBlack: '#808080',
        brightRed: '#ff8080',
        brightGreen: '#b4e88d',
        brightYellow: '#ffdf8a',
        brightBlue: '#8ac6ff',
        brightMagenta: '#e6a0ff',
        brightCyan: '#8de5ef',
        brightWhite: '#ffffff',
        selectionBackground: dark ? '#515c70' : '#608bdf66'
      },
      disableStdin: !inputEnabled,
      convertEol: props.compose
    }
    // disableStdin 只阻止发送；同时禁用输入焦点，避免断开后点击或清屏又显示光标。
    if (term.textarea) term.textarea.disabled = !inputEnabled
    if (!inputEnabled) term.blur()
    if (props.active) {
      fit.current?.fit()
      if (inputEnabled) term.focus()
    }
  }, [
    props.active,
    connected,
    props.editing,
    props.compose,
    props.display,
    props.port,
    settings.theme,
    settings.fontSize
  ])

  useEffect(() => {
    // 从逐键控制台切回时，让命令记录和输入提示从新行开始。
    const term = terminal.current
    if (props.compose && term && term.buffer.active.cursorX > 0) term.write('\r\n')
  }, [props.compose])

  useEffect(() => {
    const term = terminal.current
    const input = commandInput.current
    const prompt = input?.parentElement
    const screen = host.current?.querySelector<HTMLElement>('.xterm-screen')
    if (!props.editing || !term || !input || !prompt || !screen) return

    /** 按当前字符网格定位草稿，让异步设备输出和窗口缩放带动输入位置。 */
    const position = (): void => {
      const buffer = term.buffer.active
      const cellHeight = screen.clientHeight / term.rows
      const cursorRow = buffer.baseY + buffer.cursorY - buffer.viewportY
      const row =
        cursorRow +
        (props.settings.trafficLabels ? Number(outputOnCursorLine(term)) : promptLineBreaks(term))
      prompt.hidden = cursorRow < 0 || cursorRow >= term.rows
      const y = row * cellHeight
      prompt.style.left = '0'
      prompt.style.top = `${y}px`
      prompt.style.width = `${screen.clientWidth}px`
      prompt.style.maxHeight = `${Math.max(cellHeight, screen.clientHeight - y)}px`
      prompt.style.lineHeight = `${cellHeight}px`
      prompt.style.fontSize = `${term.options.fontSize}px`
      prompt.style.fontFamily = term.options.fontFamily || 'monospace'
    }
    term.scrollToBottom()
    position()
    input.focus()
    const render = term.onRender(position)
    const scroll = term.onScroll(position)
    return () => {
      render.dispose()
      scroll.dispose()
    }
  }, [
    props.editing,
    props.port,
    props.command.hex,
    props.display.encoding,
    props.settings.trafficLabels
  ])

  /** 单击输出后返回末行编辑，保留拖选的输出内容供复制。 */
  const focusCommand = (): void => {
    if (!commandInput.current || terminal.current?.hasSelection()) return
    terminal.current?.scrollToBottom()
    commandInput.current.focus({ preventScroll: true })
  }

  /** 仅选择终端内容，是否复制由终端偏好决定。 */
  const selectAll = (): void => {
    terminal.current?.selectAll()
  }
  return {
    host,
    commandInput,
    submitBlankLine: () => blankLine.current?.(),
    focusCommand,
    rawPrompt,
    notice,
    copySelection,
    pasteClipboard,
    clearScreen,
    selectAll
  }
}
