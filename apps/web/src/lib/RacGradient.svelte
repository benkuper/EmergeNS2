<script lang="ts">
  import { House } from '@lucide/svelte'
  import uPlot from 'uplot'
  import 'uplot/dist/uPlot.min.css'
  import {
    bindTraceViewport,
    sameTraceRange,
    traceTimeAxis,
    traceTimeCursor,
    traceTimeRightPadding,
    traceTimeTopPadding,
    traceTimeYAxis,
  } from './trace-viewport'
  import type { TraceTime } from './trace-viewport'
  import {
    colorRateRange,
    paintRateBand,
    rateLabel,
    rateRange,
    rateSamples,
    rateScaleRamp,
    rateScaleTicks,
    unicolorRateRamp,
    type Rate,
    type RateRange,
  } from './rac-gradient'
  import { reading } from './result-format'

  type Core = { key: string; name: string; color: string; values: Rate[] }
  let {
    times,
    cores,
    time,
    hidden,
    perCore,
    unicolor,
  }: {
    times: number[]
    cores: Core[]
    time: TraceTime
    hidden: { value: string[] }
    perCore: boolean
    unicolor: boolean
  } = $props()

  let canvas: HTMLDivElement
  let sample = $state<number | null>(null)
  let inspectedCore = $state<string>()
  let rampWidth = $state(0)
  const timeChanged = $derived(!sameTraceRange(time.motion.target, time.full))
  const hiddenKeys = $derived(new Set(hidden.value))
  const coreRanges = $derived(
    cores.map((core) => {
      const range = rateRange(core.values)
      return { ...core, range, ramp: range && unicolorRateRamp(range.max) }
    }),
  )
  const visible = $derived(
    coreRanges.flatMap((core) =>
      core.range && !hiddenKeys.has(core.key) ? [{ ...core, range: core.range }] : [],
    ),
  )
  const shared = $derived(rateRange(visible.flatMap(({ range }) => [range.min, range.max])))
  const rows = $derived(
    visible.map((core) => ({
      key: core.key,
      name: core.name,
      samples: rateSamples(core.values),
      ramp: core.ramp,
    })),
  )
  const legendCore = $derived(
    perCore ? (visible.find((core) => core.key === inspectedCore) ?? visible[0]) : undefined,
  )
  const legendRange = $derived(legendCore?.range ?? shared)
  const legendLabel = $derived(legendCore ? `${legendCore.name} color range` : 'Shared color range')
  const unicolorRamps = $derived.by(() => {
    if (!unicolor) return []
    const ramps = (legendCore ? [legendCore] : visible).flatMap(({ ramp }) => (ramp ? [ramp] : []))
    return [...new Map(ramps.map((ramp) => [ramp.upperExponent, ramp])).values()]
  })
  const legendTicks = $derived(!unicolor && legendRange ? rateScaleTicks(legendRange, rampWidth) : [])
  const ramp = $derived(!unicolor && legendRange ? rateScaleRamp(legendRange) : undefined)

  function formatRange(range: RateRange) {
    const { first, last } = colorRateRange(range)
    return `1e${first} – 1e${last + 1}`
  }

  function toggle(key: string) {
    hidden.value = hiddenKeys.has(key)
      ? hidden.value.filter((entry) => entry !== key)
      : [...hidden.value, key]
  }

  $effect(() => {
    const bands = rows
    const sampleTimes = times
    const rowCount = Math.max(1, bands.length)
    const sync = time
    const oneColorPerCore = unicolor
    const theme = getComputedStyle(canvas)
    const background = theme.getPropertyValue('--bg').trim()
    const stroke = theme.getPropertyValue('--muted').trim()
    const zeroStripe = theme.getPropertyValue('--zero-stripe').trim()
    const zeroSpans = bands.map((): [number, number][] => [])
    const strips = document.createElement('canvas')
    strips.height = rowCount
    const stripContext = strips.getContext('2d')!
    let stripPixels: ImageData | undefined
    sample = null

    function drawBands({ ctx, bbox: { left, top, width, height }, scales }: uPlot) {
      const { min, max } = scales.x
      if (!bands.length || width < 1 || height < 1 || min == null || max == null || min >= max) return
      const columns = Math.round(width)
      if (!stripPixels || strips.width !== columns) {
        strips.width = columns
        stripPixels = stripContext.createImageData(columns, rowCount)
      }
      // Rasterize one device-pixel-high strip per core and stretch it vertically into its row.
      const stride = height / rowCount
      const ratio = uPlot.pxRatio
      const bandHeight = Math.min(stride - Math.min(4 * ratio, stride * 0.24), 64 * ratio)
      const bytesPerRow = columns * 4
      for (const [i, band] of bands.entries()) {
        paintRateBand(
          sampleTimes,
          band.samples,
          { min, max },
          stripPixels.data.subarray(i * bytesPerRow, (i + 1) * bytesPerRow),
          oneColorPerCore ? band.ramp : undefined,
          zeroSpans[i],
        )
      }
      stripContext.putImageData(stripPixels, 0, 0)

      const hatch = zeroSpans.some((spans) => spans.length) ? new Path2D() : undefined
      if (hatch) {
        for (let x = left; x < left + width + height; x += 7 * ratio) {
          hatch.moveTo(x, top)
          hatch.lineTo(x - height, top + height)
        }
      }
      const columnWidth = width / columns
      ctx.save()
      ctx.imageSmoothingEnabled = false
      ctx.fillStyle = background
      ctx.strokeStyle = zeroStripe
      ctx.lineWidth = ratio
      for (let i = 0; i < bands.length; i++) {
        const y = top + (i + 0.5) * stride - bandHeight / 2
        ctx.save()
        ctx.beginPath()
        ctx.roundRect(left, y, width, bandHeight, Math.min(3 * ratio, bandHeight / 4))
        ctx.clip()
        ctx.fillRect(left, y, width, bandHeight)
        ctx.drawImage(strips, 0, i, columns, 1, left, y, width, bandHeight)
        const spans = zeroSpans[i]
        if (hatch && spans?.length) {
          ctx.beginPath()
          for (const [start, end] of spans) {
            ctx.rect(left + start * columnWidth, y, (end - start) * columnWidth, bandHeight)
          }
          ctx.clip()
          ctx.stroke(hatch)
        }
        ctx.restore()
      }
      ctx.restore()
    }

    const plot = new uPlot(
      {
        width: Math.max(1, canvas.clientWidth),
        height: Math.max(1, canvas.clientHeight),
        axes: [
          { ...traceTimeAxis, stroke, label: 'Time (s)', grid: { show: false } },
          {
            ...traceTimeYAxis,
            stroke,
            label: 'RAC',
            font: '10px system-ui',
            splits: () => bands.map((_, i) => rowCount - i - 0.5),
            values: (chart) => {
              const stride = chart.bbox.height / uPlot.pxRatio / rowCount
              const labelStep = Math.max(1, Math.ceil(10 / stride))
              return bands.map((core, i) => (i % labelStep === 0 ? core.name : ''))
            },
            grid: { show: false },
            ticks: { show: false },
          },
        ],
        padding: [traceTimeTopPadding, traceTimeRightPadding, null, null],
        scales: { x: { time: false, ...sync.motion.current }, y: { auto: false, range: [0, rowCount] } },
        series: [{}, { show: false }],
        legend: { show: false },
        cursor: traceTimeCursor(sync),
        hooks: {
          draw: [drawBands],
          setCursor: [(chart) => (sample = chart.cursor.idx ?? null)],
        },
      },
      [sampleTimes, []],
      canvas,
    )

    function inspectBand(event: PointerEvent) {
      const { top, height } = plot.over.getBoundingClientRect()
      const band = bands[Math.floor(((event.clientY - top) / height) * bands.length)]
      if (band) inspectedCore = band.key
    }

    const unbind = bindTraceViewport(plot, sync, sync.reset)
    plot.over.addEventListener('pointermove', inspectBand)
    plot.over.addEventListener('pointerdown', inspectBand)
    const observer = new ResizeObserver(() => {
      const { clientWidth: width, clientHeight: height } = canvas
      if (width && height && (width !== plot.width || height !== plot.height))
        plot.setSize({ width, height })
    })
    observer.observe(canvas)
    return () => {
      observer.disconnect()
      unbind()
      plot.over.removeEventListener('pointermove', inspectBand)
      plot.over.removeEventListener('pointerdown', inspectBand)
      plot.destroy()
    }
  })
