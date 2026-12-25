<script lang="ts">
  import { rememberDisclosure } from './workbench-ui.svelte'
  import type { RunSpec } from '@core/contracts/types'
  import { evidenceLabel, reading } from './result-format'
  import TracePlot from './TracePlot.svelte'
  import ValueTable from './ValueTable.svelte'
  import type { PacSupport } from './z3'
  import type { CoreEvidence } from './study-result'
  let {
    evidence,
    species,
    canRestart,
    restart,
    nativeSolvers,
    disabled,
    submitSolver,
    solverCheck,
    exportSolver,
    showGridInput,
    gridDenominator = $bindable(1),
  }: {
    evidence: CoreEvidence
    species: RunSpec['model']['species']
    canRestart: boolean
    restart: (point: number[]) => void
    nativeSolvers: string[]
    disabled: boolean
    submitSolver: (kind: 'pac' | 'cac', core: PacSupport) => void
    solverCheck?: {
      core: PacSupport
      kind: 'pac' | 'cac'
      evidence: { status?: string; witness?: Record<string, number | string> }
    }
    exportSolver: (kind: string, cores: PacSupport[]) => void
    showGridInput: boolean
    gridDenominator: number
  } = $props()
  let selected = $state(0)
  const core = $derived(evidence.cores[selected])
</script>

{#if evidence.truncated}<p role="status">The core search reached its limit. Results are partial.</p>{/if}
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
          ><th scope="col">Reaction</th><th scope="col" class="numeric">PAC flux</th>
          {#if core.kinetic}<th scope="col" class="numeric">Kinetic flow</th>{/if}
        </tr>
      </thead>
      <tbody>
        {#each core.reactions as id, i}
          <tr
            ><th scope="row">{id}</th><td class="numeric">{core.exactFlows?.[i] ?? reading(core.flows[i])}</td>
            {#if core.kinetic}<td class="numeric">{reading(core.kinetic.flows[i])}</td>{/if}
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  <dl class="data-metrics">
    <div>
      <dt>Flow margin</dt>
      <dd>{core.exactMargin ?? reading(core.margin)}</dd>
    </div>
    {#if core.kinetic}<div>
        <dt>Kinetic margin</dt>
        <dd>{reading(core.kinetic.margin)}</dd>
      </div>{/if}
  </dl>
  {#if core.kinetic}
    <details class="data-disclosure" {@attach rememberDisclosure('core-witness')}>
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
  {#if solverCheck?.core === core}
    <p role="status">
      {solverCheck.kind.toUpperCase()} check · {evidenceLabel(solverCheck.evidence.status)}
    </p>
    {#if solverCheck.evidence.witness && !Array.isArray(solverCheck.evidence.witness)}
      <ValueTable
        label="Verified fluxes"
        rowLabel="Reaction"
        valueLabel="Flux"
        rows={Object.entries(solverCheck.evidence.witness)}
      />
    {/if}
  {/if}
  <details class="data-disclosure" {@attach rememberDisclosure('core-solver-exports')}>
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
        {#if evidence.cores.length > 1}
          <button onclick={() => exportSolver('multi-pac', evidence.cores)}
            >Export joint Z3 request</button
          >
        {/if}
      </div>
    </div>
  </details>
{:else}
  <p class="data-muted">{evidence.complete ? 'No PAC exists in this model.' : 'The study found no verified cores.'}</p>
{/if}
