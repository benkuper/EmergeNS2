import uPlot from 'uplot'
import { createSubscriber } from 'svelte/reactivity'

export type TraceRange = { min: number; max: number }

const span = ({ min, max }: TraceRange) => max - min
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const at = (range: TraceRange, fraction: number) => range.min + span(range) * fraction

export const minimumTraceSpan = 1e-16

export function validTraceRange(range: TraceRange) {
  const width = span(range)
  return Number.isFinite(width) && width >= minimumTraceSpan
}

export function sameTraceRange(a: TraceRange, b: TraceRange) {
  return a.min === b.min && a.max === b.max
}

export function animateTraceRange(initial: TraceRange, draw: (range: TraceRange) => void) {
  let current = initial
  let target = initial
  let start = initial
  let started = 0
  let lastFrame = 0
  let duration = 0
  let frame = 0
  let targetChanged: (() => void) | undefined
  const subscribe = createSubscriber((update) => {
    targetChanged = update
    return () => (targetChanged = undefined)
  })

  function tick(now: number) {
    lastFrame = now
    const progress = clamp((now - started) / duration, 0, 1)
    const eased = 1 - (1 - progress) ** 3
    current =
      progress === 1
        ? target
        : {
            min: start.min * (1 - eased) + target.min * eased,
            max: start.max * (1 - eased) + target.max * eased,
          }
    draw(current)
    frame = progress < 1 ? requestAnimationFrame(tick) : 0
  }

  function stop() {
    cancelAnimationFrame(frame)
    frame = 0
  }

  function move(next: TraceRange, milliseconds = 220) {
    if (!validTraceRange(next) || sameTraceRange(next, target)) return
    target = next
    targetChanged?.()
    if (milliseconds === 0 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      stop()
      draw((current = target))
      return
    }

    const now = performance.now()
    start = current
    duration = milliseconds
    // Keep an active frame when wheel or pointer events retarget the animation.
    started = frame ? Math.max(lastFrame, now - 16) : now
    if (!frame) {
      lastFrame = now
      frame = requestAnimationFrame(tick)
    }
  }

  return {
    get current() {
      return current
    },
    get target() {
      subscribe()
      return target
    },
    move,
    stop,
  }
}

export function traceTime(key: string, times: uPlot.AlignedData[0]) {
  const full = { min: times[0], max: times[times.length - 1] }
  const yFollowers = new Map<uPlot, (range?: TraceRange) => void>()
  const motion = animateTraceRange(full, (range) => {
    for (const plot of uPlot.sync(key).plots) plot.setScale('x', { ...range })
  })
  return {
    key,
    full,
    motion,
    followFocus(plot: uPlot, fit: (range?: TraceRange) => void) {
      yFollowers.set(plot, fit)
      return () => yFollowers.delete(plot)
    },
    focus(source: uPlot, range: TraceRange) {
      if (!validTraceRange(range) || sameTraceRange(range, motion.target)) return
      motion.move(range)
      for (const [plot, fit] of yFollowers) {
        if (plot !== source) fit(range)
      }
    },
    reset() {
      motion.move(full)
      for (const fit of yFollowers.values()) fit()
    },
  }
}

export type TraceTime = ReturnType<typeof traceTime>

export const traceTimeRightPadding = 16
export const traceTimeTopPadding = 24
export const traceTimeAxis = { size: 23, labelSize: 15, ticks: { size: 4 } }
export const traceTimeYAxis = {
  size: 68,
  labelSize: 14,
  labelGap: 2,
  labelFont: '600 11px system-ui',
  gap: 4,
}
export const traceTimeAxisSize = traceTimeYAxis.size + traceTimeYAxis.labelSize

export const traceValueLabels: uPlot.Axis.DynamicValues = (_, splits, _axis, _space, increment) => {
  const [mantissa, exponent] = increment.toExponential().split('e')
  const decimals = Math.max(0, (mantissa.split('.')[1]?.length ?? 0) - Number(exponent))
  return splits.map((value) => {
    if (value == null) return ''
    if (value === 0) return '0'
    const magnitude = Math.abs(value)
    if (magnitude >= 0.001 && magnitude < 1e6 && decimals <= 7) {
      return String(Number(value.toFixed(decimals)))
    }
    const exponent = Math.floor(Math.log10(magnitude))
    const digits = clamp(exponent + decimals, 0, 16)
    const [significand, power] = value.toExponential(digits).split('e')
    return Number(significand) + 'e' + Number(power)
  })
}

