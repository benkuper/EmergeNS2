<script lang="ts">
  import type { ResultManifest } from '@core/contracts/types'
  import { analyze } from '@core/extension-host/analysis'
  import mean from './wasm/mean.wasm?url'
  let { r, runs }: { r: ResultManifest; runs: ResultManifest[] } = $props()
  let frame = $state(0),
    patch = $state(0),
    x = $state(0),
    y = $state(1),
    value = $state(''),
    canvas = $state<HTMLCanvasElement>()
  let spatial = $derived(!!r.spec.model.exchanges?.length && r.values.length % 4 === 0),
    stride = $derived(r.values.length / 4)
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

<section>
  <h2>{r.spec.method} · seed {r.spec.seed}</h2>
  <p>{r.provider} · revision {r.spec.model.revision}</p>
  <p>{r.t.length} observations · {r.events?.length ?? 0} recorded jumps · {r.termination}</p>
  {#if r.digest}<details>
      <summary>Run provenance</summary>
      <p>{r.provider} · engine {r.engine} · {r.precision} · RNG {r.rng}</p>
      <pre>{r.digest}</pre>
    </details>{/if}
  {#if spatial}
    <h3>Patch replay · {r.t[frame]} s</h3>
    <input aria-label="Frame" type="range" min="0" max={r.t.length - 1} bind:value={frame} />
    <div style="display:grid;grid-template-columns:1fr 1fr">
      {#each [0, 1, 2, 3] as p}<button
          style:background={'rgba(48,180,158,' + Math.min(0.8, r.values[p * stride][frame] / 12) + ')'}
          onclick={() => {
            patch = p
            x = p * stride
          }}>P{p + 1} · {r.values[p * stride][frame].toFixed(4)}</button
        >{/each}
    </div>
    <p>P{patch + 1} · {r.values[patch * stride][frame]} µM</p>
  {/if}
  <label
    >Series X<select bind:value={x}
      >{#each r.spec.model.species as s, i}<option value={i}>{s.name}</option>{/each}</select
    ></label
  >
  {#if r.values.length > 1}
    <label
      >Series Y<select bind:value={y}
        >{#each r.spec.model.species as s, i}<option value={i}>{s.name}</option>{/each}</select
      ></label
    >
    <details>
      <summary>Phase portrait · µM</summary>
      <canvas bind:this={canvas} width="500" height="260" style="width:100%" aria-label="Phase portrait"
      ></canvas>
      <p>X 0–{Math.max(...r.values[x])} · Y 0–{Math.max(...r.values[y])}</p>
    </details>
  {/if}
  <h4>Compare X at the same horizon</h4>
  <table>
    <thead><tr><th>Seed</th><th>Method</th><th>Initial</th><th>Final</th></tr></thead><tbody>
      {#each runs.filter((a) => a.spec.duration === r.spec.duration && a.spec.model.species[x]?.id === r.spec.model.species[x]?.id) as a}
        <tr
          ><td>{a.spec.seed}</td><td>{a.spec.method}</td><td>{a.values[x][0]}</td><td
            >{a.values[x].at(-1)}</td
          ></tr
        >
      {/each}</tbody
    >
  </table>
  <button onclick={() => statistic()}>Mean of X · Rust Wasm</button>
  <label
    >Run a local ABI 1 statistic on X<input
      type="file"
      accept=".wasm"
      onchange={(e) => statistic(e.currentTarget.files?.[0])}
    /></label
  >
  <p>{value}</p>
</section>
