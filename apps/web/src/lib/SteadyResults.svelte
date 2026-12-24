<script lang="ts">
  import { ArrowUpRight } from '@lucide/svelte'
  import type { RunSpec } from '@core/contracts/types'
  import { reading, residual } from './result-format'
  import Eigenmodes from './Eigenmodes.svelte'
  import PanelViews from './PanelViews.svelte'

  type Root = {
    point: number[]
    stability: string
    residual: number
    spectrum: [number, number][]
    eigenmodes?: ({
      real: number[]
      imaginary: number[]
      residual: number
    } | null)[]
  }
  let {
    evidence,
    species,
    canRestart,
    restart,
  }: {
    evidence: { roots: Root[]; rank: number; starts: number }
    species: RunSpec['model']['species']
    canRestart: boolean
    restart: (point: number[]) => void
  } = $props()

  let selected = $state(0)
  let activeTab = $state('concentrations')
  const root = $derived(evidence.roots[selected])
</script>

<dl class="data-metrics">
  <div>
    <dt>Roots found</dt>
    <dd>{evidence.roots.length}</dd>
  </div>
  <div>
    <dt>Dynamic rank</dt>
    <dd>{evidence.rank}</dd>
  </div>
  <div>
    <dt>Starting points</dt>
    <dd>{evidence.starts}</dd>
  </div>
</dl>

{#if root}
  <div class="data-toolbar">
    {#if evidence.roots.length > 1}
      <label class="data-field">
        <span>Steady state</span>
        <select bind:value={selected}>
          {#each evidence.roots as item, i}
            <option value={i}>Root {i + 1} · {item.stability}</option>
          {/each}
        </select>
      </label>
    {/if}
    <div class="data-actions">
      <span class="data-status" data-tone={root.stability === 'stable' ? 'positive' : 'caution'}>
        {root.stability[0].toUpperCase() + root.stability.slice(1)}
      </span>
      <span class="data-muted">Residual {residual(root.residual)}</span>
    </div>
    <button
      disabled={!canRestart}
      onclick={() => restart(root.point)}
      title={canRestart ? undefined : 'Analyze the current model before applying these levels.'}
      ><ArrowUpRight />Use as starting levels</button
    >
  </div>

  <PanelViews
    inline
    label="Steady-state details"
    bind:selected={activeTab}
    views={[
      { id: 'concentrations', label: 'Concentrations', content: concentrations },
      { id: 'spectrum', label: 'Spectrum', content: spectrum },
    ]}
  />
{:else}
  <p class="data-muted">
    The search finished without finding a steady state within its numerical budget.
  </p>
{/if}

{#snippet concentrations()}
  {#if root}
    <div class="data-table" data-scroll>
      <table aria-label="Steady-state concentrations">
        <thead
          ><tr
            ><th scope="col">Species ({species.length})</th><th scope="col" class="numeric"
              >Concentration (µM)</th
            ></tr
          ></thead
        >
        <tbody>
          {#each species as item, i (item.id)}
            <tr>
              <th scope="row">
                {item.name}
                {#if item.name !== item.id}<small class="data-muted"> · {item.id}</small>{/if}
              </th>
              <td class="numeric" title={String(root.point[i])}>{reading(root.point[i])}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
{/snippet}

{#snippet spectrum()}
  {#if root}
    {#key selected}
      <Eigenmodes
        ids={species.map((item) => item.id)}
        spectrum={root.spectrum}
        modes={root.eigenmodes}
      />
    {/key}
  {/if}
{/snippet}
