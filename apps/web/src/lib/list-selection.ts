export type ListSelection<T> = { items: T[]; anchor?: T; active?: T }
export type SelectionMode = 'single' | 'toggle' | 'range' | 'all'

export function selectionMode(event: MouseEvent): SelectionMode {
  if (event.shiftKey) return 'range'
  return event.ctrlKey || event.metaKey ? 'toggle' : 'single'
}

export function selectRow<T>(
  order: T[],
  previous: ListSelection<T> | undefined,
  item: T,
  mode: SelectionMode,
): ListSelection<T> {
  if (mode === 'all') return { items: order, anchor: previous?.anchor ?? item, active: item }
  if (mode === 'range' && previous?.anchor !== undefined) {
    const start = order.indexOf(previous.anchor)
    const end = order.indexOf(item)
    if (start >= 0 && end >= 0) {
      return {
        items: order.slice(Math.min(start, end), Math.max(start, end) + 1),
        anchor: previous.anchor,
        active: item,
      }
    }
  }
  if (mode === 'toggle' && previous?.items.includes(item)) {
    const items = previous.items.filter((entry) => entry !== item)
    return { items, anchor: item, active: previous.active === item ? items.at(-1) : previous.active }
  }
  const items = mode === 'toggle' ? [...(previous?.items ?? []), item] : [item]
  return { items, anchor: item, active: item }
}

export function retainRows<T>(selection: ListSelection<T>, order: T[]): ListSelection<T> {
  const present = new Set(order)
  const items = selection.items.filter((item) => present.has(item))
  const active =
    selection.active !== undefined && present.has(selection.active) ? selection.active : items.at(-1)
  const anchor =
    selection.anchor !== undefined && present.has(selection.anchor) ? selection.anchor : active
  if (
    items.length === selection.items.length &&
    active === selection.active &&
    anchor === selection.anchor
  )
    return selection
  return { items, active, anchor }
}
