<script lang="ts">
  import { ArrowUpRight, CircleCheck, CircleMinus, CircleQuestionMark } from '@lucide/svelte'
  import type { RunSpec } from '@core/contracts/types'
  import { reading, residual } from './result-format'
  import Eigenmodes from './Eigenmodes.svelte'
  import PanelViews from './PanelViews.svelte'
  import SteadyBars from './SteadyBars.svelte'
  import {
    speciesResponseLabel,
    unstableMarker,
    type Stability,
    type SteadyRoot,
  } from './steady-results'
  import { editorPreference } from './workbench-ui.svelte'

  let {
    evidence,
    species,
    canRestart,
    restart,
  }: {
    evidence: { roots: SteadyRoot[] }
    species: RunSpec['model']['species']
    canRestart: boolean
    restart: (point: number[]) => void
  } = $props()

  let selected = $state<number | null>(null)
  let hidden = $state<string[]>([])
  let hiddenStabilities = $state<Stability[]>([])
  const activeTab = editorPreference<string>('steady-state-view', 'bars')
  const filters = ['stable', 'marginal', 'unstable'] as const
  const stabilityIndicators = {
    stable: { icon: CircleCheck, label: 'Stable' },
    unstable: { emoji: unstableMarker, label: 'Unstable' },
    marginal: { icon: CircleMinus, label: 'Marginal' },
    unknown: { icon: CircleQuestionMark, label: 'Stability unavailable' },
  }
  const colors = {
    stable: ['#a6e3a1', '#69c786', '#c4e7a2', '#4eb99a', '#b7ecc9', '#77bf6e'],
    marginal: ['#89b4fa', '#74c7ec', '#b4c9ff', '#5b9cde', '#a2ddee', '#a7adeb'],
    unstable: ['#eb9d9f', '#f0747c', '#ffb3af', '#d97588', '#f98f92', '#efaba2'],
    unknown: ['#b2bcc8', '#8695a6', '#d7dfe7'],
  }
  const roots = $derived.by(() => {
    const counts = { stable: 0, marginal: 0, unstable: 0, unknown: 0 }
    return evidence.roots.map((root, index) => {
      const status = root.stability ?? 'unknown'
      const palette = colors[status]
      return {
        ...root,
        index,
        label: 'Root ' + (index + 1),
        color: palette[counts[status]++ % palette.length],
        status,
        indicator: stabilityIndicators[status],
      }
    })
  })
  const visibleRoots = $derived(
    roots.filter((root) => !root.stability || !hiddenStabilities.includes(root.stability)),
  )
  const root = $derived(
    visibleRoots.length === 1 ? visibleRoots[0] : visibleRoots.find((item) => item.index === selected),
  )
  const shown = $derived(root ? [root] : visibleRoots)
  const visibleSpecies = $derived(
    species.map((item, index) => ({ ...item, index })).filter(({ id }) => !hidden.includes(id)),
  )

  function toggleSpecies(id: string) {
    hidden = hidden.includes(id) ? hidden.filter((item) => item !== id) : [...hidden, id]
  }

  function toggleStability(status: Stability) {
    if (hiddenStabilities.includes(status)) {
      hiddenStabilities = hiddenStabilities.filter((value) => value !== status)
    } else {
      hiddenStabilities = [...hiddenStabilities, status]
      if (selected !== null && roots[selected]?.stability === status) selected = null
    }
  }
</script>

