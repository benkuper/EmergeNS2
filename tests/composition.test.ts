import { test, expect } from 'vitest'
import { compose, barrierFromRate, type CompositionRecipe } from '../packages/workbench/composition'
import { fromBarrier } from '../packages/workbench/generate'
test('composition generator preserves both atom counts and connects each level', () => {
  const r: CompositionRecipe = {
    version: 'composition-1',
    seed: '42',
    levels: 5,
    density: 0,
    limitA: 2,
    limitB: 3,
    requireReachable: true,
  }
  const m = compose(r).model
  expect(compose(r).model).toEqual(m)
  expect(m.reactions).toHaveLength(m.species.length - 2)
  for (const rx of m.reactions) {
    const atom = (id: string) => id.slice(1).split('B').map(Number)
    const [a, b] = rx.left.map(atom)
    expect(atom(rx.right[0])).toEqual([a[0] + b[0], a[1] + b[1]])
  }
  expect(barrierFromRate(fromBarrier(2, 298), 298)).toBeCloseTo(2)
})
