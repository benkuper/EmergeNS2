<script lang="ts">
  import { ArrowUpRight, CircleCheck, CircleMinus, CircleQuestionMark } from '@lucide/svelte'
  import type { RunSpec } from '@core/contracts/types'
  import { reading, residual } from './result-format'
  import Eigenmodes from './Eigenmodes.svelte'
  import PanelViews from './PanelViews.svelte'
  import SteadyBars from './SteadyBars.svelte'
  import { colorSwatches } from './species-colors'
  import type { SteadyRoot } from './steady-results'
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
  const activeTab = editorPreference<string>('steady-state-view', 'bars')
  const stabilityIndicators = {
    stable: { icon: CircleCheck, label: 'Stable' },
    unstable: { emoji: '🤪', label: 'Unstable' },
    marginal: { icon: CircleMinus, label: 'Marginal' },
    unknown: { icon: CircleQuestionMark, label: 'Stability unavailable' },
  }
  const roots = $derived(
    evidence.roots.map((root, index) => {
      const status = root.stability ?? 'unknown'
      return {
        ...root,
        index,
        label: 'Root ' + (index + 1),
        color: colorSwatches[index % colorSwatches.length],
        status,
        indicator: stabilityIndicators[status],
      }
    }),
  )
  const selection = $derived(roots.length === 1 ? 0 : selected)
  const root = $derived(selection === null ? undefined : roots[selection])
  const shown = $derived(root ? [root] : roots)
  const visibleSpecies = $derived(
    species.map((item, index) => ({ ...item, index })).filter(({ id }) => !hidden.includes(id)),
  )

  function toggleSpecies(id: string) {
    hidden = hidden.includes(id) ? hidden.filter((item) => item !== id) : [...hidden, id]
  }
</script>

{#if roots.length}
  <div class="legend roots" role="group" aria-label="Steady states">
    {#if roots.length > 1}
      <button type="button" aria-pressed={selection === null} onclick={() => (selected = null)}>
        All
      </button>
    {/if}
    {#each roots as item (item.index)}
      <button
        type="button"
        aria-pressed={selection === item.index}
        title={item.indicator.label}
        data-stability={item.status}
        onclick={() => (selected = item.index)}
      >
        <i class="trace-swatch" style:background={item.color} aria-hidden="true"></i>
        {item.label}
        {#if 'emoji' in item.indicator}
          <span class="stability-emoji" aria-hidden="true">{item.indicator.emoji}</span>
        {:else}
          <item.indicator.icon class="stability-icon" aria-hidden="true" />
        {/if}
      </button>
    {/each}
  </div>

  {#if root}
    <div class="data-toolbar">
      <div class="data-actions">
        {#if root.stability}
          <span class="data-status" data-tone={root.stability === 'stable' ? 'positive' : 'caution'}>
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
  <SteadyBars species={visibleSpecies} {roots} {shown} />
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
                  {reading(state.point[item.index])}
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
  .roots button[aria-pressed='true'] {
    background: var(--accent-bg);
    border-color: var(--accent);
  }
  [data-stability='stable'] :global(.stability-icon) {
    color: #a4d5b9;
  }
  [data-stability='marginal'] :global(.stability-icon) {
    color: #f5c69c;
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
</style>
