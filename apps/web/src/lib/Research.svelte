<script lang="ts">
  import type { RunSpec } from '@core/contracts/types'
  import { onDestroy } from 'svelte'
  import { download } from './tools'
  let { spec, restart }: { spec: RunSpec; restart: (values: number[]) => void } = $props()
  let request = $state({ kind: 'steady', level: 1, trials: 10, endpoint: 1 })
  let worker = $state.raw<Worker>(),
    error = $state(''),
    report = $state.raw<any>(),
    timer: ReturnType<typeof setTimeout>
  let evidence = $derived(report?.evidence)
  function stop() {
    clearTimeout(timer)
    worker?.terminate()
    worker = undefined
  }
  onDestroy(stop)
  function start() {
    stop()
    error = ''
    report = undefined
    worker = new Worker(new URL('./research.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }) => {
      report = data.out
      error = data.error ?? ''
      stop()
    }
    worker.onerror = () => {
      error = 'Analysis unavailable'
      stop()
    }
    worker.postMessage({ spec, request: $state.snapshot(request) })
    timer = setTimeout(() => {
      error = 'Time budget reached. Inconclusive.'
      stop()
    }, 15000)
  }
  function solver(kind: string, cores?: any[]) {
    const payload = {
      kind,
      spec: report.spec,
      supports: cores?.map((c) => ({ species: c.species, reactions: c.reactions })),
      bound: 10,
    }
    download(kind + '-request.json', JSON.stringify(payload, null, 2))
  }
  function line(values: number[]) {
    const max = Math.max(...values),
      min = Math.min(...values)
    return values
      .map((y, i) =>
        [(400 * i) / Math.max(1, values.length - 1), 90 - (80 * (y - min)) / (max - min || 1)].join(','),
      )
      .join(' ')
  }
</script>

<section>
  <h2>Analysis · preview</h2>
  <p>Local computation, limited to 15 seconds. Scientific definitions await independent review.</p>
  <label
    >Analysis method<select bind:value={request.kind}>
      <option value="steady">Numerical steady states</option>
      <option value="cores">Bounded autocatalytic cores</option>
      <option value="escape">First escape ensemble</option>
      <option value="path">NEP path · one variable</option>
    </select></label
  >
  {#if request.kind === 'escape'}
    <p>
      First observation of {spec.model.species[0].name} at or below the boundary. Choose a stochastic method
      to vary trajectories.
    </p>
    <label>Lower boundary · µM<input type="number" bind:value={request.level} /></label>
    <label>Trials<input type="number" bind:value={request.trials} /></label>
  {:else if request.kind === 'path'}
    <p>Fixed-time action, unit additive variance. Set the initial level to a stable root.</p>
    <label>Unstable endpoint<input type="number" bind:value={request.endpoint} /></label>
  {:else if request.kind === 'cores'}
    <p>
      Up to 8 species and reactions, supports up to 4 × 4, absolute integer flows 1–4. Minimality applies
      only within these bounds.
    </p>
  {:else}
    <p>Damped Newton search on the dynamic subspace. Numerical candidates may omit roots.</p>
  {/if}
  {#if worker}<button onclick={stop}>Cancel analysis</button>{:else}<button
      class="primary"
      onclick={start}>Analyze locally</button
    >{/if}
  {#if error}<p role="alert">{error}</p>{/if}
  {#if evidence}
    <h4>
      Revision {report.spec.model.revision} · {report.request.kind} · {evidence.status ?? 'Results'}
    </h4>
    {#if evidence.roots}
      {#if report.spec.model.species.filter((s: any) => !s.fixed).length === 1}<button
          onclick={() => solver('polynomial')}>Export msolve request</button
        >{/if}
      <p>Dynamic rank {evidence.rank} · {evidence.starts} starting points</p>
      {#each evidence.roots as root}
        <p>{root.stability} · residual {root.residual.toExponential(3)}</p>
        <p>
          {root.point
            .map((v: number, i: number) => report.spec.model.species[i].id + ' = ' + v.toPrecision(6))
            .join(' · ')}
        </p>
        <p>Eigenvalues [real, imaginary] {JSON.stringify(root.spectrum)}</p>
        <button
          disabled={spec.model.revision !== report.spec.model.revision}
          onclick={() => restart(root.point)}>Use as starting levels</button
        >
      {/each}
    {:else if evidence.cores}
      <p>{evidence.tested} flow vectors tested. A missing witness is inconclusive.</p>
      {#if evidence.cores.length > 1 && evidence.cores.length <= 16}<button
          onclick={() => solver('multi-pac', evidence.cores)}>Export joint Z3 request</button
        >{/if}
      {#each evidence.cores as c}
        <h3>{c.species.join(' + ')} · {c.reactions.join(', ')}</h3>
        <button onclick={() => solver('pac', [c])}>Export PAC request</button><button
          onclick={() => solver('cac', [c])}>Export CAC request</button
        >
        <p>Flows {c.flows.join(', ')} · margin {c.margin} · kinetic check {c.cacStatus}</p>
        {#if c.kinetic}<p>Concentrations {c.kinetic.point.join(', ')} · margin {c.kinetic.margin}</p>
          <button
            disabled={spec.model.revision !== report.spec.model.revision}
            onclick={() => restart(c.kinetic.point)}>Use witness</button
          >{/if}
        {#if c.activity}<p>Minimum internal production · µM/s over time</p>
          <svg viewBox="0 0 400 100" role="img" aria-label="Core activity"
            ><polyline
              fill="none"
              stroke="var(--accent)"
              stroke-width="2"
              points={line(c.activity.map((a: number[]) => a[1]))}
            /></svg
          >{/if}
      {/each}
    {:else if evidence.trials}
      <p>{evidence.censored} censored of {evidence.trials.length}</p>
      <table>
        <thead><tr><th>Seed</th><th>Exit · s</th></tr></thead><tbody>
          {#each evidence.trials as trial}<tr
              ><td>{trial.seed}</td><td>{trial.time ?? 'Censored'}</td></tr
            >{/each}
        </tbody>
      </table>
    {:else if evidence.path}
      <p>
        {evidence.converged ? 'Converged' : 'Unresolved'} · residual {evidence.residual} · action {evidence.history.at(
          -1,
        )}
      </p>
      <svg viewBox="0 0 400 100" role="img" aria-label="Candidate path"
        ><polyline fill="none" stroke="var(--accent)" stroke-width="2" points={line(evidence.path)} /></svg
      >
    {/if}
    <button onclick={() => download('evidence.json', JSON.stringify(report, null, 2))}
      >Download evidence</button
    >
  {/if}
</section>
