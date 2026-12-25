<script lang="ts">
  import { reading } from './result-format'

  type Series = { label: string; color: string; point: number[] }
  let {
    species,
    roots,
    shown,
  }: {
    species: { id: string; name: string; index: number }[]
    roots: Series[]
    shown: Series[]
  } = $props()

  const maximum = $derived(
    roots.reduce(
      (max, root) => species.reduce((peak, { index }) => Math.max(peak, root.point[index] ?? 0), max),
      0,
    ) || 1,
  )
  const groups = $derived(
    species.map(({ id, name, index }) => ({
      id,
      name,
      bars: shown.map((root) => ({
        color: root.color,
        height: (root.point[index] / maximum) * 100 + '%',
        label: `${name} · ${root.label} · ${reading(root.point[index])} µM`,
      })),
    })),
  )
  const ticks = [1, 0.75, 0.5, 0.25, 0]
</script>

<figure aria-label="Steady-state concentration bar graph">
  <figcaption class="data-muted">Concentration (µM)</figcaption>
  {#if species.length}
    <div class="chart">
      <div class="axis" aria-hidden="true">
        {#each ticks as fraction}
          <span>{reading(maximum * fraction)}</span>
        {/each}
      </div>
      <div class="plot">
        <div
          class="groups"
          style:--species-count={species.length}
          style:--group-width={Math.max(58, shown.length * 12 + 16) + 'px'}
        >
          <div class="grid" aria-hidden="true">
            {#each ticks as _}<span></span>{/each}
          </div>
          {#each groups as item (item.id)}
            <div class="group">
              <div class="bars">
                {#each item.bars as bar}
                  <div
                    class="bar"
                    role="img"
                    aria-label={bar.label}
                    title={bar.label}
                    style:height={bar.height}
                    style:background-color={bar.color}
                  ></div>
                {/each}
              </div>
              <span class="species-name" title={item.name}>{item.name}</span>
            </div>
          {/each}
        </div>
      </div>
    </div>
  {:else}
    <p class="data-muted">All species are hidden.</p>
  {/if}
</figure>

<style>
  figure {
    --plot-height: 11rem;
    display: grid;
    gap: 8px;
    min-width: 0;
  }
  .chart {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 8px;
  }
  .axis,
  .grid {
    position: relative;
    height: var(--plot-height);
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }
  .axis {
    text-align: right;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
    font-size: 11px;
    line-height: 0;
  }
  .plot {
    overflow-x: auto;
  }
  .axis,
  .groups {
    margin-top: 6px;
  }
  .groups {
    position: relative;
    min-width: calc(var(--species-count) * var(--group-width));
    display: grid;
    grid-template-columns: repeat(var(--species-count), minmax(0, 1fr));
  }
  .grid {
    position: absolute;
    inset: 0 0 auto;
    pointer-events: none;
  }
  .grid span {
    border-bottom: 1px solid var(--line);
  }
  .group {
    position: relative;
    display: grid;
    gap: 5px;
    justify-items: center;
    padding: 0 6px;
  }
  .bars {
    width: 100%;
    height: var(--plot-height);
    display: flex;
    align-items: flex-end;
    justify-content: center;
    gap: 3px;
  }
  .bar {
    flex: 1;
    max-width: 30px;
    min-height: 2px;
    border-radius: 3px 3px 0 0;
    transition:
      height 260ms ease,
      background-color 200ms ease;
  }
  .species-name {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12px;
  }
  @media (prefers-reduced-motion: reduce) {
    .bar {
      transition: none;
    }
  }
</style>
