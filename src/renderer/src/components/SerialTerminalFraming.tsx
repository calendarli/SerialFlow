import type { SerialFraming, SerialFramingMode } from '../types'
import type { GlobalSerialFraming } from '../receive-framing-settings'

export type TerminalFramingOptions = {
  value: SerialFraming
  onChange: (patch: Partial<GlobalSerialFraming>) => void
  onFixedLengthChange: (length: number) => void
}

/** 终端接收参数的紧凑视图，配置更新与分帧执行均交给既有业务入口。 */
export function SerialTerminalFraming({
  value,
  onChange,
  onFixedLengthChange
}: TerminalFramingOptions): React.JSX.Element {
  return (
    <div className="terminal-framing-controls" role="group" aria-label="终端接收分帧">
      <label>
        分帧方式
        <select
          aria-label="终端分帧方式"
          value={value.mode}
          onChange={(event) => onChange({ mode: event.target.value as SerialFramingMode })}
        >
          <option value="raw">原始数据块</option>
          <option value="delimiter">分隔符</option>
          <option value="fixed">固定长度</option>
          <option value="header-footer">帧头 + 帧尾</option>
          <option value="idle">空闲超时</option>
        </select>
      </label>
      {value.mode === 'idle' && (
        <label>
          空闲时间
          <input
            aria-label="终端空闲时间"
            type="number"
            min={1}
            max={60000}
            value={value.idleTimeout}
            onChange={(event) =>
              onChange({
                idleTimeout: Math.min(
                  60000,
                  Math.max(1, Math.floor(Number(event.target.value) || 1))
                )
              })
            }
          />
          ms
        </label>
      )}
      {value.mode === 'fixed' && (
        <label>
          当前端口帧长
          <input
            aria-label="终端每帧字节数"
            type="number"
            min={1}
            max={1048576}
            value={value.fixedLength}
            onChange={(event) =>
              onFixedLengthChange(
                Math.min(1048576, Math.max(1, Math.floor(Number(event.target.value) || 1)))
              )
            }
          />
          字节
        </label>
      )}
      {value.mode === 'delimiter' && (
        <label>
          分隔符
          <input
            aria-label="终端分隔符"
            value={value.delimiter}
            placeholder="例如 \\r\\n"
            onChange={(event) => onChange({ delimiter: event.target.value })}
          />
        </label>
      )}
      {value.mode === 'header-footer' && (
        <>
          <label>
            帧头 HEX
            <input
              aria-label="终端帧头"
              value={value.header}
              onChange={(event) => onChange({ header: event.target.value })}
            />
          </label>
          <label>
            帧尾 HEX
            <input
              aria-label="终端帧尾"
              value={value.footer}
              onChange={(event) => onChange({ footer: event.target.value })}
            />
          </label>
        </>
      )}
    </div>
  )
}
