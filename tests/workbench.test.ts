import { test, expect } from 'vitest'
import { apply, Journal, projection } from '../packages/workbench'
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
