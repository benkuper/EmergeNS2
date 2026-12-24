<script lang="ts">
  import type { RunSpec } from '@core/contracts/types'
  import { onDestroy } from 'svelte'
  import { download } from './tools'
  import { localAnalysisLimitSeconds, type LabCapabilities } from './provider'
  import ResearchJobs from './ResearchJobs.svelte'
  import Eigenmodes from './Eigenmodes.svelte'
  let {
    spec,
    restart,
    lab = null,
  }: { spec: RunSpec; restart: (values: number[]) => void; lab?: LabCapabilities | null } = $props()
  let stage = $state<{ text: string; kind: string }>()
  let request = $state({
    kind: 'steady',
    level: 1,
    trials: 10,
    endpoint: 1,
    intervals: 32,
    bend: 0,
    speciesId: '',
    direction: 'atMost',
    bins: 10,
  })
  let endpointLevels = $state<Record<string, number | undefined>>({})
  let pathSeries = $state(0)
  let gridDenominator = $state(1)
  function currentRequest() {
    if (request.kind === 'path') {
      const endpoint =
        spec.model.species.length === 1
          ? request.endpoint
          : spec.model.species.map((s) =>
              s.fixed
                ? s.initial
                : Object.hasOwn(endpointLevels, s.id)
                  ? endpointLevels[s.id]
                  : s.initial,
            )
      return { kind: 'path', endpoint, intervals: request.intervals, bend: request.bend }
    }
    if (request.kind === 'escape') {
      return {
        kind: 'escape',
        level: request.level,
        trials: request.trials,
        bins: request.bins,
        speciesId: spec.model.species.some((s) => s.id === request.speciesId)
          ? request.speciesId
          : spec.model.species[0].id,
        direction: request.direction,
      }
    }
    return { kind: request.kind }
  }
  let worker = $state.raw<Worker>(),
    error = $state(''),
    report = $state.raw<any>(),
    timer: ReturnType<typeof setTimeout>
  let evidence = $derived(report?.evidence)
  let submittedModel = $state('')
  const canRestart = $derived(submittedModel === JSON.stringify(spec.model))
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
    pathSeries = 0
    submittedModel = JSON.stringify(spec.model)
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
    worker.postMessage({ spec, request: currentRequest() })
    timer = setTimeout(() => {
      error = 'Time budget reached. Inconclusive.'
      stop()
    }, localAnalysisLimitSeconds * 1000)
  }
  function solver(kind: string, cores?: any[], review = false) {
    const source = !review || cores ? (report?.spec ?? spec) : spec
    const payload =
      kind === 'polynomial'
        ? { kind, spec: source }
        : {
            kind,
            spec: source,
            supports: cores?.map((c) => ({ species: c.species, reactions: c.reactions })),
            bound: 10,
            ...(kind === 'cac' ? { gridDenominator } : {}),
          }
    if (review) {
      stage = { text: JSON.stringify({ solver: payload }, null, 2), kind }
    } else {
      download(kind + '-request.json', JSON.stringify(payload, null, 2))
    }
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
  <p>
    Local computation, limited to {localAnalysisLimitSeconds} seconds. Scientific definitions await independent
    review.
  </p>
  <label
    >Analysis method<select bind:value={request.kind}>
      <option value="steady">Numerical steady states</option>
      <option value="cores">Bounded autocatalytic cores</option>
      <option value="escape">First escape ensemble</option>
      <option value="path">NEP path</option>
    </select></label
  >
  {#if request.kind === 'escape'}
    <p>The first recorded sample that satisfies the boundary counts as an escape.</p>
    <label
      >Boundary species
      <select
        value={request.speciesId || spec.model.species[0].id}
        onchange={(e) => (request.speciesId = e.currentTarget.value)}
      >
        {#each spec.model.species as species}<option value={species.id}>{species.name}</option>{/each}
      </select>
    </label>
    <label
      >Direction
      <select bind:value={request.direction}>
        <option value="atMost">At or below</option>
        <option value="atLeast">At or above</option>
      </select>
    </label>
    <label>Boundary · µM<input type="number" min="0" bind:value={request.level} /></label>
    <label>Trials<input type="number" min="1" bind:value={request.trials} /></label>
    <label>Histogram bins<input type="number" min="1" max="128" bind:value={request.bins} /></label>
  {:else if request.kind === 'path'}
    <p>
      Set the initial concentrations to a stable root. The endpoint must have one unstable direction and
      preserve conserved totals.
    </p>
    {#if spec.model.species.length === 1}
      <label>Unstable endpoint · µM<input type="number" min="0" bind:value={request.endpoint} /></label>
    {:else}
      <fieldset>
        <legend>Endpoint concentrations · µM</legend>
        {#each spec.model.species as species (species.id)}
          <label
            >{species.id}
            <input
              type="number"
              min="0"
              step="any"
              disabled={species.fixed}
              value={species.fixed
                ? species.initial
                : Object.hasOwn(endpointLevels, species.id)
                  ? endpointLevels[species.id]
                  : species.initial}
              oninput={(e) => (endpointLevels[species.id] = e.currentTarget.valueAsNumber)}
              aria-label={'Endpoint concentration for ' + species.id}
            />
          </label>
        {/each}
      </fieldset>
    {/if}
    <label
      >Path intervals
      <select bind:value={request.intervals}>
        <option value={32}>32</option><option value={64}>64</option><option value={128}>128</option>
      </select>
    </label>
    <label
      >Initial path bend<input
        type="number"
        min="-0.3"
        max="0.3"
        step="0.05"
        bind:value={request.bend}
      /></label
    >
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
  {#if lab}
    {#if lab.studies.includes(request.kind)}
      <button
        onclick={() =>
          (stage = {
            text: JSON.stringify({ spec, request: currentRequest() }, null, 2),
            kind: request.kind,
          })}>Review study for lab</button
      >
    {/if}
    {#if request.kind === 'steady' && lab.nativeSolvers.includes('polynomial') && spec.model.species.filter((s) => !s.fixed).length <= 8}
      <button onclick={() => solver('polynomial', undefined, true)}>Review msolve job</button>
    {:else if request.kind === 'cores' && lab.nativeSolvers.includes('discover')}
      <button onclick={() => solver('discover', undefined, true)}>Review Z3 discovery job</button>
    {/if}
    <ResearchJobs {lab} {stage} />
  {/if}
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
        {#if root.eigenmodes}
          <Eigenmodes ids={report.spec.model.species.map((species: { id: string }) => species.id)} modes={root.eigenmodes} />
        {/if}
        <button disabled={!canRestart} onclick={() => restart(root.point)}>Use as starting levels</button
        >
      {/each}
    {:else if evidence.cores}
      <p>{evidence.tested} flow vectors tested. A missing witness is inconclusive.</p>
      {#if evidence.cores.length > 1 && evidence.cores.length <= 16}<button
          onclick={() => solver('multi-pac', evidence.cores)}>Export joint Z3 request</button
        >{/if}
      {#if evidence.cores.length}<label
          >CAC grid denominator<input
            type="number"
            min="1"
            max="100"
            step="1"
            bind:value={gridDenominator}
          /></label
        >{/if}
      {#each evidence.cores as c}
        <h3>{c.species.join(' + ')} · {c.reactions.join(', ')}</h3>
        <button onclick={() => solver('pac', [c])}>Export PAC request</button><button
          onclick={() => solver('cac', [c])}>Export CAC request</button
        >
        {#if lab?.nativeSolvers.includes('pac')}<button onclick={() => solver('pac', [c], true)}
            >Review PAC job</button
          >{/if}
        {#if lab?.nativeSolvers.includes('cac')}<button onclick={() => solver('cac', [c], true)}
            >Review CAC job</button
          >{/if}
        <p>Flows {c.flows.join(', ')} · margin {c.margin} · kinetic check {c.cacStatus}</p>
        {#if c.kinetic}<p>Concentrations {c.kinetic.point.join(', ')} · margin {c.kinetic.margin}</p>
          <button disabled={!canRestart} onclick={() => restart(c.kinetic.point)}>Use witness</button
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
      {#if evidence.variables}
        <label
          >Path series<select bind:value={pathSeries}>
            {#each evidence.variables as id, i}<option value={i}>{id}</option>{/each}
          </select></label
        >
        <p>
          Dynamic rank {evidence.rank} · Compatibility residual {Number(
            evidence.compatibilityError,
          ).toExponential(3)}
        </p>
      {/if}
      <p>
        {evidence.converged ? 'Converged' : 'Unresolved'} · residual {evidence.residual} · action {evidence.history.at(
          -1,
        )}
      </p>
      <svg viewBox="0 0 400 100" role="img" aria-label="Candidate path"
        ><polyline
          fill="none"
          stroke="var(--accent)"
          stroke-width="2"
          points={line(
            evidence.variables ? evidence.path.map((x: number[]) => x[pathSeries]) : evidence.path,
          )}
        /></svg
      >
    {/if}
    <button onclick={() => download('evidence.json', JSON.stringify(report, null, 2))}
      >Download evidence</button
    >
  {/if}
</section>