{#snippet stabilityIcon(indicator: (typeof stabilityIndicators)[keyof typeof stabilityIndicators])}
  {#if 'emoji' in indicator}
    <span class="stability-emoji" aria-hidden="true">{indicator.emoji}</span>
  {:else}
    <indicator.icon class="stability-icon" aria-hidden="true" />
  {/if}
{/snippet}

{#if roots.length}
  <div class="root-controls">
    <div class="legend roots" role="group" aria-label="Steady states">
      {#if visibleRoots.length > 1}
        <button type="button" aria-pressed={!root} onclick={() => (selected = null)}>All</button>
      {/if}
      {#each visibleRoots as item (item.index)}
        <button
          type="button"
          aria-pressed={root?.index === item.index}
          title={item.indicator.label}
          data-stability={item.status}
          onclick={() => (selected = item.index)}
        >
          <i class="trace-swatch" style:background={item.color} aria-hidden="true"></i>
          {item.label}
          {@render stabilityIcon(item.indicator)}
        </button>
      {/each}
    </div>
    <div class="legend stability-filters" role="group" aria-label="Filter steady states by stability">
      {#each filters as status}
        <button
          type="button"
          aria-label={stabilityIndicators[status].label}
          aria-pressed={!hiddenStabilities.includes(status)}
          title={(hiddenStabilities.includes(status) ? 'Show ' : 'Hide ') + status + ' roots'}
          data-stability={status}
          disabled={!roots.some((item) => item.stability === status)}
          onclick={() => toggleStability(status)}
        >
          {@render stabilityIcon(stabilityIndicators[status])}
        </button>
      {/each}
    </div>
  </div>

  {#if root}
    <div class="data-toolbar">
      <div class="data-actions">
        {#if root.stability}
          <span
            class="data-status"
            data-stability={root.status}
            data-tone={root.stability === 'stable' ? 'positive' : undefined}
          >
            {root.indicator.label}
          </span>
        {/if}
        <span class="data-muted">Residual {residual(root.residual)}</span>
      </div>
      <button
        type="button"
        disabled={!canRestart}
        onclick={() => restart(root.point)}
        title={canRestart ? undefined : 'Analyze the current model before applying these levels.'}
        ><ArrowUpRight />Use as starting levels</button
      >
    </div>
  {/if}

  {#if shown.some((item) => item.speciesResponses)}
    <p class="data-muted response-note">
      Responses use the linearized dynamics after a small change to one species.
    </p>
  {/if}
  {#if shown.some((item) => !item.speciesResponses)}
    <p class="data-muted response-note">One-species responses are unavailable for some roots.</p>
  {/if}

  {#if visibleRoots.length}
    <PanelViews
      inline
      label="Steady-state details"
      bind:selected={activeTab.value}
      views={[
        { id: 'bars', label: 'Bar graph', content: bars },
        { id: 'concentrations', label: 'Concentrations', content: concentrations },
        { id: 'spectrum', label: 'Spectrum', content: spectrum },
      ]}
    />
  {:else}
    <p class="data-muted">No roots match the stability filters.</p>
  {/if}
{:else}
  <p class="data-muted">
    The search finished without finding a steady state within its numerical budget.
  </p>
{/if}

{#snippet speciesLegend()}
  <div class="legend species" role="group" aria-label="Visible species">
    {#each species as item (item.id)}
      <button
        type="button"
        aria-pressed={!hidden.includes(item.id)}
        title={item.id}
        onclick={() => toggleSpecies(item.id)}>{item.name}</button
      >
    {/each}
  </div>
{/snippet}

{#snippet bars()}
  {@render speciesLegend()}
  <SteadyBars species={visibleSpecies} roots={visibleRoots} {shown} />
{/snippet}

{#snippet concentrations()}
  {@render speciesLegend()}
  {#if visibleSpecies.length}
    <div class="data-table" data-scroll>
      <table aria-label="Steady-state concentrations">
        <thead>
          <tr>
            <th scope="col">Species ({visibleSpecies.length})</th>
            {#each shown as item (item.index)}
              <th scope="col" class="numeric">{root ? 'Concentration (µM)' : item.label + ' (µM)'}</th>
            {/each}
          </tr>
        </thead>
        <tbody>
          {#each visibleSpecies as item (item.id)}
            <tr>
              <th scope="row">
                {item.name}
                {#if item.name !== item.id}<small class="data-muted"> · {item.id}</small>{/if}
              </th>
              {#each shown as state (state.index)}
                <td class="numeric" title={String(state.point[item.index])}>
                  <span>{reading(state.point[item.index])}</span>
                  {#if state.speciesResponses}
                    <small class="response-label" data-response={state.speciesResponses[item.index]}>
                      {speciesResponseLabel[state.speciesResponses[item.index]]}
                    </small>
                  {/if}
                </td>
              {/each}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {:else}
    <p class="data-muted">All species are hidden.</p>
  {/if}
{/snippet}

{#snippet spectrum()}
  {#if root?.spectrum}
    {#key root.index}
      <Eigenmodes
        ids={species.map((item) => item.id)}
        spectrum={root.spectrum}
        modes={root.eigenmodes}
        responses={root.speciesResponses}
      />
    {/key}
  {:else}
    <p class="data-muted">
      {root
        ? 'A stability spectrum is unavailable for this root.'
        : 'Select a root to inspect its spectrum.'}
    </p>
  {/if}
{/snippet}

<style>
  .root-controls {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: start;
  }
  .legend {
    display: flex;
    gap: 5px;
    min-width: 0;
    overflow-x: auto;
    scrollbar-width: thin;
    padding: 3px;
  }
  .species {
    margin-bottom: 8px;
  }
  .legend button {
    flex: none;
    min-height: 26px;
    padding: 3px 8px;
    white-space: nowrap;
    font-size: 12px;
  }
  .roots button[aria-pressed='true'],
  .stability-filters button[aria-pressed='true']:not(:disabled) {
    background: var(--accent-bg);
    border-color: var(--accent);
  }
  .stability-filters button {
    min-width: 28px;
    padding-inline: 5px;
  }
  .stability-filters button[aria-pressed='false'] {
    opacity: 0.55;
  }
  [data-stability='stable'] :global(.stability-icon) {
    color: #a4d5b9;
  }
  [data-stability='marginal'] :global(.stability-icon) {
    color: #89b4fa;
  }
  .data-status[data-stability='marginal'] {
    color: #89b4fa;
  }
  .data-status[data-stability='unstable'] {
    color: var(--danger);
  }
  [data-stability='unknown'] :global(.stability-icon) {
    color: var(--muted);
  }
  .stability-emoji {
    font-size: 15px;
    line-height: 1;
  }
  .species button[aria-pressed='false'] {
    color: var(--muted);
    text-decoration: line-through;
  }
  .trace-swatch {
    margin: 0;
  }
  .response-note {
    margin: 0;
  }
  .response-label {
    margin-inline-start: 4px;
    color: var(--muted);
    white-space: nowrap;
  }
  .response-label[data-response='leaves'] {
    color: var(--danger);
  }
</style>
