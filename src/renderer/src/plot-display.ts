const plotNumberFormatter = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 20
})

export function formatPlotValue(value: number): string {
  return Number.isFinite(value) ? plotNumberFormatter.format(value) : '—'
}

const decimalNumberFormatter = new Intl.NumberFormat('en-US', {
  useGrouping: false,
  minimumFractionDigits: 4,
  maximumFractionDigits: 4
})

export function formatDecimalValue(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return '—'
  const text = decimalNumberFormatter.format(value)
  return text === '-0.0000' ? '0.0000' : text
}

export function decimalTicks(min: number, max: number, target = 6): number[] {
  const rough = (max - min) / target
  const exponent = Math.floor(Math.log10(rough))
  const scale = 10 ** exponent
  const fraction = rough / scale
  const multiple = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10
  const step = multiple * scale
  if (!(step > 0) || !Number.isFinite(step)) return []
  const first = Math.floor(min / step)
  const count = Math.max(0, Math.min(target + 4, Math.ceil(max / step) - first + 1))
  // Construct decimal multiples directly, rather than accumulating 0.1 + 0.1 + ... tails.
  return [
    ...new Set(
      Array.from({ length: count }, (_, i) => Number(`${(first + i) * multiple}e${exponent}`))
    )
  ].filter((value) => value >= min && value <= max)
}

export function displayChannelName(name: string, port: string, portLabel?: string): string {
  if (!port.startsWith('data-window:') || !portLabel?.trim()) return name
  const prefix = `${port} · `
  const field = name.startsWith(prefix) ? name.slice(prefix.length) : name
  return `${portLabel.trim()} · ${field}`
}
