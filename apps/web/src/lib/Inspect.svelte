<script lang="ts">
  import { rememberDisclosure } from './workbench-ui.svelte'
  import type { ResultManifest } from '@core/contracts/types'
  import { analyze } from '@core/extension-host/analysis'
  import mean from './wasm/mean.wasm?url'
  import { reading } from './result-format'
  let { r, runs }: { r: ResultManifest; runs: ResultManifest[] } = $props()
  let selectedFrame = $state(0),
    patch = $state(0),
    x = $state(0),
    y = $state(1),
    value = $state(''),
    canvas = $state<HTMLCanvasElement>()
  let spatial = $derived(!!r.spec.model.exchanges?.length && r.values.length % 4 === 0),
    stride = $derived(r.values.length / 4)
  const frame = $derived(Math.min(selectedFrame, Math.max(0, r.t.length - 1)))
  const termination = $derived(
    r.termination === 'horizon'
      ? 'Completed'
      : r.termination === 'equilibrium'
        ? 'Equilibrium reached'
        : r.termination,
  )
  $effect(() => {
    if (!canvas || !r.values[x] || !r.values[y]) return
    const ctx = canvas.getContext('2d')!
    ctx.clearRect(0, 0, 500, 260)
    const maxX = Math.max(...r.values[x]) || 1,
      maxY = Math.max(...r.values[y]) || 1
    ctx.beginPath()
    ctx.strokeStyle = '#76ddc4'
    ctx.lineWidth = 2
    r.values[x].forEach((a, i) => ctx.lineTo(12 + (476 * a) / maxX, 248 - (236 * r.values[y][i]) / maxY))
    ctx.stroke()
  })
  async function statistic(file?: File) {
    try {
      if (file && file.size > 1048576) throw Error('Module too large')
      const bytes = new Uint8Array(
        file ? await file.arrayBuffer() : await (await fetch(mean)).arrayBuffer(),
      )
      value = 'Block metric · ' + (await analyze(bytes, r.values[x]))
    } catch (e) {
      value = String(e)
    }
  }
</script>

<div class="data-view">
  <section class="data-card" aria-label="Run summary">
    <header class="data-toolbar">
      <div>
        <h2>Run summary</h2>
        <p class="data-muted">{r.spec.method.toUpperCase()} · Model revision {r.spec.model.revision}</p>
      </div>
      <span class="data-status">{termination}</span>
    </header>
    <dl class="data-metrics">
      <div>
        <dt>Observations</dt>
        <dd>{r.t.length.toLocaleString()}</dd>
      </div>
      {#if r.events}<div>
          <dt>Recorded jumps</dt>
          <dd>{r.events.length.toLocaleString()}</dd>
        </div>{/if}
      <div>
        <dt>Final time (s)</dt>
        <dd>{reading(r.t.at(-1))}</dd>
      </div>
    </dl>
    <details class="data-disclosure" {@attach rememberDisclosure('run-provenance')}>
      <summary>Run provenance</summary>
      <div class="data-disclosure-body">
        <dl class="data-metrics">
          <div>
            <dt>Provider</dt>
            <dd>{r.provider}</dd>
          </div>
          <div>
            <dt>Seed</dt>
            <dd>{r.spec.seed}</dd>
          </div>
          <div>
            <dt>Engine</dt>
            <dd>{r.engine}</dd>
          </div>
          {#if r.precision}<div>
              <dt>Precision</dt>
              <dd>{r.precision}</dd>
            </div>{/if}
          {#if r.rng}<div>
              <dt>RNG</dt>
              <dd>{r.rng}</dd>
            </div>{/if}
        </dl>
        {#if r.digest}<p class="data-code">
            <span class="data-muted">Input digest</span>
            {r.digest}
          </p>{/if}
      </div>
    </details>
  </section>

  {#if spatial}
    <section class="data-card" aria-label="Patch replay">
      <header class="data-toolbar">
        <h2>Patch replay</h2>
        <span class="data-status">{reading(r.t[frame])} s</span>
      </header>
      <input aria-label="Frame" type="range" min="0" max={r.t.length - 1} bind:value={() => frame, (value) => (selectedFrame = value)} />
      <div class="patch-replay-grid" role="group" aria-label="Spatial patches">
        {#each [0, 1, 2, 3] as p}
          <button
            aria-pressed={patch === p}
            style:background={'rgba(48,180,158,' +
              Math.min(0.65, r.values[p * stride][frame] / 12) +
              ')'}
            onclick={() => {
              patch = p
              x = p * stride
            }}><span>P{p + 1}</span><strong>{reading(r.values[p * stride][frame])} µM</strong></button
          >
        {/each}
      </div>
      <p class="data-muted" role="status">P{patch + 1} · {r.values[patch * stride][frame]} µM</p>
    </section>
  {/if}

  <section class="data-card" aria-label="Run comparison">
    <div class="data-toolbar">
      <div>
        <h2>Compare runs</h2>
        <p class="data-muted">Scheduled duration {reading(r.spec.duration)} s</p>
      </div>
    </div>
    <div class="data-fields">
      <label class="data-field"
        ><span>Series X</span>
        <select bind:value={x}>
          {#each r.spec.model.species as s, i}<option value={i}>{s.name}</option>{/each}
        </select>
      </label>
      {#if r.values.length > 1}
        <label class="data-field"
          ><span>Series Y</span>
          <select bind:value={y}>
            {#each r.spec.model.species as s, i}<option value={i}>{s.name}</option>{/each}
          </select>
        </label>
      {/if}
    </div>
    <div class="data-table" data-scroll>
      <table aria-label="Compare series X">
        <thead
          ><tr
            ><th scope="col">Seed</th><th scope="col">Method</th><th scope="col" class="numeric"
              >Initial (µM)</th
            ><th scope="col" class="numeric">Final (µM)</th></tr
          ></thead
        >
        <tbody>
          {#each runs.filter((a) => a.spec.duration === r.spec.duration && a.spec.model.species[x]?.id === r.spec.model.species[x]?.id) as candidate}
            <tr data-selected={candidate === r}>
              <th scope="row">{candidate.spec.seed}</th><td>{candidate.spec.method}</td>
              <td class="numeric" title={String(candidate.values[x][0])}
                >{reading(candidate.values[x][0])}</td
              >
              <td class="numeric" title={String(candidate.values[x].at(-1))}
                >{reading(candidate.values[x].at(-1))}</td
              >
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    {#if r.values.length > 1}
      <details class="data-disclosure" {@attach rememberDisclosure('run-phase-portrait')}>
        <summary>Phase portrait</summary>
        <div class="data-disclosure-body">
          <canvas bind:this={canvas} width="500" height="260" aria-label="Phase portrait"></canvas>
          <p class="data-muted">
            X 0–{reading(Math.max(...r.values[x]))} µM · Y 0–{reading(Math.max(...r.values[y]))} µM
          </p>
        </div>
      </details>
    {/if}
    <div class="data-toolbar">
      <button onclick={() => statistic()}>Mean of X · Rust Wasm</button>
      <label class="data-field">
        <span>Run a local ABI 1 statistic on X</span>
        <input type="file" accept=".wasm" onchange={(e) => statistic(e.currentTarget.files?.[0])} />
      </label>
    </div>
    {#if value}<p class="data-feedback" role="status">{value}</p>{/if}
  </section>
</div>

<style>
  .patch-replay-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
  }
  .patch-replay-grid button {
    justify-content: space-between;
    width: 100%;
    padding: 8px;
  }
  .patch-replay-grid button[aria-pressed='true'] {
    border-color: var(--accent);
  }
  canvas {
    display: block;
    width: 100%;
  }
</style>
