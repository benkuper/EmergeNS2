<script lang="ts">
  import type { ResultManifest } from '@core/contracts/types'
  import TracePlot from './TracePlot.svelte'
  import { colorSwatches } from './species-colors'

  type Core = { species: string[]; reactions: string[]; activity: [number, number | null][] }
  let {
    runs,
    index,
    select,
  }: { runs: ResultManifest[]; index: number; select: (index: number) => void } = $props()
  let run = $derived(runs[index])
  let unsupported = $derived(
    run?.spec.model.exchanges?.length
      ? 'RAC activity requires a single patch run.'
      : run && (run.spec.model.species.length > 8 || run.spec.model.reactions.length > 8)
        ? 'Bounded core search supports up to 8 species and 8 reactions.'
        : '',
  )
  const detailsId = $props.id()
  let showDetails = $state(false)
  let search = $state.raw<{ run: ResultManifest; cores: Core[] }>()
  let error = $state('')
  let realized = $derived(
    search?.run === run
      ? (search?.cores.flatMap((core, i) => {
          const active = core.activity.filter(([, value]) => value !== null && value > 0)
          if (!active.length) return []
          return [
            {
              ...core,
              name: 'Core ' + (i + 1),
              first: active[0][0],
              peak: Math.max(...active.map(([, value]) => value!)),
            },
          ]
        }) ?? [])
      : [],
  )
  let hasPlot = $derived(!unsupported && !error && realized.length > 0 && (run?.t.length ?? 0) > 1)

  $effect(() => {
    if (!run || unsupported) return
    const snapshot = run
    error = ''
    const worker = new Worker(new URL('./research.worker.ts', import.meta.url), { type: 'module' })
    const timer = setTimeout(() => {
      error = 'Core search reached its time budget.'
      worker.terminate()
    }, 15000)
    worker.onmessage = ({ data }) => {
      if (data.error) error = data.error
      else search = { run: snapshot, ...data.out }
      clearTimeout(timer)
      worker.terminate()
    }
    worker.onerror = () => {
      error = 'RAC analysis is unavailable.'
      clearTimeout(timer)
      worker.terminate()
    }
    worker.postMessage({ spec: snapshot.spec, samples: [snapshot.t, snapshot.values] })
    return () => {
      clearTimeout(timer)
      worker.terminate()
    }
  })
</script>

<div class="racs-view">
  {#if run}
    <div class="racs-toolbar">
      <select
        aria-label="Recorded run"
        data-help="Choose the recorded run used to calculate core activity."
        value={index}
        onchange={(event) => select(Number(event.currentTarget.value))}
      >
        {#each runs as entry, i (entry)}
          <option value={i}>Run {i + 1} · Rev {entry.spec.model.revision} · {entry.provider}</option>
        {/each}
      </select>
      {#if hasPlot}
        <button
          aria-expanded={showDetails}
          aria-controls={detailsId}
          onclick={() => (showDetails = !showDetails)}>Core details</button
        >
      {/if}
    </div>
    {#if unsupported}
      <p>{unsupported}</p>
    {:else if error}
      <p role="alert">{error}</p>
    {:else if !search || search.run !== run}
      <p role="status">Checking core activity in recorded samples…</p>
    {:else if realized.length}
      {#if hasPlot}
        <div class="activity-plot">
          <TracePlot
            data={[run.t, ...realized.map((core) => core.activity.map(([, value]) => value))]}
            series={realized.map((core, i) => ({
              label: core.name,
              stroke: colorSwatches[i % colorSwatches.length],
              width: 2,
              points: { show: false },
            }))}
            label="Minimum net production (µM/s)"
            fill
          />
        </div>
      {/if}
      <div
        id={detailsId}
        class={['core-details', { 'with-plot': hasPlot }]}
        hidden={hasPlot && !showDetails}
      >
        <table>
          <thead
            ><tr
              ><th scope="col">Core</th><th scope="col">Species</th><th scope="col">Reactions</th><th
                scope="col">First active · s</th
              ><th scope="col">Peak · µM/s</th></tr
            ></thead
          >
          <tbody>
            {#each realized as core, i (core.name)}
              <tr
                data-help={core.name +
                  ' contains ' +
                  core.species.join(', ') +
                  ' and reactions ' +
                  core.reactions.join(', ') +
                  '.'}
              >
                <th scope="row"
                  ><i class="trace-swatch" style:background={colorSwatches[i % colorSwatches.length]}
                  ></i>{core.name}</th
                >
                <td>{core.species.join(', ')}</td>
                <td>{core.reactions.join(', ')}</td>
                <td>{+core.first.toPrecision(5)}</td>
                <td>{+core.peak.toPrecision(5)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {:else}
      <p>No core in the bounded search was active in these recorded samples.</p>
    {/if}
  {:else}
    <p>Run a simulation to see which cores become active.</p>
  {/if}
</div>

<style>
  .racs-view {
    display: flex;
    flex-direction: column;
    gap: 8px;
    height: 100%;
    min-width: 0;
    padding: 8px;
  }

  .racs-toolbar {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .racs-toolbar select {
    width: auto;
    max-width: min(100%, 14rem);
  }

  .activity-plot {
    flex: 1 0 170px;
    min-width: 0;
    min-height: 0;
  }

  .core-details {
    overflow: auto;
  }

  .core-details.with-plot {
    flex: none;
    max-height: clamp(4rem, 24%, 9rem);
  }

  .core-details th[scope='col'] {
    position: sticky;
    top: 0;
    white-space: nowrap;
  }
</style>