</script>

<div class="gradient-view">
  {#if timeChanged}
    <button
      class="icon-button plot-home"
      type="button"
      title="Reset view"
      aria-label="Reset view"
      onclick={time.reset}
    >
      <House />
    </button>
  {/if}
  <div class="plot-area">
    <div
      class="gradient-canvas"
      bind:this={canvas}
      data-help="Drag to pan. Shift-drag or right-drag to zoom the timeline. Double-click to reset."
    ></div>
    {#if !rows.length}<p class="empty">All cores are hidden.</p>{/if}
  </div>
  <div class="scale-key" role="group" aria-label="Gradient color key">
    {#if legendRange}
      <span
        data-help={perCore
          ? 'Hover a band or focus its core to see that core’s scale.'
          : unicolor
            ? 'Each core uses the hue of its peak rate’s decade. The ramp runs from zero to the top of that decade.'
            : 'Each decade has its own rainbow hue. The shade fades into the next decade near each boundary.'}
        >{legendCore ? legendCore.name + ' · rate' : unicolor ? 'Rate' : 'Rate by decade'} (µM/s)</span
      >
      {#if unicolor}
        <div class="unicolor-key" role="group" aria-label={legendLabel}>
          {#each unicolorRamps as scale (scale.upperExponent)}
            <div class="color-bar">
              <div
                class="ramp"
                style:background={'linear-gradient(90deg, #000, ' + scale.color + ')'}
                aria-hidden="true"
              ></div>
              <div class="scale-ticks">
                <span class="scale-tick start" style:left="0">0</span>
                <span class="scale-tick end" style:left="100%">1e{scale.upperExponent}</span>
              </div>
            </div>
          {/each}
        </div>
      {:else}
        <div class="color-bar" role="group" aria-label={legendLabel}>
          <div
            class="ramp"
            bind:clientWidth={rampWidth}
            style:background={ramp}
            aria-hidden="true"
          ></div>
          <div class="scale-ticks">
            {#each legendTicks as tick (tick.position)}
              <span
                class={['scale-tick', { start: tick.position === 0, end: tick.position === 1 }]}
                style:left={tick.position * 100 + '%'}>{tick.label}</span
              >
            {/each}
          </div>
        </div>
      {/if}
    {/if}
    <div class="scale-states">
      <span class="neutral"><i class="zero-hatch" aria-hidden="true"></i>Zero</span>
      <span class="neutral missing"><i aria-hidden="true"></i>Missing</span>
    </div>
  </div>
  <div class="readings" aria-label="Core activity readings">
    <span class="time-reading"
      >Time (s) <strong>{reading(sample === null ? null : times[sample])}</strong></span
    >
    {#each coreRanges as core (core.key)}
      <button
        type="button"
        class="core-chip"
        style:--core-color={unicolor ? (core.ramp?.color ?? core.color) : core.color}
        aria-label={core.name}
        aria-pressed={!hiddenKeys.has(core.key)}
        onfocus={() => (inspectedCore = core.key)}
        onclick={() => toggle(core.key)}
      >
        <i class="trace-swatch" aria-hidden="true"></i>
        <span>{core.name}</span>
        {#if !hiddenKeys.has(core.key)}
          {#if perCore && core.range}
            <span class="range-label" title="Color range (µM/s)">
              {unicolor && core.ramp ? `0 – 1e${core.ramp.upperExponent}` : formatRange(core.range)}
            </span>
          {/if}
          <strong>{rateLabel(sample === null ? null : core.values[sample], 5)}</strong>
        {/if}
      </button>
    {/each}
  </div>
</div>

<style>
  .gradient-view {
    --zero-stripe: #2e2e2e;
    height: 100%;
    position: relative;
    display: grid;
    grid-template-rows: minmax(0, 1fr) auto 32px;
    gap: 4px;
  }
  .scale-key,
  .scale-states,
  .neutral,
  .readings,
  .time-reading {
    display: flex;
    align-items: center;
    gap: 5px;
  }
  .scale-key {
    flex-wrap: wrap;
    column-gap: 12px;
    color: var(--muted);
    font-size: 11px;
  }
  .scale-states {
    gap: 8px;
  }
  .scale-tick,
  strong {
    font-variant-numeric: tabular-nums;
    color: var(--text);
  }
  .ramp,
  .neutral i {
    display: block;
    height: 9px;
    border-radius: 2px;
  }
  .ramp {
    width: 100%;
  }
  .color-bar {
    flex: 1 1 9rem;
    min-width: min(100%, 9rem);
    max-width: 32rem;
  }
  .unicolor-key {
    display: flex;
    gap: 8px;
    flex: 1 1 9rem;
    min-width: min(100%, 9rem);
    max-width: 32rem;
    overflow-x: auto;
    scrollbar-width: thin;
  }
  .unicolor-key .color-bar {
    flex: 1 0 58px;
    min-width: 0;
  }
  .scale-ticks {
    position: relative;
    height: 15px;
  }
  .scale-tick {
    position: absolute;
    top: 3px;
    transform: translateX(-50%);
    font:
      10px/12px ui-monospace,
      Consolas,
      monospace;
    white-space: nowrap;
  }
  .scale-tick.start {
    transform: none;
  }
  .scale-tick.end {
    transform: translateX(-100%);
  }
  .scale-tick::before {
    content: '';
    position: absolute;
    top: -3px;
    left: 50%;
    height: 3px;
    border-left: 1px solid var(--muted);
  }
  .scale-tick.start::before {
    left: 0;
  }
  .scale-tick.end::before {
    left: auto;
    right: 0;
  }
  .neutral i {
    width: 9px;
    border: 1px solid var(--line);
    background: var(--bg);
  }
  .neutral .zero-hatch {
    background: repeating-linear-gradient(135deg, #000 0 3px, var(--zero-stripe) 3px 4px, #000 4px 5px);
  }
  .missing i {
    background: #8e9baf60;
  }
  .plot-area {
    min-width: 0;
    overflow: hidden;
    position: relative;
  }
  .gradient-canvas {
    height: 100%;
    min-width: 0;
  }
  .empty {
    position: absolute;
    top: 35%;
    left: 80px;
    right: 16px;
    text-align: center;
  }
  .readings {
    min-width: 0;
    overflow-x: auto;
    scrollbar-width: thin;
    align-items: start;
  }
  .time-reading,
  button.core-chip {
    flex: none;
    white-space: nowrap;
    min-height: 26px;
    padding: 3px 6px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--surface);
    font-size: 11px;
  }
  .time-reading strong,
  .core-chip strong {
    width: 12ch;
    font-family: ui-monospace, Consolas, monospace;
    text-align: end;
  }
  .range-label {
    font-variant-numeric: tabular-nums;
    color: var(--muted);
  }
  .trace-swatch {
    background: var(--core-color);
    margin: 0;
  }
  .core-chip[aria-pressed='false'] {
    color: var(--muted);
  }
  .core-chip[aria-pressed='false'] .trace-swatch {
    opacity: 0.25;
  }
</style>
