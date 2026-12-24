import type { Species } from '@core/contracts/types'

export const colorSwatches = [
  '#94e2d5',
  '#89b4fa',
  '#f9e2af',
  '#f38ba8',
  '#a6e3a1',
  '#cba6f7',
  '#fab387',
  '#74c7ec',
  '#f5c2e7',
  '#b4befe',
  '#e7a078',
  '#c9d77d',
]
export const validColor = (value: unknown): value is string =>
  typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)

export function speciesColors(entries: Species[], saved: unknown = {}): Record<string, string> {
  const overrides = saved && typeof saved === 'object' ? (saved as Record<string, unknown>) : {}
  const used = new Set(entries.map(({ id }) => overrides[id]).filter(validColor))
  return Object.fromEntries(
    entries.map(({ id }) => {
      const previous = overrides[id]
      if (validColor(previous)) return [id, previous]
      const remaining = colorSwatches.filter((color) => !used.has(color))
      const palette = remaining.length ? remaining : colorSwatches
      const color = palette[Math.floor(Math.random() * palette.length)]
      used.add(color)
      return [id, color]
    }),
  )
}
