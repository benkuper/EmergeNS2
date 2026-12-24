<script lang="ts">
  import uPlot from 'uplot'
  import 'uplot/dist/uPlot.min.css'

  let {
    data,
    series,
    label,
    xLabel = 'Time (s)',
    height = 320,
    fill = false,
  }: {
    data: uPlot.AlignedData
    series: uPlot.Series[]
    label: string
    xLabel?: string
    height?: number
    fill?: boolean
  } = $props()
  let el: HTMLDivElement

  function legendValue(_: uPlot, value: number | null) {
    if (value === null || !Number.isFinite(value)) return '—'
    const magnitude = Math.abs(value)
    if (magnitude >= 100000 || (magnitude > 0 && magnitude < 0.001)) return value.toExponential(3)
    return String(Number(value.toPrecision(5)))
  }

  $effect(() => {
    const theme = getComputedStyle(el)
    const axis = {
      stroke: theme.getPropertyValue('--muted').trim(),
      grid: { stroke: theme.getPropertyValue('--raised').trim() },
    }
    const plot = new uPlot(
      {
        width: Math.max(1, el.clientWidth),
        height,
        series: [
          { label: xLabel, value: legendValue },
          ...series.map((item) => ({ value: legendValue, ...item })),
        ],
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
          ready: [
            (chart) => {
              chart.root.querySelectorAll('.u-legend th').forEach((header) => {
                const text = header.textContent?.trim()
                if (!text) return
                header.setAttribute('title', text)
              })
            },
          ],
        },
        scales: { x: { time: false } },
        axes: [
          { ...axis, label: xLabel },
          { ...axis, label },
        ],
      },
      data,
      el,
    )
    const legend = plot.root.querySelector<HTMLElement>('.u-legend')
    function resize() {
      const width = el.clientWidth
      if (!width) return
      const legendHeight = legend
        ? legend.offsetHeight + parseFloat(getComputedStyle(legend).marginTop)
        : 0
      const plotHeight = fill ? Math.max(140, el.clientHeight - legendHeight) : height
      if (width !== plot.width || plotHeight !== plot.height) plot.setSize({ width, height: plotHeight })
    }
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    if (fill && legend) observer.observe(legend)
    resize()
    return () => {
      observer.disconnect()
      plot.destroy()
    }
  })
</script>

<div
  class={['trace-plot', { fill }]}
  bind:this={el}
  data-help={(xLabel === 'Time (s)' ? label + ' over time' : label + ' by ' + xLabel) +
    '. Drag across the plot to zoom.'}
></div>

<style>
  .trace-plot {
    min-width: 0;
  }

  .trace-plot.fill {
    height: 100%;
  }

  .trace-plot :global(.u-wrap) {
    border-radius: var(--radius, 5px);
  }

  .trace-plot :global(.u-legend.u-inline) {
    --legend-row-height: 26px;
    --legend-gap: 4px;
    width: 100%;
    max-height: calc(3 * var(--legend-row-height) + 2 * var(--legend-gap));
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
