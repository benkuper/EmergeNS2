<script lang="ts">
  import type { RunSpec } from '@core/contracts/types'
  import { evidenceLabel, reading } from './result-format'
  import TracePlot from './TracePlot.svelte'
  import type { PacSupport } from './z3'

  type Core = PacSupport & {
    flows: number[]
    margin: number
    cacStatus: string
    kinetic?: { point: number[]; flows: number[]; margin: number } | null
    activity?: [number, number][]
  }
  let {
    evidence,
    species,
    canRestart,
    restart,
    nativeSolvers,
    disabled,
    submitSolver,
    exportSolver,
    showGridInput,
    gridDenominator = $bindable(1),
  }: {
    evidence: { cores: Core[]; tested: number }
    species: RunSpec['model']['species']
    canRestart: boolean
    restart: (point: number[]) => void
    nativeSolvers: string[]
    disabled: boolean
    submitSolver: (kind: 'pac' | 'cac', core: PacSupport) => void
    exportSolver: (kind: string, cores: PacSupport[]) => void
    showGridInput: boolean
    gridDenominator: number
  } = $props()
  let selected = $state(0)
  const core = $derived(evidence.cores[selected])
</script>

<dl class="data-metrics">
  <div>
    <dt>Cores found</dt>
    <dd>{evidence.cores.length}</dd>
  </div>
  <div>
    <dt>Flow vectors tested</dt>
    <dd>{evidence.tested.toLocaleString()}</dd>
  </div>
</dl>
{#if core}
  <div class="data-toolbar">
    <label class="data-field">
      <span>Core</span>
      <select bind:value={selected}>
        {#each evidence.cores as item, i}
          <option value={i}>{item.species.join(' + ')} · {item.reactions.join(', ')}</option>
        {/each}
      </select>
    </label>
    <div class="data-actions">
      <span class="data-status">Kinetic check · {evidenceLabel(core.cacStatus)}</span>
      {#if core.kinetic}
        <button disabled={!canRestart} onclick={() => core.kinetic && restart(core.kinetic.point)}
          >Use witness</button
        >
      {/if}
    </div>
  </div>
  <div class="data-table">
    <table aria-label="Core reaction flows">
      <thead>
        <tr
          ><th scope="col">Reaction</th><th scope="col" class="numeric">Integer flow</th>
          {#if core.kinetic}<th scope="col" class="numeric">Kinetic flow</th>{/if}
        </tr>
      </thead>
      <tbody>
        {#each core.reactions as id, i}
          <tr
            ><th scope="row">{id}</th><td class="numeric">{reading(core.flows[i])}</td>
            {#if core.kinetic}<td class="numeric">{reading(core.kinetic.flows[i])}</td>{/if}
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  <dl class="data-metrics">
    <div>
      <dt>Flow margin</dt>
      <dd>{reading(core.margin)}</dd>
    </div>
    {#if core.kinetic}<div>
        <dt>Kinetic margin</dt>
        <dd>{reading(core.kinetic.margin)}</dd>
      </div>{/if}
  </dl>
  {#if core.kinetic}
    <details class="data-disclosure">
      <summary>Witness concentrations</summary>
      <div class="data-disclosure-body">
        <div class="data-table" data-scroll>
          <table aria-label="Kinetic witness concentrations">
            <thead
              ><tr
                ><th scope="col">Species</th><th scope="col" class="numeric">Concentration (µM)</th></tr
              ></thead
            >
            <tbody>
              {#each species as item, i}
                <tr
                  ><th scope="row">{item.id}</th><td class="numeric">{reading(core.kinetic.point[i])}</td
                  ></tr
                >
              {/each}
            </tbody>
          </table>
        </div>
      </div>
    </details>
  {/if}
  {#if core.activity && core.activity.length > 1}
    <figure aria-label="Core activity">
      <TracePlot
        data={[core.activity.map(([t]) => t), core.activity.map(([, value]) => value)]}
        series={[{ label: 'Minimum internal production', stroke: '#89b8da' }]}
        label="Production (µM/s)"
        height={190}
      />
    </figure>
  {/if}
  {#if nativeSolvers.some((name) => name === 'pac' || name === 'cac')}
    <div class="data-actions">
      {#if nativeSolvers.includes('pac')}<button {disabled} onclick={() => submitSolver('pac', core)}
          >Check PAC on the lab</button
        >{/if}
      {#if nativeSolvers.includes('cac')}<button {disabled} onclick={() => submitSolver('cac', core)}
          >Check CAC with Z3</button
        >{/if}
    </div>
  {/if}
  <details class="data-disclosure">
    <summary>Solver exports</summary>
    <div class="data-disclosure-body">
      {#if showGridInput}
        <label class="data-field"
          >CAC grid denominator<input
            type="number"
            min="1"
            max="100"
            step="1"
            bind:value={gridDenominator}
          /></label
        >
      {/if}
      <div class="data-actions">
        <button onclick={() => exportSolver('pac', [core])}>Export PAC request</button>
        <button onclick={() => exportSolver('cac', [core])}>Export CAC request</button>
        {#if evidence.cores.length > 1 && evidence.cores.length <= 16}
          <button onclick={() => exportSolver('multi-pac', evidence.cores)}
            >Export joint Z3 request</button
          >
        {/if}
      </div>
    </div>
  </details>
{:else}
  <p class="data-muted">No core was found within the search bounds.</p>
{/if}
