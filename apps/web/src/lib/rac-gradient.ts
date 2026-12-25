export type Rate = number | null | undefined
export type RateRange = { min: number; max: number }
type RateDecades = { first: number; last: number }
type UnicolorRamp = { upperExponent: number; high: number[]; color: string }
export const missingRate = -2
export const zeroRate = -1

const missingColor = [142, 155, 175]
const firstDecade = -324
const lastDecade = 308
const decades = lastDecade - firstDecade + 1
const colorPeak = 0.9
const powersOfTen = Array.from({ length: decades + 1 }, (_, index) => Number(`1e${firstDecade + index}`))

const palette = Array.from({ length: decades }, (_, index) => {
  // Follow the rainbow from cool to warm, keeping the hue anchored to the exponent.
  const hue = (((42 - (firstDecade + index) * 42.5) % 360) + 360) % 360
  const shade = (lightness: number) => {
    const chroma = 0.9 * Math.min(lightness, 1 - lightness)
    return [0, 8, 4].map((channel) => {
      const position = (channel + hue / 30) % 12
      return Math.round(
        255 * (lightness - chroma * Math.max(-1, Math.min(position - 3, 9 - position, 1))),
      )
    })
  }
  return { low: shade(0.045), high: shade(0.61) }
})

function decadeEnd(index: number) {
  return palette[index + 1]?.low ?? palette[index].high
}

function decadeIndex(value: number) {
  const index = Math.floor(Math.log10(value)) - firstDecade
  // A logarithm can round a value just below a power of ten up to the boundary.
  if (value < powersOfTen[index]) return index - 1
  if (value >= powersOfTen[index + 1]) return index + 1
  return index
}

function rateRatio(rate: number, index: number) {
  const power = powersOfTen[index]
  if (power === Infinity) return rate / powersOfTen[index - 1] / 10
  // Scale subnormal rates first so the ratio also works below 1e-323.
  return power < 1e-308 ? (rate * 1e308) / powersOfTen[index + 308] : rate / power
}

export function unicolorRateRamp(peak: number): UnicolorRamp {
  const index = decadeIndex(peak)
  const { high } = palette[index]
  return { upperExponent: index + firstDecade + 1, high, color: `rgb(${high.join(', ')})` }
}

export function rateRange(values: Iterable<Rate>): RateRange | undefined {
  let min = Infinity
  let max = 0
  for (const value of values) {
    if (value == null || !Number.isFinite(value) || value <= 0) continue
    min = Math.min(min, value)
    max = Math.max(max, value)
  }
  return max > 0 ? { min, max } : undefined
}

export function colorRateRange({ min, max }: RateRange): RateDecades {
  return { first: decadeIndex(min) + firstDecade, last: decadeIndex(max) + firstDecade }
}

export function rateScaleRamp(range: RateRange) {
  const { first, last } = colorRateRange(range)
  const count = last - first + 1
  const start = first - firstDecade
  const stops = [`rgb(${palette[start].low.join(', ')}) 0%`]
  for (let offset = 0; offset < count; offset++) {
    const index = start + offset
    stops.push(
      `rgb(${palette[index].high.join(', ')}) ${(100 * (offset + colorPeak)) / count}%`,
      `rgb(${decadeEnd(index).join(', ')}) ${(100 * (offset + 1)) / count}%`,
    )
  }
  return `linear-gradient(90deg, ${stops.join(', ')})`
}

export function rateLabel(value: Rate, fractionDigits = 2) {
  if (value == null || !Number.isFinite(value)) return '—'
  if (value === 0) return '0'
  const [mantissa, exponent] = value.toExponential(fractionDigits).split('e')
  return `${Number(mantissa)}e${Number(exponent)}`
}

export function rateScaleTicks(range: RateRange, width: number) {
  const { first, last } = colorRateRange(range)
  const end = last + 1
  const count = end - first
  const left = `1e${first}`
  const right = `1e${end}`
  const ticks = [{ label: left, position: 0 }]
  if (width > 0) {
    const step = Math.max(1, Math.ceil((count * 44) / width))
    const leftSpace = (left.length * 6 + 22) / width
    const rightSpace = (right.length * 6 + 22) / width
    for (let exponent = Math.ceil(first / step) * step; exponent < end; exponent += step) {
      const position = (exponent - first) / count
      if (position >= leftSpace && position <= 1 - rightSpace)
        ticks.push({ label: `1e${exponent}`, position })
    }
  }
  ticks.push({ label: right, position: 1 })
  return ticks
}

export function rateSamples(values: readonly Rate[]) {
  return Float64Array.from(values, (value) => {
    if (value == null || !Number.isFinite(value)) return missingRate
    if (value <= 0) return zeroRate
    return value
  })
}

export function paintRateBand(
  times: readonly number[],
  samples: Float64Array,
  view: { min: number; max: number },
  pixels: Uint8ClampedArray,
  unicolor?: UnicolorRamp,
  zeroSpans?: [number, number][],
) {
  if (zeroSpans) zeroSpans.length = 0
  let low = 0
  let high = times.length
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (times[middle] < view.min) low = middle + 1
    else high = middle
  }
  let next = low
  const step = (view.max - view.min) / (pixels.length / 4)
  for (let offset = 0; offset < pixels.length; offset += 4) {
    const center = view.min + step * (offset / 4 + 0.5)
    const end = center + step / 2
    let peak = -Infinity
    while (next < times.length && times[next] <= center) {
      peak = Math.max(peak, samples[next++] ?? missingRate)
    }

    const before = next > 0 ? (samples[next - 1] ?? missingRate) : undefined
    const after = next < times.length ? (samples[next] ?? missingRate) : undefined
    let rate = before ?? after ?? missingRate
    if (before !== undefined && after !== undefined) {
      const progress = (center - times[next - 1]) / (times[next] - times[next - 1])
      rate =
        before > 0 && after > 0 ? before + (after - before) * progress : progress < 0.5 ? before : after
    }

    // At overview zoom one pixel can contain many samples. Keep short positive bursts visible.
    while (next < times.length && times[next] <= end) {
      peak = Math.max(peak, samples[next++] ?? missingRate)
    }
    if (peak > 0) rate = Math.max(rate, peak)

    if (rate === zeroRate) {
      if (zeroSpans) {
        const column = offset / 4
        const last = zeroSpans.at(-1)
        if (last?.[1] === column) last[1] = column + 1
        else zeroSpans.push([column, column + 1])
      }
      pixels.fill(0, offset, offset + 3)
      pixels[offset + 3] = 255
    } else if (unicolor && rate >= 0) {
      const shade = Math.min(1, rateRatio(rate, unicolor.upperExponent - firstDecade))
      for (let channel = 0; channel < 3; channel++)
        pixels[offset + channel] = unicolor.high[channel] * shade
      pixels[offset + 3] = 255
    } else if (rate > 0) {
      const index = decadeIndex(rate)
      const { low, high } = palette[index]
      const shade = Math.min(1, Math.max(0, (rateRatio(rate, index) - 1) / 9))
      const rising = shade <= colorPeak
      const from = rising ? low : high
      const to = rising ? high : decadeEnd(index)
      const mix = rising ? shade / colorPeak : (shade - colorPeak) / (1 - colorPeak)
      for (let channel = 0; channel < 3; channel++) {
        pixels[offset + channel] = from[channel] + (to[channel] - from[channel]) * mix
      }
      pixels[offset + 3] = 255
    } else {
      if (rate === missingRate) pixels.set(missingColor, offset)
      pixels[offset + 3] = rate === missingRate ? 96 : 0
    }
  }
}
