<script lang="ts">
  import {
    ChartNoAxesCombined,
    ChevronRight,
    Droplet,
    Link2,
    Palette,
    Rows3,
    Table2,
    Unlink2,
  } from '@lucide/svelte'
  import { untrack } from 'svelte'
  import type { ResultManifest } from '@core/contracts/types'
  import type uPlot from 'uplot'
  import { colorSwatches } from './species-colors'
  import { searchCores, type CoreSearch } from './core-search'
  import RacGradient from './RacGradient.svelte'
  import TracePlot from './TracePlot.svelte'
  import { traceTime } from './trace-viewport'
  import { reading } from './result-format'
  import { editorPreference } from './workbench-ui.svelte'

  let {
    run,
    live = false,
    colors,
    search,
    onSearch,
  }: {
    run: ResultManifest
    live?: boolean
    colors: Record<string, string>
    search: CoreSearch | undefined
    onSearch: (report: CoreSearch) => void
  } = $props()

  // Keep fractional path coordinates so Canvas can antialias shallow slopes.
  const curveStyle = { pxAlign: false, cap: 'round', points: { show: false } } satisfies uPlot.Series
  const racsId = $props.id()
  const detailsId = racsId + '-details'
  const showRacs = editorPreference<boolean>('result-racs', true)
  const showDetails = editorPreference<boolean>('result-core-details', false)
  const racView = editorPreference<'curves' | 'gradient'>('result-rac-view', 'curves')
  const racScale = editorPreference<'shared' | 'per-core'>('result-rac-scale', 'shared')
  const racPalette = editorPreference<'multicolor' | 'unicolor'>('result-rac-palette', 'multicolor')
  const gradient = $derived(racView.value === 'gradient')
  const perCore = $derived(racScale.value === 'per-core')
  const unicolor = $derived(racPalette.value === 'unicolor')
  const hiddenSpecies = editorPreference<string[]>('result-hidden-species', [])
  const hiddenCores = editorPreference<string[]>('result-hidden-cores', [])
  const firstTime = $derived(run.t[0])
  const lastTime = $derived(run.t.at(-1)!)
  const time = $derived(traceTime(racsId, [firstTime, lastTime]))
  let lastActivity = $state.raw<{ report: CoreSearch; times: number[] }>()
  const activity = $derived(search ? { report: search, times: run.t } : lastActivity)
  const activityReport = $derived(activity?.report)
  const activityTimes = $derived(activity?.times ?? run.t)
  $effect(() => {
    if (search) lastActivity = { report: search, times: run.t }
  })
  let error = $state('')
  let stopped = $state(false)
  let attempt = $state(0)
  let stopSearch: (() => void) | undefined
  let realized = $derived(
    activityReport?.cores.flatMap((core, i) => {
      if (!core.activity) return []
      const first = core.activity.find(([_, value]) => value !== null && value > 0)?.[0]
      if (first === undefined) return []
      const peak = core.activity.reduce((max, [, value]) => Math.max(max, value ?? 0), 0)
      return [{ ...core, activity: core.activity, name: 'Core ' + (i + 1), first, peak }]
    }) ?? [],
  )
  let concentrationData = $derived<uPlot.AlignedData>([run.t, ...run.values])
  const speciesSignature = $derived(
    JSON.stringify(run.spec.model.species.map(({ id, name }) => [id, name])),
  )
  const species = $derived.by(() => {
    speciesSignature
    return untrack(() => run.spec.model.species)
  })
  let concentrationSeries = $derived(
    species.map((species, i) => ({
      ...curveStyle,
      label: species.name,
      stroke: colors[species.id] ?? colorSwatches[i % colorSwatches.length],
      width: 1.9,
    })),
  )
  const activityValues = $derived(realized.map((core) => core.activity.map(([, value]) => value)))
  const activityData = $derived<uPlot.AlignedData>([activityTimes, ...activityValues])
  let activitySeries = $derived(
    realized.map((core, i) => ({
      ...curveStyle,
      label: core.name,
      stroke: colorSwatches[i % colorSwatches.length],
      width: 1.7,
    })),
  )
  const speciesKeys = $derived(species.map(({ id }) => id))
  const coreKeys = $derived(
    realized.map((core) => JSON.stringify([[...core.species].sort(), [...core.reactions].sort()])),
  )
  const gradientCores = $derived(
    realized.map((core, i) => ({
      key: coreKeys[i],
      name: core.name,
      color: activitySeries[i].stroke,
      values: activityValues[i],
    })),
  )
  const hasRacPlot = $derived(realized.length > 0 && activityTimes.length > 1)

  $effect(() => time.motion.stop)

  $effect(() => {
    if (search) return
    attempt
    const snapshot = run
    const controller = new AbortController()
    stopped = false
    error = ''
    stopSearch = () => {
      controller.abort()
      stopped = true
    }
    const timer = setTimeout(() => {
      searchCores(snapshot.spec, controller.signal, { run: snapshot })
        .then((report) => {
          if (!controller.signal.aborted) onSearch(report)
        })
        .catch((reason: Error) => {
          if (!controller.signal.aborted) error = reason.message
        })
    }, live ? 250 : 0)
    return () => {
      clearTimeout(timer)
      stopSearch = undefined
      controller.abort()
    }
  })
