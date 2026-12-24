import type { Model, Pulse } from '../contracts/types'
type Amount =
  { uM: number } | { initial: string } | { add: [Amount, Amount] } | { scale: number; value: Amount }
export type Feed = {
  kind: 'core.feed.v1'
  baseRevision: number
  speciesId: string
  step: number
  amount: Amount
}
export function compileFeed(m: Model, feed: Feed): Pulse {
  if (
    feed.kind !== 'core.feed.v1' ||
    feed.baseRevision !== m.revision ||
    !m.species.some((s) => s.id === feed.speciesId && !s.fixed) ||
    !Number.isSafeInteger(feed.step) ||
    feed.step < 1 ||
    feed.step > 10000000
  )
    throw Error('Stale or unsupported feed')
  let budget = 128
  function amount(x: Amount, depth = 0): number {
    if (!x || typeof x !== 'object' || --budget < 0 || depth > 12)
      throw Error('Invalid expression or nesting')
    if ('uM' in x && Number.isFinite(x.uM)) return x.uM
    if ('initial' in x) return m.species.find((s) => s.id === x.initial)?.initial ?? NaN
    if ('add' in x && Array.isArray(x.add) && x.add.length === 2)
      return amount(x.add[0], depth + 1) + amount(x.add[1], depth + 1)
    if ('scale' in x && Number.isFinite(x.scale)) return x.scale * amount(x.value, depth + 1)
    throw Error('Unsupported concentration expression')
  }
  const value = amount(feed.amount)
  if (!Number.isFinite(value) || value < 0) throw Error('Invalid pulse or unknown species')
  return { speciesId: feed.speciesId, amount: value, step: feed.step }
}
