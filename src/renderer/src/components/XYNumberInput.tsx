import { useEffect, useRef, useState, type InputHTMLAttributes } from 'react'
import { formatDecimalValue as format } from '../plot-display'

export function NumberInput({
  value,
  onValueChange,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  value: number
  onValueChange: (n: number) => void
}): React.JSX.Element {
  const [text, setText] = useState(format(value))
  const editing = useRef(false)
  useEffect(() => {
    if (!editing.current) setText(format(value))
  }, [value])
  return (
    <input
      {...props}
      type="number"
      value={text}
      onFocus={() => {
        editing.current = true
      }}
      onChange={(event) => {
        const next = event.target.value
        setText(next)
        if (next !== '' && Number.isFinite(Number(next))) onValueChange(Number(next))
      }}
      onBlur={() => {
        editing.current = false
        setText(format(value))
      }}
    />
  )
}
export function Numeric({
  label,
  value,
  onChange,
  min,
  max,
  step = 'any'
}: {
  label: string
  value: number
  onChange: (n: number) => void
  min?: number
  max?: number
  step?: number | string
}): React.JSX.Element {
  return (
    <label className="xy-input-label">
      {label}
      <NumberInput
        type="number"
        min={min}
        max={max}
        step={step}
        value={value}
        onValueChange={onChange}
      />
    </label>
  )
}
