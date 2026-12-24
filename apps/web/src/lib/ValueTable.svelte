<script lang="ts">
  import { reading } from './result-format'

  let {
    label,
    rowLabel,
    valueLabel,
    rows,
  }: {
    label: string
    rowLabel: string
    valueLabel: string
    rows: [string, string | number][]
  } = $props()
</script>

<div class="data-table" data-scroll>
  <table aria-label={label}>
    <thead
      ><tr><th scope="col">{rowLabel}</th><th scope="col" class="numeric">{valueLabel}</th></tr></thead
    >
    <tbody>
      {#each rows as [id, value] (id)}
        <tr
          ><th scope="row">{id}</th><td class="numeric" title={String(value)}
            >{typeof value === 'number' ? reading(value) : value}</td
          ></tr
        >
      {/each}
    </tbody>
  </table>
</div>