export function traceTimeCursor(time: TraceTime): uPlot.Cursor {
  return {
    y: false,
    bind: { mousedown: () => null, dblclick: () => null },
    sync: {
      key: time.key,
      scales: ['x', null],
      setSeries: false,
      filters: { pub: (type) => type === 'mousemove' || type === 'mouseleave' },
    },
  }
}

function traceIndexAtOrAfter(times: uPlot.AlignedData[0], time: number) {
  let low = 0
  let high = times.length
  while (low < high) {
    const midpoint = Math.floor((low + high) / 2)
    if (times[midpoint] < time) low = midpoint + 1
    else high = midpoint
  }
  return low
}

function traceYExtents(data: uPlot.AlignedData, shown: (index: number) => boolean, window?: TraceRange) {
  const [times] = data
  const start = window ? traceIndexAtOrAfter(times, window.min) : 0
  const end = window ? traceIndexAtOrAfter(times, window.max) : times.length
  let stop = end
  while (window && stop < times.length && times[stop] === window.max) stop++
  let min = Infinity
  let max = -Infinity

  function include(value: number | null | undefined) {
    if (value == null || !Number.isFinite(value)) return
    min = Math.min(min, value)
    max = Math.max(max, value)
  }

  function includeEdge(series: uPlot.AlignedData[number], index: number, x: number) {
    if (index === 0 || index === times.length || times[index] === x) return
    const left = series[index - 1]
    const right = series[index]
    if (left == null || right == null) return
    const fraction = (x - times[index - 1]) / (times[index] - times[index - 1])
    include(left + (right - left) * fraction)
  }

  for (let i = 1; i < data.length; i++) {
    if (!shown(i)) continue
    for (let index = start; index < stop; index++) include(data[i][index])
    if (window) {
      includeEdge(data[i], start, window.min)
      includeEdge(data[i], end, window.max)
    }
  }
  return { min, max }
}

export function fitTraceY(data: uPlot.AlignedData, shown: (index: number) => boolean, floor?: number) {
  const { min, max } = traceYExtents(data, shown)
  if (min === Infinity || (floor !== undefined && max <= floor)) {
    return { min: floor ?? 0, max: (floor ?? 0) + 1 }
  }
  const [lower, upper] = uPlot.rangeNum(Math.max(floor ?? -Infinity, min), max, 0.1, true)
  return { min: floor ?? lower!, max: upper! }
}

export function fitTraceWindowY(
  data: uPlot.AlignedData,
  shown: (index: number) => boolean,
  window: TraceRange,
  floor = -Infinity,
) {
  const { min, max } = traceYExtents(data, shown, window)
  if (min === Infinity) return undefined
  const lower = Math.max(floor, min)
  const upper = Math.max(lower, max)
  const padding = Math.max((upper - lower || Math.abs(upper) || 1) * 0.1, minimumTraceSpan)
  const range = { min: Math.max(floor, lower - padding), max: upper + padding }
  return validTraceRange(range) ? range : undefined
}

function shift(range: TraceRange, offset: number, min = -Infinity, max = Infinity) {
  const width = span(range)
  const lower = clamp(range.min + offset, min, max - width)
  return { min: lower, max: lower + width }
}

