<script lang="ts">
  import type { RunSpec } from '@core/contracts/types'
  import { grid } from '@core/workbench/grid'
  import type { LabCapabilities } from './provider'
  import EulerSweep from './EulerSweep.svelte'
  import PanelViews from './PanelViews.svelte'
  import Research from './Research.svelte'
  import type { StudyResult } from './study-result'
  import { editorPreference } from './workbench-ui.svelte'
  let {
    spec,
    lab,
    findLab,
    result,
    saveResult,
    restart,
    submit,
    fail,
  }: {
    spec: RunSpec
    lab: LabCapabilities | null
    findLab: () => Promise<LabCapabilities | null>
    result?: StudyResult
    saveResult: (result: StudyResult) => void
    restart: (values: number[]) => void
    submit: (inputs: RunSpec[]) => void
    fail: (e: unknown) => void
  } = $props()
  let levels = $state([10, 0, 0, 0]),
    volumes = $state([1, 1, 1, 1]),
    k = $state(0.2)
  let initials = $state([1, 5, 10])
  const studyView = editorPreference<string>('study-view', 'analysis')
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
  bind:selected={studyView.value}
  views={[
    { id: 'analysis', label: 'Analysis', content: analysis },
    { id: 'initial-conditions', label: 'Initial conditions', content: initialConditions },
    { id: 'spatial-grid', label: 'Spatial grid', content: spatialGrid },
  ]}
/>

{#snippet analysis()}
  <Research {spec} {lab} {findLab} {restart} {result} {saveResult} />
{/snippet}

{#snippet initialConditions()}
  <div class="data-view">
    <section class="data-card" aria-label="Initial conditions series">
      <header class="data-toolbar">
        <div>
          <h2>Initial conditions</h2>
          <p class="data-muted">
            Starting {spec.model.species[0].name} concentrations. Each trial increments the seed by one.
          </p>
        </div>
        <button class="primary" onclick={ensemble}>Run local series</button>
      </header>
      <div class="data-fields">
        {#each initials as _, i}
          <label class="data-field"
            ><span>Trial {i + 1} (µM)</span><input
              aria-label={'Trial ' + (i + 1)}
              type="number"
              bind:value={initials[i]}
            /></label
          >
        {/each}
      </div>
    </section>
    <EulerSweep {spec} />
  </div>
{/snippet}

{#snippet spatialGrid()}
  <section class="data-card" aria-label="Spatial grid settings">
    <header class="data-toolbar">
      <h2>Closed grid · 2 × 2</h2>
      <button class="primary" onclick={spatial}>Run local grid</button>
    </header>
    <p>
      Set volumes and starting {spec.model.species[0].name} in reading order. Other species use the model values.
      Local Euler only.
    </p>
    <label class="data-field">Exchange · L/s<input type="number" step="any" bind:value={k} /></label>
    <div class="data-table">
      <table aria-label="Spatial grid patches">
        <thead
          ><tr
            ><th scope="col">Patch</th><th scope="col">Volume (L)</th><th scope="col">Initial (µM)</th
            ></tr
          ></thead
        ><tbody>
          {#each levels as _, i}<tr
              ><td>P{i + 1}</td><td
                ><input
                  aria-label={'Volume P' + i}
                  type="number"
                  step="any"
                  bind:value={volumes[i]}
                /></td
              ><td
                ><input aria-label={'Level P' + i} type="number" step="any" bind:value={levels[i]} /></td
              ></tr
            >{/each}
        </tbody>
      </table>
    </div>
  </section>
{/snippet}
