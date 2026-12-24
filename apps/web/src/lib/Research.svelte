<script lang="ts">
  import { base } from '$app/paths'
  import type { RunSpec } from '@core/contracts/types'
  import { onDestroy, tick } from 'svelte'
  import { download } from './tools'
  import { validPacBound, type PacJob, type PacResult, type PacSupport } from './pac'
  import { localAnalysisLimitSeconds, supportsNativeAnalysis, type LabCapabilities } from './provider'
  import ResearchJobs from './ResearchJobs.svelte'
  import Eigenmodes from './Eigenmodes.svelte'
  let {
    spec,
    restart,
    lab = null,
    findLab,
  }: {
    spec: RunSpec
    restart: (values: number[]) => void
    lab?: LabCapabilities | null
    findLab: () => Promise<LabCapabilities | null>
  } = $props()
  let stage = $state<{ text: string; kind: string }>()
  let jobs = $state.raw<ResearchJobs>()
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
  const pacModule: string | undefined = import.meta.env.VITE_LOCAL_Z3_MODULE
  let pacBound = $state<number | undefined>(10)
  let pacWorker = $state.raw<Worker>()
  let pacTimer: ReturnType<typeof setTimeout>
  let pac = $state<{ index: number; bound: number; result?: PacResult }>()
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
  let analysis = $state.raw<AbortController>(),
    labActive = $state(false),
    activity = $state(''),
    error = $state(''),
    report = $state.raw<any>()
  let evidence = $derived(report?.evidence)
  let submittedModel = $state('')
  const canRestart = $derived(submittedModel === JSON.stringify(spec.model))
  function stopPac() {
    clearTimeout(pacTimer)
    pacWorker?.terminate()
    pacWorker = undefined
  }
  onDestroy(() => {
    analysis?.abort()
    stopPac()
  })

  function analyzeLocally(input: RunSpec, recipe: ReturnType<typeof currentRequest>, signal: AbortSignal) {
    const worker = new Worker(new URL('./research.worker.ts', import.meta.url), { type: 'module' })
    let timer: ReturnType<typeof setTimeout>
    let abort: () => void
    return new Promise((resolve, reject) => {
      abort = () => reject(signal.reason)
      signal.addEventListener('abort', abort, { once: true })
      signal.throwIfAborted()
      worker.onmessage = ({ data }) => {
        if (data.error) reject(Error(data.error))
        else resolve(data.out)
      }
      worker.onerror = () => reject(Error('Analysis unavailable'))
      timer = setTimeout(
        () => reject(Error('Time budget reached. Inconclusive.')),
        localAnalysisLimitSeconds * 1000,
      )
      worker.postMessage({ spec: input, request: recipe })
    }).finally(() => {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      worker.terminate()
    })
  }

  async function start() {
    if (analysis) return
    stopPac()
    pac = undefined
    const active = new AbortController()
    analysis = active
    const { signal } = active
    const input = spec
    const recipe = currentRequest()
    submittedModel = JSON.stringify(input.model)
    error = ''
    report = undefined
    pathSeries = 0
    let fallback = false
    let nativeComplete = false
    try {
      activity = 'Choosing analysis tools…'
      const available = lab ?? (await findLab())
      signal.throwIfAborted()
      if (available?.automatic) {
        await tick()
        const native = recipe.kind === 'steady' ? 'polynomial' : recipe.kind === 'cores' ? 'discover' : ''
        if (native && supportsNativeAnalysis(input, available, native)) {
          labActive = true
          activity = native === 'polynomial' ? 'Searching with msolve…' : 'Searching with Z3…'
          try {
            const result = await jobs?.submitAutomatically(
              { kind: native, text: JSON.stringify({ solver: solverPayload(native, input) }) },
              AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
            )
            const status = result?.evidence.status
            nativeComplete = status === 'witnessFound' || status === 'provenUnsatUnderBounds'
            fallback = !nativeComplete
          } catch {
            fallback = true
          }
          signal.throwIfAborted()
        }
        if (!nativeComplete && available.studies.includes(recipe.kind)) {
          labActive = true
          activity = 'Analyzing on the lab…'
          try {
            const result = await jobs?.submitAutomatically(
              { kind: recipe.kind, text: JSON.stringify({ spec: input, request: recipe }) },
              AbortSignal.any([signal, AbortSignal.timeout(150_000)]),
            )
            signal.throwIfAborted()
            if (result) {
              report = result
              activity = fallback ? 'Lab study completed after the native solver search.' : 'Lab study completed.'
              return
            }
            fallback = true
          } catch {
            fallback = true
          }
        }
      }
      signal.throwIfAborted()
      labActive = false
      activity = nativeComplete
        ? 'Calculating additional numerical results on this device…'
        : fallback
          ? 'Using this device after the lab could not complete the analysis…'
          : 'Analyzing on this device…'
      report = await analyzeLocally(input, recipe, signal)
      activity = nativeComplete
        ? 'Native solver and numerical results are ready.'
        : fallback
          ? 'Completed on this device after the lab could not complete the analysis.'
          : 'Completed on this device.'
    } catch (reason) {
      activity = nativeComplete ? 'Native solver results are ready.' : ''
      if (!signal.aborted) error = reason instanceof Error ? reason.message : String(reason)
    } finally {
      analysis = undefined
      labActive = false
    }
  }
  function solverPayload(kind: string, source: RunSpec, cores?: any[]) {
    if (kind === 'polynomial') return { kind, spec: source }
    return {
      kind,
      spec: source,
      supports: cores?.map((c) => ({ species: c.species, reactions: c.reactions })),
      bound: 10,
      ...(kind === 'cac' ? { gridDenominator } : {}),
    }
  }
  async function solver(kind: string, cores?: any[], review = false) {
    const source = !review || cores ? (report?.spec ?? spec) : spec
    const payload = solverPayload(kind, source, cores)
    if (review) {
      const submission = { text: JSON.stringify({ solver: payload }, null, 2), kind }
      if (!lab?.automatic) {
        stage = submission
        return
      }
      if (analysis) return
      const active = new AbortController()
      analysis = active
      labActive = true
      activity = 'Checking with Z3…'
      error = ''
      try {
        await jobs?.submitAutomatically(submission, active.signal)
        activity = active.signal.aborted ? '' : 'Z3 check completed.'
      } catch (reason) {
        error = reason instanceof Error ? reason.message : String(reason)
        activity = ''
      } finally {
        analysis = undefined
        labActive = false
      }
    } else {
      download(kind + '-request.json', JSON.stringify(payload, null, 2))
    }
  }
  function verifyPac({ species, reactions }: PacSupport, index: number) {
    if (!pacModule || pacWorker || !validPacBound(pacBound)) return
    const bound = pacBound
    pac = { index, bound }
    try {
      const current = new Worker(new URL('./pac.worker.ts', import.meta.url), { type: 'module' })
      pacWorker = current
      const finish = (result: PacResult) => {
        if (pacWorker !== current) return
        pac = { index, bound, result }
        stopPac()
      }
      current.onmessage = ({ data }: MessageEvent<PacResult>) => finish(data)
      current.onerror = () => finish({ status: 'unknown', reason: 'Z3 is unavailable.' })
      const job: PacJob = {
        moduleUrl: new URL(`${base}/${pacModule}`, location.origin).href,
        request: { kind: 'pac', spec: report.spec, supports: [{ species, reactions }], bound },
      }
      current.postMessage(job)
      pacTimer = setTimeout(() => finish({ status: 'unknown', reason: 'Time budget reached.' }), 30_000)
    } catch (error) {
      stopPac()
      pac = { index, bound, result: { status: 'unknown', reason: String(error) } }
    }
  }
  function cancelPac() {
    stopPac()
    if (pac) pac.result = { status: 'unknown', reason: 'Verification cancelled.' }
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
  {#if analysis}
    <button onclick={() => analysis?.abort()}>{labActive ? 'Stop watching analysis' : 'Cancel analysis'}</button>
  {:else}
    <button class="primary" onclick={start}>Analyze</button>
  {/if}
  {#if activity}<p role="status">{activity}</p>{/if}
  {#if lab}
    {#if !lab.automatic}
      <details>
        <summary>Private lab tools</summary>
        {#if lab.studies.includes(request.kind)}
          <button
            onclick={() =>
              (stage = {
                text: JSON.stringify({ spec, request: currentRequest() }, null, 2),
                kind: request.kind,
              })}>Review study for lab</button
          >
        {/if}
        {#if request.kind === 'steady' && supportsNativeAnalysis(spec, lab, 'polynomial')}
          <button onclick={() => solver('polynomial', undefined, true)}>Review msolve job</button>
        {:else if request.kind === 'cores' && supportsNativeAnalysis(spec, lab, 'discover')}
          <button onclick={() => solver('discover', undefined, true)}>Review Z3 discovery job</button>
        {/if}
      </details>
    {/if}
    <ResearchJobs {lab} {stage} bind:this={jobs} />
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
      {#if pacModule && evidence.cores.length}
        <label>Z3 flux bound <input type="number" min="1" max="100" step="1" bind:value={pacBound} /></label>
      {/if}
      {#each evidence.cores as c, index}
        <h3>{c.species.join(' + ')} · {c.reactions.join(', ')}</h3>
        {#if pacModule}
          <button disabled={!!pacWorker || !validPacBound(pacBound)} onclick={() => verifyPac(c, index)}
            >Verify PAC with Z3</button
          >
          {#if pac?.index === index}
            {#if pacWorker}
              <button onclick={cancelPac}>Cancel Z3 verification</button>
              <p role="status">Checking PAC with Z3…</p>
            {:else if pac.result}
              <div role="status" aria-label="Z3 PAC result">
                <p>Signed integer fluxes, absolute bound {pac.bound}</p>
                {#if pac.result.status === 'witnessFound'}
                  <p>PAC witness verified · minimum production {pac.result.minimumProduction}</p>
                  <p>{Object.entries(pac.result.witness).map(([id, flux]) => `${id} = ${flux}`).join(' · ')}</p>
                {:else if pac.result.status === 'provenUnsatUnderBounds'}
                  <p>No PAC witness exists within this bound for this support.</p>
                {:else}
                  <p>Inconclusive · {pac.result.reason}</p>
                {/if}
              </div>
            {/if}
          {/if}
        {/if}
        <button onclick={() => solver('pac', [c])}>Export PAC request</button><button
          onclick={() => solver('cac', [c])}>Export CAC request</button
        >
        {#if lab?.nativeSolvers.includes('pac')}<button disabled={!!analysis} onclick={() => solver('pac', [c], true)}
            >{lab.automatic ? 'Check PAC with Z3' : 'Review PAC job'}</button
          >{/if}
        {#if lab?.nativeSolvers.includes('cac')}<button disabled={!!analysis} onclick={() => solver('cac', [c], true)}
            >{lab.automatic ? 'Check CAC with Z3' : 'Review CAC job'}</button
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