export function bindTraceViewport(
  plot: uPlot,
  time: TraceTime,
  reset: () => void,
  vertical?: {
    motion: ReturnType<typeof animateTraceRange>
    move: (range: TraceRange, duration?: number) => void
    fit: (range?: TraceRange) => void
    floor?: number
  },
) {
  const over = plot.over
  const controller = new AbortController()
  const options = { signal: controller.signal }
  const unfollow = vertical && time.followFocus(plot, vertical.fit)
  const threshold = 5
  let drag:
    | {
        id: number
        pan: boolean
        rect: DOMRect
        left: number
        top: number
        x: TraceRange
        y?: TraceRange
      }
    | undefined

  function box(event: PointerEvent, start: NonNullable<typeof drag>) {
    const { left, top, rect } = start
    const endX = clamp(event.clientX - rect.left, 0, rect.width)
    const endY = clamp(event.clientY - rect.top, 0, rect.height)
    const width = Math.abs(endX - left)
    const height = start.y ? Math.abs(endY - top) : 0
    return {
      left: width >= threshold ? Math.min(left, endX) : 0,
      top: height >= threshold ? Math.min(top, endY) : 0,
      width: width >= threshold ? width : rect.width,
      height: height >= threshold ? height : rect.height,
      zoomX: width >= threshold,
      zoomY: height >= threshold,
    }
  }

  function clearDrag() {
    drag = undefined
    delete over.dataset.panning
    delete over.dataset.focusing
    plot.setSelect({ left: 0, top: 0, width: 0, height: 0 }, false)
  }

  over.addEventListener(
    'pointerdown',
    (event) => {
      if (drag || event.button > 2 || event.button < 0) return
      const rect = over.getBoundingClientRect()
      if (!rect.width || !rect.height) return
      const pan = event.button !== 2 && !event.shiftKey
      drag = {
        id: event.pointerId,
        pan,
        rect,
        left: event.clientX - rect.left,
        top: event.clientY - rect.top,
        x: time.motion.current,
        y: vertical?.motion.current,
      }
      if (pan) over.dataset.panning = ''
      else over.dataset.focusing = ''
      over.setPointerCapture(event.pointerId)
      event.preventDefault()
    },
    options,
  )

  over.addEventListener(
    'pointermove',
    (event) => {
      if (!drag || drag.id !== event.pointerId) return
      const { rect, left, top, x, y } = drag
      if (drag.pan) {
        const dx = event.clientX - rect.left - left
        const dy = event.clientY - rect.top - top
        if (span(x) < span(time.full)) {
          time.motion.move(shift(x, (-dx / rect.width) * span(x), time.full.min, time.full.max), 90)
        }
        if (y && vertical && (dy !== 0 || vertical.motion.target.min !== y.min)) {
          vertical.move(shift(y, (dy / rect.height) * span(y), vertical.floor), 90)
        }
        return
      }
      const { zoomX, zoomY, ...selection } = box(event, drag)
      if (zoomX || zoomY) plot.setSelect(selection, false)
      else plot.setSelect({ left: 0, top: 0, width: 0, height: 0 }, false)
    },
    options,
  )

  over.addEventListener(
    'pointerup',
    (event) => {
      if (!drag || drag.id !== event.pointerId) return
      if (!drag.pan) {
        const { left, top, width, height, zoomX, zoomY } = box(event, drag)
        if (zoomX) {
          const x = time.motion.current
          time.focus(plot, {
            min: at(x, left / drag.rect.width),
            max: at(x, (left + width) / drag.rect.width),
          })
        }
        if (zoomY && vertical) {
          const y = vertical.motion.current
          vertical.move({
            min: at(y, 1 - (top + height) / drag.rect.height),
            max: at(y, 1 - top / drag.rect.height),
          })
        }
      }
      clearDrag()
    },
    options,
  )

  over.addEventListener(
    'lostpointercapture',
    (event) => {
      if (drag?.id === event.pointerId) clearDrag()
    },
    options,
  )

  over.addEventListener(
    'wheel',
    (event) => {
      if (!vertical || drag || !event.deltaY || event.ctrlKey) return
      const rect = over.getBoundingClientRect()
      if (!rect.height) return
      event.preventDefault()
      const y = vertical.motion.target
      const fraction = clamp(1 - (event.clientY - rect.top) / rect.height, 0, 1)
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1
      const factor = Math.exp(clamp(event.deltaY * unit * 0.002, -1, 1))
      const width = span(y) * factor
      const min = Math.max(vertical.floor ?? -Infinity, at(y, fraction) - width * fraction)
      vertical.move({ min, max: min + width }, 160)
    },
    { ...options, passive: false },
  )

  over.addEventListener('dblclick', reset, options)
  over.addEventListener('contextmenu', (event) => event.preventDefault(), options)
  return () => {
    controller.abort()
    unfollow?.()
  }
}
