import type { RunSpec, Model } from '../contracts/types'
import { validate } from './index'
export function grid(s: RunSpec, volumes: number[], levels: number[], k: number, width: number) {
  const m = s.model
  if (s.method !== 'euler' || m.exchanges?.length || m.pulses.length || m.species.some((a) => a.fixed))
    throw Error('Use an Euler model without pulses or fixed species')
  if (
    volumes.some((v) => !Number.isFinite(v) || v <= 0) ||
    volumes.length !== levels.length ||
    !Number.isInteger(width) ||
    width < 1 ||
    volumes.length % width !== 0
  )
    throw Error('Invalid grid')
  const model: Model = { ...m, species: [], reactions: [], exchanges: [] }
  const n = m.species.length
  volumes.forEach((v, p) => {
    const id = (key: string) => 'P' + (p + 1) + '_' + key
    model.species.push(
      ...m.species.map((a, i) => ({
        ...a,
        id: id(a.id),
        name: 'P' + (p + 1) + ' · ' + a.name,
        initial: i ? a.initial : levels[p],
      })),
    )
    model.reactions.push(
      ...m.reactions.map((r) => ({ ...r, id: id(r.id), left: r.left.map(id), right: r.right.map(id) })),
    )
    const connect = (q: number) =>
      m.species.forEach((_, i) =>
        model.exchanges!.push({ a: p * n + i, b: q * n + i, va: v, vb: volumes[q], k }),
      )
    if (p % width) connect(p - 1)
    if (p >= width) connect(p - width)
  })
  return validate({ ...s, model })
}
