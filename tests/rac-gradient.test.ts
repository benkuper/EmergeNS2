import { expect, test } from 'vitest'
import {
  colorRateRange,
  missingRate,
  paintRateBand,
  rateLabel,
  rateRange,
  rateSamples,
  rateScaleRamp,
  rateScaleTicks,
  unicolorRateRamp,
  zeroRate,
} from '../apps/web/src/lib/rac-gradient'

test('positive decades occupy equal parts of the RAC color range', () => {
  const range = rateRange([0, null, NaN, 2e-8, 1e-7, 3e-7])!
  expect(colorRateRange(range)).toEqual({ first: -8, last: -7 })
  expect(rateScaleTicks(range, 300)).toEqual([
    { label: '1e-8', position: 0 },
    { label: '1e-7', position: 0.5 },
    { label: '1e-6', position: 1 },
  ])
  expect(rateScaleRamp(range)).toMatch(/45%, rgb\([\d, ]+\) 50%, rgb\([\d, ]+\) 95%/)
})

test('color scale labels thin out at compact widths and retain full decades', () => {
  const range = { min: 2e-8, max: 3 }
  const ticks = rateScaleTicks(range, 360)
  expect(ticks[0]).toEqual({ label: '1e-8', position: 0 })
  expect(ticks.at(-1)).toEqual({ label: '1e1', position: 1 })
  expect(ticks).toContainEqual({ label: '1e-4', position: 4 / 9 })

  const compact = rateScaleTicks(range, 144)
  expect(compact.length).toBeLessThan(ticks.length)
  expect(compact[0]).toEqual(ticks[0])
  expect(compact.at(-1)).toEqual(ticks.at(-1))
})

function pixelAtRate(rate: number, peak?: number) {
  const pixel = new Uint8ClampedArray(4)
  paintRateBand(
    [0],
    rateSamples([rate]),
    { min: 0, max: 1 },
    pixel,
    peak === undefined ? undefined : unicolorRateRamp(peak),
  )
  return [...pixel]
}

test('a decade brightens linearly and fades smoothly into the next decade', () => {
  const low = pixelAtRate(1e-8)
  const high = pixelAtRate(9.1e-8)
  const middle = pixelAtRate(5.05e-8)
  expect(Math.max(...low.slice(0, 3))).toBeLessThan(24)
  expect(midpointError(low, middle, high)).toBeLessThanOrEqual(1)
  const nextDecade = pixelAtRate(1e-7)
  expect(pixelAtRate(1e-7 * (1 - Number.EPSILON))).toEqual(nextDecade)
  expect(midpointError(high, pixelAtRate(9.55e-8), nextDecade)).toBeLessThanOrEqual(1)
})

test('successive decade hues follow the rainbow from blue through green to yellow', () => {
  const [blueRed, blueGreen, blueBlue] = pixelAtRate(9.1e-4)
  const [greenRed, greenGreen, greenBlue] = pixelAtRate(9.1e-2)
  const [yellowRed, yellowGreen, yellowBlue] = pixelAtRate(9.1)
  expect(blueBlue).toBeGreaterThan(blueGreen)
  expect(blueGreen).toBeGreaterThan(blueRed)
  expect(greenGreen).toBeGreaterThan(Math.max(greenRed, greenBlue))
  expect(yellowRed).toBeGreaterThan(yellowGreen)
  expect(yellowGreen).toBeGreaterThan(yellowBlue)
})

test('unicolor scales each core linearly from zero to the upper boundary of its peak decade', () => {
  const black = [0, 0, 0, 255]
  const yellow = pixelAtRate(9.1)
  const blue = pixelAtRate(9.1e-4)
  expect(pixelAtRate(0, 4)).toEqual(black)
  expect(pixelAtRate(10, 4)).toEqual(yellow)
  expect(pixelAtRate(1e-3, 5e-4)).toEqual(blue)
  expect(midpointError(black, pixelAtRate(5, 6), yellow)).toBeLessThanOrEqual(1)
  expect(midpointError(black, pixelAtRate(5e-4, 5e-4), blue)).toBeLessThanOrEqual(1)
  expect(yellow[0]).toBeGreaterThan(yellow[2])
  expect(blue[2]).toBeGreaterThan(blue[0])
  expect(unicolorRateRamp(4).upperExponent).toBe(1)
  expect(unicolorRateRamp(5e-4).upperExponent).toBe(-3)
})

