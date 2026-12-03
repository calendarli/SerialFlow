import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type HTMLAttributes,
  type RefObject
} from 'react'

const key = 'serialflow.lissajousLayout'
const defaults = { settingsWidth: 278, overviewHeight: 290 }
function load(): typeof defaults {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || '{}')
    return {
      settingsWidth: Number(saved.settingsWidth) || defaults.settingsWidth,
      overviewHeight: Number(saved.overviewHeight) || defaults.overviewHeight
    }
  } catch {
    return defaults
  }
}
export function useXYLayout(): {
  bodyRef: RefObject<HTMLDivElement | null>
  style: CSSProperties
  separator: (axis: 'settings' | 'overview') => HTMLAttributes<HTMLDivElement>
} {
  const [layout, setLayout] = useState(load)
  const current = useRef(layout)
  current.current = layout
  const bodyRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const timer = window.setTimeout(() => localStorage.setItem(key, JSON.stringify(layout)), 200)
    return () => window.clearTimeout(timer)
  }, [layout])
  const drag = useRef<{ axis: string; start: number; size: number } | null>(null)
  const resize = (axis: 'settings' | 'overview', size: number, save = false): void => {
    const property = axis === 'settings' ? 'settingsWidth' : 'overviewHeight'
    const max =
      axis === 'settings'
        ? (bodyRef.current?.clientWidth ?? 800) - 260
        : (bodyRef.current?.clientHeight ?? 600) - 140
    const next = {
      ...current.current,
      [property]: Math.round(Math.max(axis === 'settings' ? 220 : 100, Math.min(max, size)))
    }
    current.current = next
    setLayout(next)
    if (save) localStorage.setItem(key, JSON.stringify(next))
  }
  const finish = (): void => {
    drag.current = null
    localStorage.setItem(key, JSON.stringify(current.current))
  }
  return {
    bodyRef,
    style: {
      '--xy-settings-width': `${layout.settingsWidth}px`,
      '--xy-overview-height': `${layout.overviewHeight}px`
    } as CSSProperties,
    separator: (axis) => ({
      role: 'separator',
      tabIndex: 0,
      'aria-label': axis === 'settings' ? '调整设置栏宽度' : '调整数据总览高度',
      'aria-orientation': axis === 'settings' ? 'vertical' : 'horizontal',
      'aria-valuenow': axis === 'settings' ? layout.settingsWidth : layout.overviewHeight,
      title: '拖动调整，双击恢复默认，方向键微调',
      onPointerDown: (event) => {
        if (event.button !== 0) return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        const property = axis === 'settings' ? 'settingsWidth' : 'overviewHeight'
        const actual =
          axis === 'settings'
            ? bodyRef.current?.querySelector('.xy-settings')?.clientWidth
            : bodyRef.current?.querySelector('.xy-overview')?.clientHeight
        drag.current = {
          axis,
          start: axis === 'settings' ? event.clientX : event.clientY,
          size: actual ?? layout[property]
        }
      },
      onPointerMove: (event) => {
        if (!drag.current || drag.current.axis !== axis) return
        resize(
          axis,
          drag.current.size +
            drag.current.start -
            (axis === 'settings' ? event.clientX : event.clientY)
        )
      },
      onPointerUp: finish,
      onPointerCancel: finish,
      onLostPointerCapture: finish,
      onDoubleClick: () =>
        resize(axis, axis === 'settings' ? defaults.settingsWidth : defaults.overviewHeight, true),
      onKeyDown: (event) => {
        const positive = axis === 'settings' ? event.key === 'ArrowLeft' : event.key === 'ArrowUp'
        const negative =
          axis === 'settings' ? event.key === 'ArrowRight' : event.key === 'ArrowDown'
        if (!positive && !negative) return
        event.preventDefault()
        resize(
          axis,
          (axis === 'settings' ? layout.settingsWidth : layout.overviewHeight) +
            (positive ? 10 : -10),
          true
        )
      }
    })
  }
}
