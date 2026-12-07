import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { InteractionTextDecoder, type InteractionDisplay } from './interaction-settings'
import { encodeSerialData } from './serial-utils'
import type { TerminalSettings } from './terminal-settings'

export type TerminalTransport = {
  subscribeData: Window['api']['onData']
  subscribeStatus: Window['api']['onStatus']
  onInput: (port: string, bytes: Uint8Array) => Promise<boolean>
}
type Options = TerminalTransport & {
  active: boolean
  port: string
  connected: boolean
  display: InteractionDisplay
  settings: TerminalSettings
}

type TerminalController = {
  host: RefObject<HTMLDivElement | null>
  notice: string
  copySelection: () => Promise<void>
  pasteClipboard: () => Promise<void>
  clearScreen: () => void
  selectAll: () => void
}

/** 适配 xterm 的显示与输入生命周期，通过注入接口复用已有串口通讯。 */
export function useSerialTerminal(props: Options): TerminalController {
  const { settings, connected, subscribeData, subscribeStatus } = props
  const host = useRef<HTMLDivElement>(null)
  const terminal = useRef<Terminal | null>(null)
  const fit = useRef<FitAddon | null>(null)
  const latest = useRef(props)
  const generation = useRef(0)
  const decoder = useRef(new InteractionTextDecoder())
  const [notice, setNotice] = useState('')
  const settingsRef = useRef(settings)

  useLayoutEffect(() => {
    latest.current = props
    settingsRef.current = settings
  })

  /** 复制选中文本，Ctrl+C 始终保留给设备。 */
  const copySelection = useCallback(async (): Promise<void> => {
    try {
      const selection = terminal.current?.getSelection()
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
      term?.paste(text)
      term?.focus()
    } catch {
      setNotice('粘贴失败，请检查剪贴板权限')
    }
  }, [])

  /** 清理本地屏幕，不发送设备命令。 */
  const clearScreen = (): void => {
    terminal.current?.reset()
    terminal.current?.focus()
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
    const enqueue = (bytes: Uint8Array): void => {
      const current = latest.current
      if (!current.active || !current.connected) return
      const target = current.port
      const version = generation.current
      pending = pending.then(async () => {
        if (
          disposed ||
          version !== generation.current ||
          !latest.current.active ||
          latest.current.port !== target ||
          !latest.current.connected
        )
          return
        try {
          if (!(await latest.current.onInput(target, bytes))) generation.current += 1
        } catch {
          generation.current += 1
          setNotice('终端发送失败，请检查连接后重试')
        }
      })
    }
    const input = term.onData((data) => enqueue(encodeSerialData(data, false)))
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
        if (event.type === 'keydown')
          enqueue(
            encodeSerialData(
              event.key === 'Enter' ? settingsRef.current.enter : settingsRef.current.backspace,
              false
            )
          )
        return false
      }
      return true
    })
    const selection = term.onSelectionChange(() => {
      if (latest.current.active && settingsRef.current.copyOnSelect && term.hasSelection())
        void copySelection()
    })
    const offData = subscribeData(({ path, chunks }) => {
      const current = latest.current
      if (path !== current.port || !current.connected) return
      // 显示上层交付的数据帧，不受日志 ASCII/HEX 或条件暂停影响。
      for (const chunk of chunks)
        term.write(decoder.current.decode(path, chunk, current.display.encoding))
    })
    const offStatus = subscribeStatus(({ path }) => {
      if (path !== latest.current.port) return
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
      generation.current += 1
      offData()
      offStatus()
      input.dispose()
      binary.dispose()
      selection.dispose()
      observer.disconnect()
      term.dispose()
      terminal.current = null
      fit.current = null
    }
  }, [
    props.port,
    props.display.encoding,
    subscribeData,
    subscribeStatus,
    copySelection,
    pasteClipboard
  ])

  useEffect(() => {
    generation.current += 1
    if (!connected) decoder.current.clear(props.port)
  }, [connected, props.active, props.port])

  useEffect(() => {
    const term = terminal.current
    if (!term) return
    const dark = settings.theme === 'dark'
    const inputEnabled = props.active && connected
    term.options = {
      cursorBlink: inputEnabled,
      cursorInactiveStyle: inputEnabled ? 'outline' : 'none',
      fontSize: settings.fontSize,
      fontFamily: `"${props.display.rx.font}", monospace`,
      theme: {
        background: dark ? '#1e1e1e' : '#ffffff',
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
      disableStdin: !inputEnabled
    }
    // disableStdin 只阻止发送；同时禁用输入焦点，避免断开后点击或清屏又显示光标。
    if (term.textarea) term.textarea.disabled = !inputEnabled
    if (!inputEnabled) term.blur()
    if (props.active) {
      fit.current?.fit()
      if (inputEnabled) term.focus()
    }
  }, [props.active, connected, props.display, props.port, settings.theme, settings.fontSize])

  /** 仅选择终端内容，是否复制由终端偏好决定。 */
  const selectAll = (): void => {
    terminal.current?.selectAll()
  }
  return { host, notice, copySelection, pasteClipboard, clearScreen, selectAll }
}
