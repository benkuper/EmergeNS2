import { test, expect } from 'vitest'
import { apply, example, Journal, omitModelItems, projection, species } from '../packages/workbench'
import { execute } from '../packages/extension-host/interpreter'
import { readFileSync } from 'node:fs'
test('atomic proposals, stale operations and undo', async () => {
  const j = new Journal(),
    before = j.spec
  const p = await execute(readFileSync('design-kit/examples/double-selection.mjs', 'utf8'), {
    model: projection(before.model),
    selectedIds: ['A'],
  })
  const change = (x: any, grants = ['changes.propose']) => j.edit((s) => apply(s.model, x, grants))
  expect(() => change(p, [])).toThrow()
  expect(() =>
    change({ ...p, ops: [...p.ops, { op: 'setInitial', speciesId: 'B', value: -1 }] }),
  ).toThrow()
  expect(j.spec).toBe(before)
  expect(change(p).model.species[0].initial).toBe(20)
  expect(() => change(p)).toThrow()
  expect(j.undo().model.species).toEqual(before.model.species)
  expect(() => change(p)).toThrow()
})

test('omitting entities drops their feeds and exchanges and reindexes the remaining exchanges', () => {
  const model = structuredClone(example.model)
  model.species.push(species('C'))
  model.pulses = [
    { speciesId: 'A', step: 1, amount: 1 },
    { speciesId: 'B', step: 1, amount: 1 },
  ]
  const exchange = { a: 0, b: 2, va: 1, vb: 2, k: 0.1 }
  model.exchanges = [exchange, { ...exchange, a: 1 }]

  const filtered = omitModelItems(model, new Set(['B']))
  expect(filtered.species.map(({ id }) => id)).toEqual(['A', 'C'])
  expect(filtered.reactions).toEqual([])
  expect(filtered.pulses).toEqual([model.pulses[0]])
  expect(filtered.exchanges).toEqual([{ ...exchange, b: 1 }])
  expect(model.exchanges).toHaveLength(2)
  expect(model.exchanges[0].b).toBe(2)
})
