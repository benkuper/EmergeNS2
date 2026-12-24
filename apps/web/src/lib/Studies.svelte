<script lang="ts">
  import type { RunSpec } from '@core/contracts/types'
  import { grid } from '@core/workbench/grid'
  import type { LabCapabilities } from './provider'
  import EulerSweep from './EulerSweep.svelte'
  import PanelViews from './PanelViews.svelte'
  import Research from './Research.svelte'
  let {
    spec,
    lab,
    findLab,
    restart,
    submit,
    fail,
  }: {
    spec: RunSpec
    lab: LabCapabilities | null
    findLab: () => Promise<LabCapabilities | null>
    restart: (values: number[]) => void
    submit: (inputs: RunSpec[]) => void
    fail: (e: unknown) => void
  } = $props()
  let levels = $state([10, 0, 0, 0]),
    volumes = $state([1, 1, 1, 1]),
    k = $state(0.2)
  let initials = $state([1, 5, 10])
  function spatial() {
    try {
      submit([grid(spec, volumes, levels, k, 2)])
    } catch (e) {
      fail(e)
    }
  }
  function ensemble() {
    submit(
      initials.map((v, i) => {
        const next = structuredClone(spec)
        next.model.species[0].initial = v
        next.seed = String(BigInt(spec.seed) + BigInt(i))
        return next
      }),
    )
  }
</script>

<PanelViews
  label="Study views"
  views={[
    { id: 'analysis', label: 'Analysis', content: analysis },
    { id: 'initial-conditions', label: 'Initial conditions', content: initialConditions },
    { id: 'spatial-grid', label: 'Spatial grid', content: spatialGrid },
  ]}
/>

{#snippet analysis()}
  <Research {spec} {lab} {findLab} {restart} />
{/snippet}

{#snippet initialConditions()}
  <h2>Initial conditions · {spec.model.species[0].name}</h2>
  <p>Run three starting concentrations. Each trial increments the seed by one.</p>
  <table>
    <thead><tr><th>Trial</th><th>Initial · µM</th></tr></thead><tbody>
      {#each initials as _, i}<tr
          ><td>{i + 1}</td><td
            ><input aria-label={'Trial ' + (i + 1)} type="number" bind:value={initials[i]} /></td
          ></tr
        >{/each}
    </tbody>
  </table>
  <button onclick={ensemble}>Run local series</button>
  <EulerSweep {spec} />
{/snippet}

{#snippet spatialGrid()}
  <h2>Closed grid · 2 × 2</h2>
  <p>
    Set volumes and starting {spec.model.species[0].name} in reading order. Other species use the model values.
    Local Euler only.
  </p>
  <label>Exchange · L/s<input type="number" step="any" bind:value={k} /></label>
  <table>
    <thead><tr><th>Patch</th><th>Volume · L</th><th>Initial · µM</th></tr></thead><tbody>
      {#each levels as _, i}<tr
          ><td>P{i + 1}</td><td
            ><input aria-label={'Volume P' + i} type="number" step="any" bind:value={volumes[i]} /></td
          ><td><input aria-label={'Level P' + i} type="number" step="any" bind:value={levels[i]} /></td
          ></tr
        >{/each}
    </tbody>
  </table>
  <button onclick={spatial}>Run local grid</button>
{/snippet}
