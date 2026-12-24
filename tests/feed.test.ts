import { test, expect } from 'vitest'
import { compileFeed, type Feed } from '../packages/extension-sdk/feed'
import { example } from '../packages/workbench'
test('extension and direct feeds compile to identical events', () => {
  const f: Feed = {
    kind: 'core.feed.v1',
    baseRevision: 1,
    speciesId: 'B',
    step: 4,
    amount: { scale: 0.2, value: { initial: 'A' } },
  }
  expect(compileFeed(example.model, f)).toEqual({ speciesId: 'B', step: 4, amount: 2 })
  expect(() => compileFeed(example.model, { ...f, amount: { initial: 'missing' } })).toThrow()
})
