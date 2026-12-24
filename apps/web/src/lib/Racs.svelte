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
  let search = $state.raw<{ run: ResultManifest; cores: Core[]; tested: number }>()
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

<article>
  <h1>Realized autocatalytic cores</h1>
  {#if run}
    <label class="field" data-help="Choose the recorded run used to calculate core activity.">
      Recorded run
      <select value={index} onchange={(event) => select(Number(event.currentTarget.value))}>
        {#each runs as entry, i (entry)}
          <option value={i}>Run {i + 1} · Revision {entry.spec.model.revision} · {entry.provider}</option
          >
        {/each}
      </select>
    </label>
    {#if unsupported}
      <p>{unsupported}</p>
    {:else if error}
      <p role="alert">{error}</p>
    {:else if !search || search.run !== run}
      <p role="status">Checking core activity in recorded samples…</p>
    {:else}
      <p>
        Positive activity means every internal species has positive net production in the core at that
        sample.
      </p>
      {#if realized.length}
        <section>
          <h2>Activity over time</h2>
          {#if run.t.length > 1}
            <TracePlot
              data={[run.t, ...realized.map((core) => core.activity.map(([, value]) => value))]}
              series={realized.map((core, i) => ({
                label: core.name,
                stroke: colorSwatches[i % colorSwatches.length],
                width: 2,
                points: { show: false },
              }))}
              label="Minimum net production (µM/s)"
            />
          {/if}
          <div class="scroll">
            <table>
              <thead
                ><tr
                  ><th>Core</th><th>Species</th><th>Reactions</th><th>First active · s</th><th
                    >Peak · µM/s</th
                  ></tr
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
        </section>
      {:else}
        <p>No core in the bounded search was active in these recorded samples.</p>
      {/if}
      <small
        >{search.cores.length} candidate cores · {search.tested.toLocaleString()} flow vectors checked</small
      >
    {/if}
  {:else}
    <p>Run a simulation to see which cores become active.</p>
  {/if}
</article>
