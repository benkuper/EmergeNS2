<script lang="ts">
  import { reading } from './result-format'

  let { counts, duration }: { counts: number[]; duration?: number } = $props()
  const maximum = $derived(Math.max(1, ...counts))
</script>

<div class="data-table" data-scroll>
  <table aria-label="Escape-time histogram">
    <thead
      ><tr
        ><th scope="col">{duration === undefined ? 'Time bin' : 'Time range (s)'}</th><th scope="col"
          >Distribution</th
        ><th scope="col" class="numeric">Escapes</th></tr
      ></thead
    >
    <tbody>
      {#each counts as count, i}
        <tr>
          <th scope="row">
            {#if duration === undefined}{i + 1}{:else}
              {reading((duration * i) / counts.length)}–{reading((duration * (i + 1)) / counts.length)}
            {/if}
          </th>
          <td
            ><span class="histogram-track" aria-hidden="true"
              ><span style:width={(100 * count) / maximum + '%'}></span></span
            ></td
          >
          <td class="numeric">{count}</td>
        </tr>
      {/each}
    </tbody>
  </table>
</div>

<style>
  .histogram-track {
    display: block;
    min-width: 3rem;
    height: 7px;
    overflow: hidden;
    border-radius: 999px;
    background: var(--raised);
  }
  .histogram-track > span {
    display: block;
    height: 100%;
    background: var(--accent);
    border-radius: inherit;
  }
</style>