function midpointError(low: number[], middle: number[], high: number[]) {
  return Math.max(...middle.map((channel, i) => Math.abs(channel - (low[i] + high[i]) / 2)))
}

test('single-decade and extreme ranges use finite colors and scientific labels', () => {
  expect(rateRange([0, null, Infinity])).toBeUndefined()
  expect(colorRateRange({ min: 6e-8, max: 6.1e-8 })).toEqual({ first: -8, last: -8 })
  const extreme = colorRateRange({ min: Number.MIN_VALUE, max: Number.MAX_VALUE })
  expect(extreme).toEqual({ first: -324, last: 308 })
  expect(pixelAtRate(Number.MIN_VALUE)[3]).toBe(255)
  expect(pixelAtRate(Number.MAX_VALUE)[3]).toBe(255)
  expect(pixelAtRate(Number.MIN_VALUE, Number.MIN_VALUE).slice(0, 3)).not.toEqual([0, 0, 0])
  expect(pixelAtRate(Number.MAX_VALUE, Number.MAX_VALUE).slice(0, 3)).not.toEqual([0, 0, 0])
  expect(rateLabel(3)).toBe('3e0')
  expect([...rateSamples([0, -1, null, NaN])]).toEqual([zeroRate, zeroRate, missingRate, missingRate])
})

test('rasterization keeps a short burst and distinguishes zero from missing data', () => {
  const times = Array.from({ length: 10_001 }, (_, i) => i)
  const values = times.map((time) => (time === 6_000 ? 1 : time < 5_000 ? null : 0))
  const pixels = new Uint8ClampedArray(4 * 4)
  paintRateBand(times, rateSamples(values), { min: 0, max: 10_000 }, pixels)
  expect([pixels[3], pixels[7], pixels[11], pixels[15]]).toEqual([96, 96, 255, 255])
  expect([...pixels.subarray(8, 12)]).toEqual(pixelAtRate(1))
})

test('zero hatching spans exclude missing rates and positive rates that render black', () => {
  const times = [0.5, 1.5, 2.5, 3.5, 4.5]
  const pixels = new Uint8ClampedArray(4 * times.length)
  const zeroSpans: [number, number][] = []
  const ramp = unicolorRateRamp(2)
  const view = { min: 0, max: 5 }

  for (const palette of [undefined, ramp]) {
    paintRateBand(times, rateSamples([0, 0, 1e-10, null, 0]), view, pixels, palette, zeroSpans)
    expect([...pixels.subarray(0, 4)]).toEqual([0, 0, 0, 255])
    expect(zeroSpans).toEqual([
      [0, 2],
      [4, 5],
    ])
  }
  expect([...pixels.subarray(8, 12)]).toEqual([0, 0, 0, 255])

  paintRateBand(times, rateSamples([1, 1, 1, 1, 1]), view, pixels, ramp, zeroSpans)
  expect(zeroSpans).toEqual([])
})

test('color at a time stays stable when zoomed into an irregular sample interval', () => {
  const times = [0, 4, 17, 81]
  const samples = rateSamples([0, 1e-6, 1, null])
  const colorAtCenter = (min: number, max: number, width: number) => {
    const pixels = new Uint8ClampedArray(width * 4)
    paintRateBand(times, samples, { min, max }, pixels)
    const offset = Math.floor(width / 2) * 4
    return [...pixels.subarray(offset, offset + 4)]
  }
  expect(colorAtCenter(0, 21, 21)).toEqual(colorAtCenter(10, 11, 1))
})