</script>

<div class="result-graph">
  {#if run.t.length > 1}
    <figure class="concentrations" aria-label="Concentration graph">
      <TracePlot
        data={concentrationData}
        series={concentrationSeries}
        label="Concentration (µM)"
        compactLabel="Conc. (µM)"
        viewport={{ time, seriesKeys: speciesKeys, hidden: hiddenSpecies, minY: 0 }}
        fill
      />
    </figure>
  {:else}
    <p>One observation at the initial state.</p>
  {/if}
  <div class="rac-toolbar">
    <button
      type="button"
      class="rac-disclosure"
      aria-controls={racsId}
      aria-expanded={showRacs.value}
      onclick={() => (showRacs.value = !showRacs.value)}><ChevronRight />RAC activity</button
    >
    {#if hasRacPlot && showRacs.value}
      {#if gradient}<span class="plot-subtitle">Minimum net production (µM/s)</span>{/if}
      <div class="rac-view-options" role="group" aria-label="RAC visualization">
        <button
          class="icon-button"
          type="button"
          title="Curves"
          aria-label="Curves"
          aria-pressed={!gradient}
          onclick={() => (racView.value = 'curves')}><ChartNoAxesCombined /></button
        >
        <button
          class="icon-button"
          type="button"
          title="Gradient"
          aria-label="Gradient"
          aria-pressed={gradient}
          onclick={() => (racView.value = 'gradient')}><Rows3 /></button
        >
      </div>
      {#if gradient}
        <div class="rac-gradient-options" role="group" aria-label="RAC gradient options">
          <button
            class="icon-button"
            type="button"
            role="switch"
            aria-label="Per core scale"
            aria-checked={perCore}
            title={perCore ? 'Per core scale' : 'Shared scale'}
            data-help={perCore
              ? 'Per core scale. Click to show the shared range of all visible cores.'
              : 'Shared scale. Click to show the range of the inspected core.'}
            onclick={() => (racScale.value = perCore ? 'shared' : 'per-core')}
          >
            {#if perCore}<Unlink2 aria-hidden="true" />{:else}<Link2 aria-hidden="true" />{/if}
          </button>
          <button
            class="icon-button"
            type="button"
            role="switch"
            aria-label="Unicolor palette"
            aria-checked={unicolor}
            title={unicolor ? 'Unicolor palette' : 'Multicolor palette'}
            data-help={unicolor
              ? 'Unicolor palette. Click to use a hue for each decade.'
              : 'Multicolor palette. Click to use each core’s peak decade hue.'}
            onclick={() => (racPalette.value = unicolor ? 'multicolor' : 'unicolor')}
          >
            {#if unicolor}<Droplet aria-hidden="true" />{:else}<Palette aria-hidden="true" />{/if}
          </button>
        </div>
      {/if}
      <button
        class="icon-button details-toggle"
        type="button"
        title="Core details"
        aria-label="Core details"
        aria-expanded={showDetails.value}
        aria-controls={detailsId}
        onclick={() => (showDetails.value = !showDetails.value)}><Table2 /></button
      >
    {/if}
  </div>
  <div
    id={racsId}
    class={['racs', { plotted: hasRacPlot, expanded: showRacs.value }]}
    inert={!showRacs.value}
  >
    <div class="rac-body">
      {#if error}
        <p role="alert">{error}</p>
      {:else if stopped}
        <p role="status">Core activity check stopped.</p>
        <button onclick={() => (attempt += 1)}>Check core activity</button>
      {:else if !activityReport}
        <p role="status">Checking core activity in recorded samples…</p>
        <button onclick={() => stopSearch?.()}>Stop core activity check</button>
      {:else if realized.length}
        {#if hasRacPlot}
          <figure class="activity" aria-label="RAC activity graph">
            {#if gradient}
              <RacGradient
                times={activityTimes}
                cores={gradientCores}
                {time}
                hidden={hiddenCores}
                {perCore}
                {unicolor}
              />
            {:else}
              <TracePlot
                data={activityData}
                series={activitySeries}
                label="Minimum net production (µM/s)"
                compactLabel="Rate (µM/s)"
                viewport={{ time, seriesKeys: coreKeys, hidden: hiddenCores, minY: 0 }}
                fill
              />
            {/if}
          </figure>
        {/if}
        <div id={detailsId} class="core-details" hidden={hasRacPlot && !showDetails.value}>
          <table aria-label="Realized autocatalytic cores">
            <thead>
              <tr>
                <th scope="col">Core</th>
                <th scope="col">Species</th>
                <th scope="col">Reactions</th>
                <th scope="col">First active (s)</th>
                <th scope="col">Peak (µM/s)</th>
              </tr>
            </thead>
            <tbody>
              {#each realized as core, i (core.name)}
                <tr>
                  <th scope="row"
                    ><i class="trace-swatch" style:background={activitySeries[i].stroke}
                    ></i>{core.name}</th
                  >
                  <td>{core.species.join(', ')}</td>
                  <td>{core.reactions.join(', ')}</td>
                  <td>{reading(core.first)}</td>
                  <td>{reading(core.peak)}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {:else if activityReport.cores.length}
        <p>
          {activityReport.cores.length === 1 ? '1 PAC checked.' : activityReport.cores.length + ' PACs checked.'}
          No recorded sample had positive net production for every species in a core.
        </p>
      {:else}
        <p>No candidate cores were found within the search bounds.</p>
      {/if}
      {#if activityReport?.truncated}<p role="status">
          The core search reached its limit. Results are partial.
        </p>{/if}
    </div>
  </div>
</div>

<style>
  .result-graph,
  .rac-body {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .result-graph {
    height: 100%;
    --rac-duration: 185ms;
  }
  .concentrations,
  .activity {
    flex: 1;
    min-width: 0;
    margin: 0;
  }
  .concentrations {
    min-height: 200px;
  }
  .activity {
    min-height: 155px;
  }
  .racs {
    display: grid;
    grid-template-rows: 0fr;
    min-height: 0;
    flex: 0 0 auto;
    visibility: hidden;
    transition:
      grid-template-rows var(--rac-duration) var(--ease),
      flex-grow var(--rac-duration) var(--ease),
      min-height var(--rac-duration) var(--ease),
      visibility 0s var(--rac-duration);
  }
  .racs.expanded {
    grid-template-rows: 1fr;
    visibility: visible;
    transition-delay: 0s;
  }
  .racs.plotted {
    flex-basis: 0;
  }
  .racs.plotted.expanded {
    flex-grow: 0.75;
    min-height: 220px;
  }
  .rac-body {
    min-height: 0;
    overflow: hidden;
  }
  .rac-toolbar {
    display: flex;
    flex-wrap: wrap;
    gap: 3px 6px;
    align-items: center;
    min-height: 23px;
  }
  .plot-subtitle {
    color: var(--muted);
    font-size: 11px;
  }
  button.rac-disclosure {
    min-height: 22px;
    padding: 1px 3px 1px 0;
    gap: 3px;
    border-color: transparent;
    background: transparent;
    font-size: 12px;
  }
  .rac-disclosure :global(svg) {
    width: 13px;
    height: 13px;
    transition: rotate var(--rac-duration) var(--ease);
  }
  .rac-disclosure[aria-expanded='true'] :global(svg) {
    rotate: 90deg;
  }
  .rac-view-options,
  .rac-gradient-options {
    display: flex;
    align-items: center;
    gap: 1px;
  }
  .rac-view-options {
    margin-inline-start: auto;
  }
  .rac-toolbar button.icon-button {
    width: 24px;
    height: 22px;
    min-height: 22px;
  }
  .rac-view-options [aria-pressed='true'],
  .rac-gradient-options [aria-checked='true'],
  .details-toggle[aria-expanded='true'] {
    color: var(--accent);
    background: var(--accent-bg);
  }
  .core-details {
    flex: none;
    overflow: auto;
    max-height: min(8rem, 26%);
  }
  .core-details thead th {
    position: sticky;
    top: 0;
    white-space: nowrap;
  }
  .racs p {
    margin: 0;
  }
  @media (prefers-reduced-motion: reduce) {
    .result-graph {
      --rac-duration: 0s;
    }
  }
</style>
