<script lang="ts">
  import { reading, residual } from './result-format'
  import {
    isGrowingMode,
    speciesResponseLabel,
    type Eigenmode,
    type SpeciesResponse,
  } from './steady-results'

  let {
    ids,
    spectrum,
    modes,
    responses,
  }: {
    ids: string[]
    spectrum: [number, number][]
    modes?: (Eigenmode | null)[]
    responses?: SpeciesResponse[]
  } = $props()
  let selectedMode = $state<number>()
  const selected = $derived(
    selectedMode ??
      Math.max(0, spectrum.findIndex(([real]) => isGrowingMode(real))),
  )
  const mode = $derived(modes?.[selected])
</script>

<div class="eigenmode-layout">
  <div class="data-table" data-scroll>
    <table aria-label="Eigenvalues">
      <thead>
        <tr
          ><th scope="col">Mode</th><th scope="col" class="numeric">Real (s⁻¹)</th><th
            scope="col"
            class="numeric">Imaginary (s⁻¹)</th
          ></tr
        >
      </thead>
      <tbody>
        {#each spectrum as [real, imaginary], i}
          <tr data-selected={selected === i}>
            <th scope="row">
              <button
                class="data-row-button"
                aria-pressed={selected === i}
                onclick={() => (selectedMode = i)}
              >
                Mode {i + 1}
              </button>
            </th>
            <td class="numeric" title={String(real)}>
              {reading(real)}
              {#if isGrowingMode(real)}<small class="growing-label">Growing</small>{/if}
            </td>
            <td class="numeric" title={String(imaginary)}>{reading(imaginary)}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  {#if mode || responses}
    <div class="data-view">
      {#if mode}
        <div class="data-toolbar">
          <h3>Eigenvector · mode {selected + 1}</h3>
          <span class="data-muted">Residual {residual(mode.residual)} s⁻¹</span>
        </div>
      {:else}
        <p class="data-muted">An independent eigenvector was unavailable for mode {selected + 1}.</p>
      {/if}
      <div class="data-table" data-scroll>
        <table aria-label={mode ? 'Eigenvector components' : 'One-species responses'}>
          <thead>
            <tr>
              <th scope="col">Species</th>
              {#if mode}
                <th scope="col" class="numeric">Real</th>
                <th scope="col" class="numeric">Imaginary</th>
              {/if}
              {#if responses}<th scope="col">One-species response</th>{/if}
            </tr>
          </thead>
          <tbody>
            {#each ids as id, i}
              <tr>
                <th scope="row">{id}</th>
                {#if mode}
                  <td class="numeric" title={String(mode.real[i])}>{reading(mode.real[i])}</td>
                  <td class="numeric" title={String(mode.imaginary[i])}>{reading(mode.imaginary[i])}</td>
                {/if}
                {#if responses}
                  <td data-response={responses[i]}>{speciesResponseLabel[responses[i]]}</td>
                {/if}
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    </div>
  {:else}
    <p class="data-muted">An independent eigenvector was unavailable for mode {selected + 1}.</p>
  {/if}
</div>

<style>
  .eigenmode-layout {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr));
    align-items: start;
    gap: 12px;
  }
  .growing-label {
    margin-inline-start: 4px;
    color: #f5c69c;
    white-space: nowrap;
  }
  [data-response='leaves'] {
    color: var(--danger);
  }
</style>
