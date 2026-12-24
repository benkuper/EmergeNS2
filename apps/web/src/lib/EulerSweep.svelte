<script lang="ts">
  import { onDestroy } from 'svelte'
  import type { RunSpec } from '@core/contracts/types'
  import {
    createSweepRunner,
    maxSweepTrials,
    supportsSweep,
    type SweepBackend,
    type SweepOutput,
    type SweepRequest,
  } from './sweep'
  import { download } from './tools'
  import TracePlot from './TracePlot.svelte'

  let { spec }: { spec: RunSpec } = $props()
  let speciesId = $state('')
  let endpoint = $state(0)
  let first = $state<number | undefined>(0)
  let last = $state<number | undefined>(10)
  let count = $state<number | undefined>(128)
  let backend = $state<SweepBackend>('wasm')
  let busy = $state(false)
  let progress = $state(0)
  let message = $state('')
  let result = $state.raw<{ request: SweepRequest; output: SweepOutput }>()
  let runner: ReturnType<typeof createSweepRunner> | undefined
  const species = $derived(
    Math.max(
      0,
      spec.model.species.findIndex((item) => item.id === speciesId),
    ),
  )
  const shape = $derived(result?.request.spec.model.species ?? [])

  onDestroy(() => runner?.close())

  async function run(event: SubmitEvent) {
    event.preventDefault()
    if (busy) return
    const n = count
    const start = first
    const end = last
    if (
      n === undefined ||
      !Number.isInteger(n) ||
      n < 1 ||
      n > maxSweepTrials ||
      start === undefined ||
      !Number.isFinite(start) ||
      start < 0 ||
      (n > 1 && (end === undefined || !Number.isFinite(end) || end <= start))
    ) {
      message = 'Enter a finite ascending range and a valid trial count.'
      return
    }

    const upper = end ?? start
    const request = {
      spec: structuredClone(spec),
      species,
      initials: Array.from({ length: n }, (_, index) =>
        n === 1 ? start : start + (upper - start) * (index / (n - 1)),
      ),
    }
    busy = true
    message = ''
    progress = 0
    try {
      runner ??= createSweepRunner()
      const output = await runner.run(request, backend, (value) => (progress = value))
      endpoint = Math.min(species + 1, request.spec.model.species.length - 1)
      result = { request, output }
    } catch (error) {
      message = error instanceof Error ? error.message : String(error)
    } finally {
      busy = false
    }
  }

  function exportSweep() {
    if (!result) return
    const { request, output } = result
    const n = request.spec.model.species.length
    download(
      'euler-sweep.json',
      JSON.stringify({
        version: 1,
        ...request,
        ...output,
        values: request.initials.map((_, index) =>
          Array.from(output.values.subarray(index * n, (index + 1) * n)),
        ),
      }),
    )
  }
</script>

<section class="data-card" aria-label="Euler sweep">
  <h2>Euler sweep</h2>
  {#if supportsSweep(spec)}
    <p class="data-muted">
      Vary one starting concentration and compare the final concentrations across trials.
    </p>
    <form onsubmit={run}>
      <fieldset class="data-fields" disabled={busy}>
        <label
          >Starting species
          <select
            value={spec.model.species[species].id}
            onchange={(event) => (speciesId = event.currentTarget.value)}
          >
            {#each spec.model.species as item (item.id)}<option value={item.id}>{item.name}</option
              >{/each}
          </select>
        </label>
        <label>From · µM<input type="number" min="0" step="any" bind:value={first} required /></label>
        <label
          >To · µM<input
            type="number"
            min="0"
            step="any"
            bind:value={last}
            disabled={count === 1}
            required
          /></label
        >
        <label
          >Sweep trials<input
            type="number"
            min="1"
            max={maxSweepTrials}
            bind:value={count}
            required
          /></label
        >
        <label
          >Compute device
          <select bind:value={backend}>
            <option value="wasm">CPU · f64</option>
            <option value="webgpu">WebGPU · f32 preview</option>
          </select>
        </label>
      </fieldset>
      <div class="data-actions">
        {#if busy}
          <progress value={progress} aria-label="Euler sweep progress"></progress>
          <button type="button" onclick={() => runner?.close()}>Cancel sweep</button>
        {:else}
          <button class="primary" type="submit">Run Euler sweep</button>
        {/if}
      </div>
    </form>
  {:else}
    <p>Choose Euler and remove feeds, diffusion and equilibrium stopping to run a sweep.</p>
  {/if}
  {#if message}<p role="status">{message}</p>{/if}
  {#if result}
    <p role="status">
      {result.request.initials.length} trials · {result.output.backend === 'webgpu' ? 'WebGPU' : 'CPU'} ·
      {result.output.precision} · {result.request.spec.duration} s
      {#if result.output.fallback}
        · WebGPU fallback ({result.output.fallback}){/if}
    </p>
    <div class="data-toolbar">
      <label class="data-field"
        >Final species
        <select bind:value={endpoint}>
          {#each shape as item, index (item.id)}<option value={index}>{item.name}</option>{/each}
        </select>
      </label>
      <button onclick={exportSweep}>Export sweep JSON</button>
    </div>
    <TracePlot
      data={[
        result.request.initials,
        result.request.initials.map(
          (_, index) => result!.output.values[index * shape.length + endpoint],
        ),
      ]}
      series={[
        {
          label: shape[endpoint].name,
          stroke: '#4d90d9',
          points: { show: result.request.initials.length === 1 },
        },
      ]}
      xLabel={'Initial ' + shape[result.request.species].name + ' (µM)'}
      label="Final concentration (µM)"
      height={220}
    />
  {/if}
</section>

<style>
  form {
    display: grid;
    gap: 8px;
  }
  label {
    display: grid;
  }
</style>
