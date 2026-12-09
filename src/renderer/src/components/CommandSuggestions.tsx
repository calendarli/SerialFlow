import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type TextareaHTMLAttributes,
  type RefObject
} from 'react'
import { createPortal } from 'react-dom'
import { matchCommands, type CommandCandidate } from '../command-completion'
import './command-suggestions.css'

export type CaretPoint = { left: number; top: number; bottom: number }

/** 在光标附近列出候选，Tab 和点击只接受候选，普通回车交由输入区处理。 */
export function CommandSuggestions(props: {
  input: HTMLTextAreaElement
  items: CommandCandidate[]
  anchor: () => CaretPoint | null
  accept: (text: string) => void
  close: () => void
}): React.JSX.Element {
  const { input, items, anchor, accept, close } = props
  const list = useRef<HTMLDivElement>(null)
  const id = useId()
  const [index, setIndex] = useState(0)
  const selected = Math.min(index, items.length - 1)

  useLayoutEffect(() => {
    const panel = list.current!
    let frame = 0
    /** 终端异步回显也会移动光标，只在候选打开时跟随其屏幕位置。 */
    const place = (): void => {
      const point = anchor()
      if (!point || !input.getClientRects().length || document.activeElement !== input)
        return close()
      const top =
        point.bottom + panel.offsetHeight + 4 <= window.innerHeight
          ? point.bottom + 3
          : point.top - panel.offsetHeight - 3
      panel.style.top = Math.max(2, top) + 'px'
      panel.style.left =
        Math.max(2, Math.min(point.left, window.innerWidth - panel.offsetWidth - 4)) + 'px'
      frame = requestAnimationFrame(place)
    }
    place()
    return () => cancelAnimationFrame(frame)
  }, [input, anchor, close])

  useLayoutEffect(() => {
    input.setAttribute('aria-controls', id)
    input.setAttribute('aria-activedescendant', id + '-' + selected)
    /** 先处理候选快捷键，避免 Tab 或方向键同时到达串口。 */
    const key = (event: KeyboardEvent): void => {
      if (event.target !== input) return
      if (
        event.isComposing ||
        event.keyCode === 229 ||
        event.shiftKey ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      )
        return
      if (!['Tab', 'ArrowUp', 'ArrowDown', 'Escape'].includes(event.key)) return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.key === 'Escape') close()
      else if (event.key === 'Tab') accept(items[selected].text)
      else setIndex((selected + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length)
    }
    // xterm 在输入元素的捕获阶段先处理 Tab，需在其祖先节点截取打开的候选。
    document.addEventListener('keydown', key, true)
    input.addEventListener('blur', close)
    return () => {
      document.removeEventListener('keydown', key, true)
      input.removeEventListener('blur', close)
      input.removeAttribute('aria-controls')
      input.removeAttribute('aria-activedescendant')
    }
  }, [input, id, selected, items, accept, close])

  return createPortal(
    <div id={id} ref={list} className="command-suggestions" role="listbox" aria-label="命令提示">
      {items.map((item, i) => (
        <div
          role="option"
          aria-selected={i === selected}
          id={id + '-' + i}
          key={item.text}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => accept(item.text)}
        >
          <span>{item.text}</span>
          <small>{item.name || '历史'}</small>
        </div>
      ))}
    </div>,
    document.body
  )
}

/** 用同字体和换行宽度测量文本域插入点相对位置。 */
function measureCaret(input: HTMLTextAreaElement): { x: number; y: number; height: number } {
  const style = getComputedStyle(input)
  const mirror = document.createElement('div')
  mirror.style.cssText =
    'position:fixed;visibility:hidden;white-space:pre-wrap;overflow-wrap:break-word;left:0;top:0;box-sizing:border-box'
  Object.assign(mirror.style, {
    font: style.font,
    lineHeight: style.lineHeight,
    letterSpacing: style.letterSpacing,
    padding: style.padding,
    width: input.clientWidth + 'px',
    tabSize: style.tabSize
  })
  mirror.textContent = input.value.slice(0, input.selectionStart)
  const marker = document.createElement('span')
  marker.textContent = '\u200b'
  mirror.append(marker)
  document.body.append(mirror)
  const rect = marker.getBoundingClientRect()
  mirror.remove()
  return { x: input.clientLeft + rect.left, y: input.clientTop + rect.top, height: rect.height }
}

/** 为普通发送区和终端草稿共用前缀提示，保留光标所在行之外的文本。 */
export function CommandTextarea({
  candidates,
  inputRef,
  onTextChange,
  value,
  onKeyDown,
  ...attrs
}: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value'> & {
  candidates: CommandCandidate[]
  inputRef?: RefObject<HTMLTextAreaElement | null>
  value: string
  onTextChange: (text: string) => void
}): React.JSX.Element {
  const fallback = useRef<HTMLTextAreaElement>(null)
  const ref = inputRef ?? fallback
  const [end, setEnd] = useState<number | null>(null)
  const composing = useRef(false)
  const start = end === null ? 0 : value.lastIndexOf('\n', end - 1) + 1
  const prefix = end === null ? '' : value.slice(start, end)
  const input = ref.current
  const items = matchCommands(candidates, prefix)
  /** 只在当前行末且没有选区时替换前缀。 */
  const track = (el: HTMLTextAreaElement): void => {
    const caret = el.selectionStart
    setEnd(
      !composing.current &&
        document.activeElement === el &&
        caret === el.selectionEnd &&
        (caret === el.value.length || el.value[caret] === '\n')
        ? caret
        : null
    )
  }
  let measured: ReturnType<typeof measureCaret> | undefined
  let width = -1
  return (
    <>
      <textarea
        {...attrs}
        value={value}
        ref={ref}
        onKeyDown={(event) => {
          if (event.key === 'Enter') setEnd(null)
          onKeyDown?.(event)
        }}
        onChange={(event) => {
          onTextChange(event.target.value)
          track(event.target)
        }}
        onSelect={(event) => track(event.currentTarget)}
        onBlur={() => setEnd(null)}
        onCompositionStart={() => {
          composing.current = true
          setEnd(null)
        }}
        onCompositionEnd={(event) => {
          composing.current = false
          track(event.currentTarget)
        }}
      />
      {input && items.length > 0 && end !== null && (
        <CommandSuggestions
          key={prefix}
          input={input}
          items={items}
          close={() => setEnd(null)}
          anchor={() => {
            if (!measured || width !== input.clientWidth) {
              measured = measureCaret(input)
              width = input.clientWidth
            }
            const rect = input.getBoundingClientRect()
            const top = rect.top + measured.y - input.scrollTop
            return {
              left: rect.left + measured.x - input.scrollLeft,
              top,
              bottom: top + measured.height
            }
          }}
          accept={(text) => {
            const next = value.slice(0, start) + text + value.slice(end)
            onTextChange(next)
            input.value = next
            input.setSelectionRange(start + text.length, start + text.length)
            setEnd(null)
          }}
        />
      )}
    </>
  )
}
