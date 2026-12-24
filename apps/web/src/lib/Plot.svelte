<script lang="ts">
  import uPlot from 'uplot'
  import 'uplot/dist/uPlot.min.css'
  import type { ResultManifest } from '@core/contracts/types'
  let { result }: { result: ResultManifest } = $props()
  let el: HTMLDivElement
  const colors = ['#067f72', '#cb632e', '#6264bd', '#ba467c', '#659126']
  $effect(() => {
    const series = result.spec.model.species.map((s, i) => ({
      label: s.name,
      stroke: colors[i % colors.length],
      width: 2.4,
      points: { show: false },
    }))
    const plot = new uPlot(
      {
        width: el.clientWidth,
        height: 320,
        series: [{ label: 'Seconds' }, ...series],
        scales: { x: { time: false } },
        axes: [
          { label: 'Time (s)', stroke: '#647786' },
          { label: 'Concentration (µM)', stroke: '#647786' },
        ],
      },
      [result.t, ...result.values],
      el,
    )
    const observer = new ResizeObserver(() => plot.setSize({ width: el.clientWidth, height: 320 }))
    observer.observe(el)
    return () => {
      observer.disconnect()
      plot.destroy()
    }
  })
</script>

<div bind:this={el}></div>
