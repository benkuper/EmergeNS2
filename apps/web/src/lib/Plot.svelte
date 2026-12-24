<script lang="ts">
  import type { ResultManifest } from '@core/contracts/types'
  import TracePlot from './TracePlot.svelte'
  import { colorSwatches } from './species-colors'

  let { result, colors }: { result: ResultManifest; colors: Record<string, string> } = $props()
  let series = $derived(
    result.spec.model.species.map((species, i) => ({
      label: species.name,
      stroke: colors[species.id] ?? colorSwatches[i % colorSwatches.length],
      width: 2.4,
      points: { show: false },
    })),
  )
</script>

<TracePlot data={[result.t, ...result.values]} {series} label="Concentration (µM)" fill />
