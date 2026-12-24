<script lang="ts">
  import { reading, residual } from './result-format'

  type Mode = { real: number[]; imaginary: number[]; residual: number }
  let {
    ids,
    spectrum,
    modes,
  }: { ids: string[]; spectrum: [number, number][]; modes?: (Mode | null)[] } = $props()
  let selected = $state(0)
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
                onclick={() => (selected = i)}
              >
                Mode {i + 1}
              </button>
            </th>
            <td class="numeric" title={String(real)}>{reading(real)}</td>
            <td class="numeric" title={String(imaginary)}>{reading(imaginary)}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  {#if mode}
    <div class="data-view">
      <div class="data-toolbar">
        <h3>Eigenvector · mode {selected + 1}</h3>
        <span class="data-muted">Residual {residual(mode.residual)} s⁻¹</span>
      </div>
      <div class="data-table" data-scroll>
        <table aria-label="Eigenvector components">
          <thead>
            <tr
              ><th scope="col">Species</th><th scope="col" class="numeric">Real</th><th
                scope="col"
                class="numeric">Imaginary</th
              ></tr
            >
          </thead>
          <tbody>
            {#each ids as id, i}
              <tr>
                <th scope="row">{id}</th>
                <td class="numeric" title={String(mode.real[i])}>{reading(mode.real[i])}</td>
                <td class="numeric" title={String(mode.imaginary[i])}>{reading(mode.imaginary[i])}</td>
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
</style>
