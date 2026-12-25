import { species, validate, example } from './index'
import type { Reaction } from '../contracts/types'
export function generate(seed: string, count: number, density: number) {
  if (
    !Number.isInteger(count) ||
    count < 2 ||
    count > 100 ||
    density < 0 ||
    density > 1 ||
    !Number.isFinite(density)
  )
    throw Error('Choose 2–100 entities and density 0–1')
  let x = Number(BigInt.asUintN(32, BigInt(seed)))
  const random = () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0
    return x / 4294967296
  }
  const list = Array.from({ length: count }, (_, i) =>
    species('S' + (i + 1), 'Entity ' + (i + 1), i ? 0 : 10),
  )
  const reactions: Reaction[] = []
  for (const [i, s] of list.entries())
    for (let j = i + 1; j < count; j++) {
      if (j === i + 1 || random() < density)
        reactions.push({
          id: 'r' + (reactions.length + 1),
          left: [s.id],
          right: [list[j].id],
          rate: Math.round(1000 * random()) / 1000,
          reverse: 0,
        })
    }
  return validate({ ...example, seed, model: { ...example.model, species: list, reactions } })
}
export function fromBarrier(barrier: number, temperature: number) {
  if (!(temperature > 0 && barrier >= 0))
    throw Error('Require positive kelvin and nonnegative activation energy')
  const k = Math.exp((-1000 * barrier) / (8.314462618 * temperature))
  if (!k) throw Error('Rate underflow')
  return k
}
