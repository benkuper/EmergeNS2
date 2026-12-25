<script lang="ts">
  import { reading } from './result-format'
  import { speciesResponseLabel, unstableMarker, type SteadyRoot } from './steady-results'

  type Series = Pick<SteadyRoot, 'point' | 'speciesResponses'> & { label: string; color: string }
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
    species.map(({ id, name, index }) => {
      const bars = shown.map((root) => {
        const response = root.speciesResponses?.[index]
        const label = `${name} · ${root.label} · ${reading(root.point[index])} µM`
        return {
          color: root.color,
          height: (root.point[index] / maximum) * 100 + '%',
          label: response ? label + ' · ' + speciesResponseLabel[response] : label,
          unstable: response === 'leaves',
        }
      })
      return { id, name, bars, unstable: bars.some((bar) => bar.unstable) }
    }),
  )
  const hasUnstable = $derived(groups.some((group) => group.unstable))
  const ticks = [1, 0.75, 0.5, 0.25, 0]
</script>

<figure
  aria-label="Steady-state concentration bar graph"
  class={{ 'has-unstable': hasUnstable, comparing: shown.length > 1 }}
>
  <figcaption class="data-muted">
    <span>Concentration (µM)</span>
    {#if hasUnstable}<span>Striped bars mark changes that excite a growing mode</span>{/if}
  </figcaption>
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
          style:--group-width={Math.max(58, shown.length * (hasUnstable ? 15 : 12) + 16) + 'px'}
        >
          <div class="grid" aria-hidden="true">
            {#each ticks as _}<span></span>{/each}
          </div>
          {#each groups as item (item.id)}
            <div class="group">
              <div class="bars">
                {#each item.bars as bar}
                  <div
                    class={['bar', { unstable: bar.unstable }]}
                    role="img"
                    aria-label={bar.label}
                    title={bar.label}
                    style:height={bar.height}
                    style:background-color={bar.color}
                  >
                    {#if bar.unstable}
                      <span class="unstable-marker" aria-hidden="true">{unstableMarker}</span>
                    {/if}
                  </div>
                {/each}
              </div>
              <span
                class={['species-name', { 'unstable-label': item.unstable }]}
                title={item.unstable ? item.name + ' · Perturbation moves away' : item.name}
              >
                {item.name}
              </span>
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
    --plot-top: 6px;
    display: grid;
    gap: 8px;
    min-width: 0;
  }
  .has-unstable {
    --plot-top: 18px;
  }
  figcaption {
    display: flex;
    flex-wrap: wrap;
    column-gap: 12px;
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
    margin-top: var(--plot-top);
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
    position: relative;
    flex: 1;
    max-width: 30px;
    min-height: 2px;
    border-radius: 3px 3px 0 0;
    transition:
      height 260ms ease,
      background-color 200ms ease;
  }
  .bar.unstable {
    background-image: repeating-linear-gradient(135deg, transparent 0 2px, #15181db3 2px 4px);
  }
  .unstable-marker {
    position: absolute;
    inset: auto auto calc(100% + 2px) 50%;
    transform: translateX(-50%);
    font-size: 11px;
    line-height: 1;
  }
  .species-name {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12px;
  }
  .unstable-label {
    color: var(--danger);
  }
  .comparing .unstable-label {
    color: #f5c69c;
  }
  @media (prefers-reduced-motion: reduce) {
    .bar {
      transition: none;
    }
  }
</style>
