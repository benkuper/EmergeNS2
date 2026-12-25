<script lang="ts">
  import { House } from '@lucide/svelte'
  import { untrack } from 'svelte'
  import uPlot from 'uplot'
  import 'uplot/dist/uPlot.min.css'
  import {
    animateTraceRange,
    bindTraceViewport,
    fitTraceWindowY,
    fitTraceY,
    minimumTraceSpan,
    sameTraceRange,
    traceTimeAxis,
    traceTimeAxisSize,
    traceTimeCursor,
    traceTimeRightPadding,
    traceTimeTopPadding,
    traceTimeYAxis,
    traceValueLabels,
    validTraceRange,
    type TraceRange,
    type TraceTime,
  } from './trace-viewport'

  let {
    data,
    series,
    label,
    compactLabel,
    xLabel = 'Time (s)',
    height = 320,
    fill = false,
    viewport,
  }: {
    data: uPlot.AlignedData
    series: uPlot.Series[]
    label: string
    compactLabel?: string
    xLabel?: string
    height?: number
    fill?: boolean
    viewport?: {
      time: TraceTime
      seriesKeys: string[]
      hidden: { value: string[] }
      minY?: number
    }
  } = $props()
  let el: HTMLDivElement
  let verticalRange = $state.raw<TraceRange>()
  let verticalChanged = $state(false)
  let resetView = $state<() => void>()
  let setVerticalRange = $state<(range: TraceRange, duration?: number) => void>()
  let updateData: ((next: uPlot.AlignedData) => void) | undefined
  let plotHeightPixels = 1
  let boundDrag:
    | {
        id: number
        bound: keyof TraceRange
        x: number
        y: number
        unitsPerPixel?: number
      }
    | undefined
  let suppressBoundClick = false
  const timeChanged = $derived(
    viewport && !sameTraceRange(viewport.time.motion.target, viewport.time.full),
  )
  const bounds = ['max', 'min'] as const

  function legendValue(_: uPlot, value: number | null) {
    if (value === null || !Number.isFinite(value)) return '—'
    return formatBound(value)
  }

  function formatBound(value: number) {
    const magnitude = Math.abs(value)
    if (magnitude >= 100000 || (magnitude > 0 && magnitude < 0.001)) return value.toExponential(3)
    return String(Number(value.toPrecision(5)))
  }

  function editBound(event: Event & { currentTarget: HTMLInputElement }, bound: keyof TraceRange) {
    if (!verticalRange) return
    const field = event.currentTarget
    const next = { ...verticalRange, [bound]: field.valueAsNumber }
    if (field.validity.valid && validTraceRange(next) && !sameTraceRange(next, verticalRange)) {
      setVerticalRange?.(next)
    }
    field.value = formatBound(verticalRange[bound])
  }

  function finishBound(event: KeyboardEvent & { currentTarget: HTMLInputElement }, value: number) {
    if (event.key !== 'Enter' && event.key !== 'Escape') return
    event.preventDefault()
    if (event.key === 'Escape') event.currentTarget.value = String(value)
    event.currentTarget.blur()
  }

  function startBoundDrag(
    event: PointerEvent & { currentTarget: HTMLInputElement },
    bound: keyof TraceRange,
  ) {
    if (event.button !== 0 || !event.isPrimary || boundDrag) return
    suppressBoundClick = false
    boundDrag = { id: event.pointerId, bound, x: event.clientX, y: event.clientY }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function updateBoundDrag(event: PointerEvent & { currentTarget: HTMLInputElement }) {
    const drag = boundDrag
    if (!drag || drag.id !== event.pointerId || !verticalRange) return
    const dy = drag.y - event.clientY
    if (drag.unitsPerPixel === undefined) {
      if (Math.abs(dy) < 4 || Math.abs(dy) < Math.abs(event.clientX - drag.x)) return
      event.currentTarget.blur()
      event.currentTarget.dataset.scrubbing = ''
      drag.unitsPerPixel = (verticalRange.max - verticalRange.min) / Math.max(1, plotHeightPixels)
    }
    event.preventDefault()
    drag.y = event.clientY
    const range = verticalRange
    const value = range[drag.bound] + dy * drag.unitsPerPixel
    const other = drag.bound === 'min' ? range.max : range.min
    const gap = Math.min(
      range.max - range.min,
      Math.max(minimumTraceSpan, drag.unitsPerPixel) + Math.abs(other) * Number.EPSILON,
    )
    const next =
      drag.bound === 'min'
        ? { ...range, min: Math.max(viewport?.minY ?? -Infinity, Math.min(value, other - gap)) }
        : { ...range, max: Math.max(value, other + gap) }
    if (!sameTraceRange(range, next)) setVerticalRange?.(next, 0)
  }

  function endBoundDrag(event: PointerEvent & { currentTarget: HTMLInputElement }) {
    if (boundDrag?.id !== event.pointerId) return
    suppressBoundClick = boundDrag.unitsPerPixel !== undefined
    boundDrag = undefined
    delete event.currentTarget.dataset.scrubbing
    if (!suppressBoundClick && event.type === 'pointerup' && event.pointerType === 'touch') {
      event.currentTarget.focus()
    }
  }

  $effect(() => {
    let plottedData = untrack(() => data)
    const controls = viewport
    const sync = controls?.time
    const hidden = new Set(untrack(() => controls?.hidden.value))
    const theme = getComputedStyle(el)
    const axis = {
      stroke: theme.getPropertyValue('--muted').trim(),
      grid: { stroke: theme.getPropertyValue('--raised').trim() },
    }
    const yLabel: uPlot.Axis.Label = compactLabel
      ? ({ ctx, bbox }) =>
          ctx.measureText(label).width + 4 * uPlot.pxRatio <= bbox.height ? label : compactLabel
      : label
    const buttons = new Map<number, HTMLButtonElement>()
    const traces = series.map((item, i) => {
      if (!controls) return { value: legendValue, ...item }
      const show = !hidden.has(controls.seriesKeys[i])
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'trace-legend-toggle'
      button.textContent = String(item.label)
      button.setAttribute('aria-pressed', String(show))
      buttons.set(i + 1, button)
      return { value: legendValue, ...item, show, label: button }
    })
    let plot: uPlot
    const shown = (i: number) => (plot ? plot.series[i].show : traces[i - 1].show) !== false
    const fitY = () => fitTraceY(plottedData, shown, controls?.minY)
    let homeY = controls && fitY()
    const vertical = homeY && animateTraceRange(homeY, (range) => plot.setScale('y', { ...range }))
    let disposed = false
    let visibilityQueued = false
    let fittedToWindow = false

    function moveY(range: TraceRange, duration?: number) {
      if (!vertical || !homeY || range.min < (controls?.minY ?? -Infinity) || !validTraceRange(range))
        return
      fittedToWindow = false
      vertical.move(range, duration)
      verticalRange = range
      verticalChanged = !sameTraceRange(range, homeY)
    }

    function fitWindow(window?: TraceRange) {
      if (!window) {
        if (fittedToWindow && homeY) moveY(homeY)
        return
      }
      const fitted = fitTraceWindowY(plottedData, shown, window, controls?.minY)
      if (fitted) {
        moveY(fitted)
        fittedToWindow = true
      }
    }

    function reset() {
      if (!sync || !homeY) return
      moveY(homeY)
      sync.reset()
    }

    plot = new uPlot(
      {
        width: Math.max(1, el.clientWidth),
        height,
        series: [{ label: xLabel, value: legendValue }, ...traces],
        legend: {
          markers: {
            width: 0,
            fill: (chart, index) => {
              const stroke = chart.series[index].stroke
              const color = typeof stroke === 'function' ? stroke(chart, index) : stroke
              return typeof color === 'string' ? color : 'currentColor'
            },
          },
        },
        hooks: {
          setSeries: [
            (_, index, { show }) => {
              if (!controls || !vertical || index === null || show === undefined) return
              buttons.get(index)?.setAttribute('aria-pressed', String(show))
              const key = controls.seriesKeys[index - 1]
              if (show) hidden.delete(key)
              else hidden.add(key)
              if (visibilityQueued) return
              visibilityQueued = true
              queueMicrotask(() => {
                visibilityQueued = false
                if (disposed) return
                controls.hidden.value = [...hidden]
                const atHome = homeY && sameTraceRange(vertical.target, homeY)
                homeY = fitY()
                if (fittedToWindow && sync) fitWindow(sync.motion.target)
                else if (atHome) moveY(homeY)
                verticalChanged = !sameTraceRange(vertical.target, homeY)
              })
            },
          ],
          ready: [
            (chart) => {
              chart.root.querySelectorAll('.u-legend th').forEach((header) => {
                const text = header.textContent?.trim()
                if (!text) return
                header.setAttribute('title', text)
              })
            },
          ],
          setSize: [
            ({ bbox: { top, height } }) => {
              if (!controls) return
              plotHeightPixels = height / uPlot.pxRatio
              el.style.setProperty('--plot-bottom', (top + height) / uPlot.pxRatio + 'px')
            },
          ],
        },
        cursor: sync && traceTimeCursor(sync),
        scales: {
          x: { time: false, ...sync?.motion.current },
          ...(vertical && {
            y: {
              auto: false,
              range: (): [number, number] => [vertical.current.min, vertical.current.max],
            },
          }),
        },
        padding: sync && [traceTimeTopPadding, traceTimeRightPadding, null, null],
        axes: [
          { ...axis, ...(sync && traceTimeAxis), label: xLabel },
          {
            ...axis,
            values: traceValueLabels,
            label: yLabel,
            ...(sync && { ...traceTimeYAxis, font: '11px system-ui', ticks: { size: 4 } }),
          },
        ],
      },
      plottedData,
      el,
    )
    updateData = (next) => {
      if (next === plottedData) return
      plottedData = next
      if (!vertical) {
        plot.setData(next)
        return
      }
      const atHome = homeY && sameTraceRange(vertical.target, homeY)
      homeY = fitY()
      plot.batch(() => {
        plot.setData(next, false)
        if (fittedToWindow && sync) fitWindow(sync.motion.target)
        else if (atHome && homeY) moveY(homeY, 0)
        plot.redraw()
      })
    }
    let unbind: (() => void) | undefined
    if (controls && vertical) {
      verticalRange = vertical.current
      verticalChanged = false
      resetView = reset
      setVerticalRange = moveY
      unbind = bindTraceViewport(plot, controls.time, reset, {
        motion: vertical,
        move: moveY,
        fit: fitWindow,
        floor: controls.minY,
      })
    }
    const legend = plot.root.querySelector<HTMLElement>('.u-legend')
    function resize() {
      const width = el.clientWidth
      if (!width) return
      const minimumPlotHeight = controls ? 128 : 140
      const legendGap = legend ? parseFloat(getComputedStyle(legend).marginTop) : 0
      if (fill && controls && legend) {
        const legendSpace = Math.max(26, el.clientHeight - minimumPlotHeight - legendGap)
        legend.style.setProperty('--legend-space', legendSpace + 'px')
      }
      const legendHeight = legend ? legend.offsetHeight + legendGap : 0
      const plotHeight = fill ? Math.max(minimumPlotHeight, el.clientHeight - legendHeight) : height
      if (width !== plot.width || plotHeight !== plot.height) plot.setSize({ width, height: plotHeight })
    }
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    if (fill && legend) observer.observe(legend)
    resize()
    return () => {
      updateData = undefined
      disposed = true
      unbind?.()
      vertical?.stop()
      observer.disconnect()
      plot.destroy()
    }
  })

  $effect(() => {
    const next = data
    untrack(() => updateData?.(next))
  })
</script>

<div class={['trace-plot', { fill, interactive: viewport }]}>
  <div
    class="trace-canvas"
    bind:this={el}
    style:--axis-width={viewport ? traceTimeAxisSize + 'px' : undefined}
    data-help={(xLabel === 'Time (s)' ? label + ' over time' : label + ' by ' + xLabel) +
      (viewport
        ? '. Drag to pan. Shift-drag or right-drag to zoom. Scroll to zoom vertically. Double-click to reset.'
        : '. Drag across the plot to zoom.')}
  >
    {#if viewport && verticalRange}
      {#each bounds as bound}
        <input
          class={['trace-bound', bound]}
          aria-label={'Y ' + bound}
          data-help={'Drag up or down to adjust the vertical ' +
            (bound === 'min' ? 'minimum' : 'maximum') +
            '. Click to type a value and press Enter.'}
          type="number"
          step="any"
          min={viewport.minY}
          value={formatBound(verticalRange[bound])}
          title={String(verticalRange[bound])}
          required
          onblur={(event) => (event.currentTarget.value = formatBound(verticalRange![bound]))}
          onchange={(event) => editBound(event, bound)}
          onkeydown={(event) => finishBound(event, verticalRange![bound])}
          onpointerdown={(event) => startBoundDrag(event, bound)}
          onpointermove={updateBoundDrag}
          onpointerup={endBoundDrag}
          onpointercancel={endBoundDrag}
          onlostpointercapture={endBoundDrag}
          onclick={(event) => {
            if (suppressBoundClick) event.preventDefault()
            suppressBoundClick = false
          }}
        />
      {/each}
      {#if timeChanged || verticalChanged}
        <button
          class="icon-button plot-home"
          type="button"
          title="Reset view"
          aria-label="Reset view"
          onclick={resetView}
        >
          <House />
        </button>
      {/if}
    {/if}
  </div>
</div>

<style>
  .trace-plot {
    min-width: 0;
  }

  .trace-plot.fill {
    height: 100%;
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }

  .trace-canvas {
    flex: 1;
    min-width: 0;
    min-height: 0;
    position: relative;
  }

  .trace-canvas input.trace-bound {
    position: absolute;
    inset-inline-start: 0;
    z-index: 3;
    width: calc(var(--axis-width) - 13px);
    height: 20px;
    padding: 1px 5px;
    background: var(--surface);
    font-size: 11px;
    text-align: right;
    appearance: textfield;
    cursor: ns-resize;
    touch-action: none;
  }

  .trace-bound::-webkit-inner-spin-button,
  .trace-bound::-webkit-outer-spin-button {
    appearance: none;
    margin: 0;
  }

  .trace-canvas input.trace-bound:focus {
    width: max(calc(var(--axis-width) - 13px), 17ch);
    cursor: text;
  }

  .trace-canvas input.trace-bound:global([data-scrubbing]) {
    border-color: var(--accent);
    cursor: ns-resize;
  }

  .trace-bound.max {
    top: 0;
  }

  .trace-bound.min {
    top: calc(var(--plot-bottom, 0px) + 2px);
  }

  .trace-plot :global(button.trace-legend-toggle) {
    all: unset;
    display: block;
    width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    cursor: pointer;
  }

  .trace-plot :global(button.trace-legend-toggle:focus-visible) {
    outline: 1px solid var(--accent);
    outline-offset: -1px;
  }

  .trace-plot :global(.u-wrap) {
    border-radius: var(--radius, 5px);
  }

  .trace-plot :global(.u-legend.u-inline) {
    --legend-row-height: 26px;
    --legend-gap: 4px;
    width: 100%;
    max-height: min(
      calc(3 * var(--legend-row-height) + 2 * var(--legend-gap)),
      var(--legend-space, 100vh)
    );
    margin: 3px 0 0;
    overflow: auto;
    overscroll-behavior: contain;
    scrollbar-gutter: stable;
    scrollbar-width: thin;
    border-radius: var(--radius, 5px);
    text-align: left;
    font: inherit;
    font-size: 11px;
    line-height: 1.3;
  }

  .trace-plot :global(.u-legend tbody) {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 8.5rem), 1fr));
    grid-auto-rows: var(--legend-row-height);
    gap: var(--legend-gap);
  }

  .trace-plot :global(.u-inline .u-series) {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 11ch;
    align-items: center;
    gap: 4px;
    min-width: 0;
    margin: 0;
    padding: 3px 6px;
    border: 1px solid var(--line);
    border-radius: var(--radius, 5px);
    background: var(--surface);
    font-family: ui-monospace, Consolas, monospace;
    transition:
      background-color 140ms,
      border-color 140ms;
  }

  .trace-plot :global(.u-inline .u-series:hover) {
    background: var(--raised);
  }

  .trace-plot :global(.u-series th),
  .trace-plot :global(.u-series .u-value) {
    min-width: 0;
    padding: 0;
    border: 0;
    background: transparent;
  }

  .trace-plot :global(.u-series th) {
    display: flex;
    align-items: center;
    gap: 5px;
    font-family: system-ui, sans-serif;
    font-weight: 550;
  }

  .trace-plot :global(.u-inline.u-live th::after) {
    content: none;
  }

  .trace-plot :global(.u-series .u-label),
  .trace-plot :global(.u-series .u-value) {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .trace-plot :global(.u-series .u-value) {
    text-align: right;
    font-variant-numeric: tabular-nums;
    color: var(--text);
  }

  .trace-plot :global(.u-series .u-marker) {
    flex: none;
    width: 8px;
    height: 8px;
    margin: 0;
    border-radius: 2px;
  }

  .trace-plot :global(.u-series:first-child .u-marker) {
    display: none;
  }
</style>
