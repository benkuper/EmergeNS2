<script lang="ts">
  import { pacTopology, type PacCalculation } from './pac-data'
  import { pacColors, pacGraph } from './pac-graph'
  import Disclosure from './Disclosure.svelte'
  import NetworkGraph from './NetworkGraph.svelte'

  let {
    calculation,
    currentRevision,
    pacProgress,
    pacFound,
    stop,
    pacError,
    colors,
    describe,
  }: {
    calculation?: PacCalculation
    currentRevision: number
    pacProgress?: number
    pacFound: number
    stop: () => void
    pacError: string
    colors: Record<string, string>
    describe: (help: string) => void
  } = $props()
  let report = $derived(calculation?.report)
  const tableRows = $derived(
    (report?.cores ?? []).map((core) => ({
      core,
      topology: calculation?.network && pacTopology(core, calculation.network),
    })),
  )

  let selected = $state.raw<{ calculation: PacCalculation; index: number }>()
  const index = $derived(selected && selected.calculation === calculation ? selected.index : 0)
  const core = $derived(report?.cores[index])
  const graph = $derived(
    core && calculation?.network ? pacGraph(core, calculation.network, colors) : undefined,
  )
</script>

{#snippet terms(
  side: Map<string, number>,
  names: Map<string, string>,
  internal: Set<string>,
  boundary: 'Food' | 'Waste',
)}
  {#each side as [id, count], i (id)}
    {#if i}<span class="operator">{' + '}</span>{/if}
    <span
      class={['species-label', { external: !internal.has(id) }]}
      title={internal.has(id) ? undefined : boundary}
      style:--pac-label-color={internal.has(id)
        ? (colors[id] ?? pacColors.core)
        : pacColors[boundary === 'Food' ? 'food' : 'waste']}
      >{count > 1 ? count + ' ' : ''}{names.get(id) ?? id}</span
    >
  {:else}
    <span class="operator">∅</span>
  {/each}
{/snippet}

<section class={['data-view', { 'with-graph': graph }]} aria-label="PAC results">
  {#if pacProgress !== undefined}
    <div class="data-toolbar">
      <p role="status">Searching model revision {pacProgress}… {pacFound} verified.</p>
      <button onclick={stop}>Stop PAC search</button>
    </div>
  {/if}
  {#if pacError}<p role="alert">{pacError}</p>{/if}
  {#if calculation && report}
    <p class="data-muted">
      Model revision {calculation.revision}
      {#if calculation.revision !== currentRevision}· Earlier model snapshot{/if}
    </p>
    <p role="status">
      {#if report.complete && !report.cores.length}
        No PAC exists in this model.
      {:else}
        {report.cores.length} {report.cores.length === 1 ? 'PAC' : 'PACs'} found.
      {/if}
      {#if report.truncated}{report.reason ?? 'The search ended early.'} Results are partial.{/if}
    </p>
    {#if report.cores.length}
      {#if graph}
        <figure>
          <figcaption class="data-toolbar">
            {#if report.cores.length > 1}
              <select
                aria-label="Choose a PAC"
                value={index}
                onchange={(event) => {
                  selected = { calculation, index: Number(event.currentTarget.value) }
                }}
              >
                {#each report.cores as _, i}
                  <option value={i}>PAC {i + 1}</option>
                {/each}
              </select>
            {:else}
              <strong>PAC {index + 1}</strong>
            {/if}
            <div class="legend" aria-label="Graph legend">
              {#if graph.hasFood}<span><i style:background={pacColors.food}></i>Food</span>{/if}
              {#if graph.hasWaste}<span><i style:background={pacColors.waste}></i>Waste</span>{/if}
              <span><b aria-hidden="true">→</b> Flux direction</span>
            </div>
          </figcaption>
          <div class="pac-network">
            {#key core}
              <NetworkGraph
                elements={graph.elements}
                label={'PAC ' + (index + 1) + ' reaction graph'}
                preset
                {describe}
              />
            {/key}
          </div>
        </figure>
      {:else}
        <p>Calculate PACs again to view the reaction graph for this saved result.</p>
      {/if}
      <div class="data-disclosure pac-table">
        <Disclosure label="PAC table">
          <div class="data-table">
            <table aria-label="Potential autocatalytic cores">
              <thead>
                <tr>
                  <th scope="col">PAC</th>
                  <th scope="col">Species</th>
                  <th scope="col">Reactions</th>
                </tr>
              </thead>
              <tbody>
                {#each tableRows as { core, topology }, i}
                  <tr>
                    <th scope="row">PAC {i + 1}</th>
                    <td>
                      {#each core.species as id, j (id)}{j ? ', ' : ''}<span
                          class="species-label"
                          style:--pac-label-color={colors[id] ?? pacColors.core}>{id}</span
                        >{/each}
                    </td>
                    <td>
                      <ol class="reaction-sequence" role="list">
                        {#if topology}
                          {#each topology.order as entry}
                            {#if 'reaction' in entry}
                              <li title={entry.reaction.id}>
                                {@render terms(
                                  entry.reaction.inputs,
                                  topology.names,
                                  topology.internal,
                                  'Food',
                                )}
                                <span class="reaction-arrow">{' → '}</span>
                                {@render terms(
                                  entry.reaction.outputs,
                                  topology.names,
                                  topology.internal,
                                  'Waste',
                                )}
                              </li>
                            {/if}
                          {/each}
                        {:else}
                          {#each core.reactions as id (id)}
                            <li>{id}</li>
                          {/each}
                        {/if}
                      </ol>
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        </Disclosure>
      </div>
    {/if}
    {#if report.supportLimit !== undefined && report.integerFlowBound !== undefined}
      <p class="data-muted">
        Saved search with up to {report.supportLimit} species and {report.supportLimit} reactions per
        core and integer flux magnitudes up to {report.integerFlowBound}.
      </p>
    {/if}
  {:else if pacProgress === undefined && !pacError}
    <p>Use PAC in the header to calculate potential autocatalytic cores for the current model.</p>
  {/if}
</section>

<style>
  p {
    margin: 0;
  }
  figure {
    display: grid;
    gap: 8px;
    margin: 0;
    min-width: 0;
  }
  figcaption select {
    width: auto;
    min-width: 90px;
    max-width: 100%;
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 12px;
    color: var(--muted);
  }
  .legend span {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .legend i {
    width: 8px;
    height: 8px;
    transform: rotate(45deg);
  }
  .pac-network {
    /* The canvas follows the grid track instead of pinning it at its previous height. */
    contain: size;
    overflow: hidden;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: radial-gradient(circle, var(--line) 1px, transparent 1px) var(--surface);
    background-size: 19px 19px;
  }
  .data-view.with-graph {
    display: flex;
    flex-direction: column;
    height: 100%;
  }
  .with-graph > :not(figure) {
    flex-shrink: 0;
  }
  .with-graph figure {
    flex: 1;
    grid-template-rows: auto minmax(120px, 1fr);
  }
  .pac-table :global(.disclosure) {
    padding: 8px 10px;
  }
  .pac-table :global(.disclosure-body) {
    padding: 0;
  }
  .pac-table .data-table {
    border: 0;
    border-top: 1px solid var(--line);
    border-radius: 0 0 6px 6px;
  }
  tbody th {
    white-space: nowrap;
  }
  .reaction-sequence {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 5px 8px;
    padding: 0;
    margin: 0;
    list-style: none;
  }
  .reaction-sequence li {
    max-width: 100%;
    padding: 2px 6px;
    border: 1px solid var(--line);
    border-radius: 4px;
    overflow-wrap: anywhere;
  }
  .species-label {
    color: var(--pac-label-color);
  }
  .species-label.external {
    color: color-mix(in oklab, var(--pac-label-color) 79%, var(--surface));
  }
  .operator {
    color: var(--muted);
  }
  .reaction-arrow {
    color: var(--accent-hover);
    font-weight: 650;
  }
  @media (prefers-reduced-motion: reduce) {
    .pac-table :global(.disclosure svg) {
      transition: none;
    }
  }
</style>
