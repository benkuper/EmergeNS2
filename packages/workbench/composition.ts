import type { Reaction, Species } from '../contracts/types'
import { example, species, validate } from './index'
export interface CompositionRecipe {
  version: 'composition-1'
  seed: string
  levels: number
  density: number
  limitA: number
  limitB: number
  requireReachable: boolean
}
// Species identity is the number of copies of each of two building blocks.
export function compose(recipe: CompositionRecipe) {
  const { seed, levels, density, limitA, limitB, requireReachable } = recipe
  if (
    recipe.version !== 'composition-1' ||
    ![levels, limitA, limitB].every((x) => Number.isInteger(x) && x >= 1 && x <= 12) ||
    !(density >= 0 && density <= 1)
  )
    throw Error('Use integer levels and limits from 1 to 12, and density 0–1')
  let state = Number(BigInt.asUintN(32, BigInt(seed)))
  const random = () => {
    state = (1664525 * state + 1013904223) >>> 0
    return state / 2 ** 32
  }
  const list: Species[] = [],
    reactions: Reaction[] = []
  const parts: { a: number; b: number; id: string }[] = []
  for (let n = 1; n <= levels; n++)
    for (let a = Math.min(n, limitA); a >= 0; a--) {
      const b = n - a
      if (b > limitB) continue
      const id = 'A' + a + 'B' + b
      const incoming: string[][] = []
      for (const [i, l] of parts.entries())
        for (const r of parts.slice(i)) {
          if (l.a + r.a === a && l.b + r.b === b) incoming.push([l.id, r.id])
        }
      const chosen = incoming.filter(() => random() < density)
      if (n > 1 && requireReachable && !chosen.length) {
        if (!incoming.length) continue
        chosen.push(incoming[Math.floor(random() * incoming.length)])
      }
      list.push(species(id, id, n === 1 ? 10 : 0))
      parts.push({ a, b, id })
      for (const left of chosen)
        reactions.push({
          id: 'r' + (reactions.length + 1),
          left,
          right: [id],
          rate: 0.005,
          reverse: 0.01,
        })
    }
  return validate({ ...example, seed, model: { ...example.model, species: list, reactions } })
}
export function barrierFromRate(rate: number, temperature: number) {
  if (!(rate > 0 && rate <= 1 && temperature > 0))
    throw Error('Unit prefactor requires 0 < rate ≤ 1 and positive kelvin')
  return (-Math.log(rate) * 8.314462618 * temperature) / 1000
}
