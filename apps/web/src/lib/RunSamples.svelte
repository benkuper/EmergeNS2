<script lang="ts">
  import { ChevronLeft, ChevronRight, Download } from '@lucide/svelte'
  import type { ResultManifest } from '@core/contracts/types'
  import { csv } from '@core/workbench/storage'
  import { reading } from './result-format'
  import { download } from './tools'
  import { rememberDisclosure } from './workbench-ui.svelte'

  let { result, columns = $bindable() }: { result: ResultManifest; columns: string[] } = $props()
  const pageSize = 100
  let page = $state(0)
  let table = $state<HTMLDivElement>()
  const lastPage = $derived(Math.max(0, Math.ceil(result.t.length / pageSize) - 1))
  const start = $derived(Math.min(page, lastPage) * pageSize)
  $effect(() => {
    if (page > lastPage) page = lastPage
  })
  const end = $derived(Math.min(start + pageSize, result.t.length))

  function navigate(next: number) {
    page = next
    table?.scrollTo({ top: 0 })
  }
</script>

<section class="data-card run-samples" aria-label="Recorded samples">
  <header class="data-toolbar">
    <div>
      <h2>Recorded samples</h2>
      <p class="data-muted">{result.t.length.toLocaleString()} observations</p>
    </div>
    <button disabled={!columns.length} onclick={() => download('trace.csv', csv(result, columns))}>
      <Download />Export CSV
    </button>
  </header>
  <details class="data-disclosure" {@attach rememberDisclosure('sample-columns')}>
    <summary>CSV columns · {columns.length} of {result.spec.model.species.length} selected</summary>
    <div class="data-disclosure-body">
      <div class="sample-columns" role="group" aria-label="CSV columns">
        {#each result.spec.model.species as species (species.id)}
          <label><input type="checkbox" value={species.id} bind:group={columns} />{species.id}</label>
        {/each}
      </div>
    </div>
  </details>
  <div class="data-table sample-table" bind:this={table}>
    <table aria-label="Recorded sample values">
      <thead>
        <tr
          ><th scope="col" class="numeric">Time (s)</th>
          {#each result.spec.model.species as species}<th scope="col" class="numeric"
              >{species.name} (µM)</th
            >{/each}
        </tr>
      </thead>
      <tbody>
        {#each result.t.slice(start, end) as time, i}
          <tr>
            <th scope="row" class="numeric" title={String(time)}>{reading(time)}</th>
            {#each result.values as series}
              <td class="numeric" title={String(series[start + i])}>{reading(series[start + i])}</td>
            {/each}
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  <footer class="data-toolbar">
    <p class="data-muted" role="status">
      {result.t.length ? start + 1 : 0}–{end} of {result.t.length.toLocaleString()} samples
    </p>
    {#if result.t.length > pageSize}
      <div class="data-actions">
        <button
          aria-label="Previous samples"
          title="Previous samples"
          disabled={page === 0}
          onclick={() => navigate(page - 1)}><ChevronLeft /></button
        >
        <button
          aria-label="Next samples"
          title="Next samples"
          disabled={end === result.t.length}
          onclick={() => navigate(page + 1)}><ChevronRight /></button
        >
      </div>
    {/if}
  </footer>
</section>
