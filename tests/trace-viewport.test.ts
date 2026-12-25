import { expect, test } from 'vitest'
import { fitTraceWindowY } from '../apps/web/src/lib/trace-viewport'

test('a focused window fits a visible line between samples and skips hidden traces', () => {
  const range = fitTraceWindowY(
    [
      [0, 2, 4],
      [0, 2, 100],
      [1000, 1000, 1000],
    ],
    (index) => index === 1,
    { min: 0.5, max: 1.5 },
    0,
  )
  expect(range).toEqual({ min: 0.4, max: 1.6 })
})

test('a focused window does not interpolate over missing samples', () => {
  expect(
    fitTraceWindowY(
      [
        [0, 2, 4],
        [1, null, 2],
      ],
      () => true,
      { min: 0.5, max: 3.5 },
      0,
    ),
  ).toBeUndefined()
})
