<script lang="ts">
  import { Download, Play, Square } from '@lucide/svelte'
  import type { RunSpec } from '@core/contracts/types'
  import { onDestroy, tick } from 'svelte'
  import { download } from './tools'
  import type { PacSupport } from './z3'
  import { escapeAnalysisLimitSeconds, maxEscapeTrials, type EscapeProgress } from './escape-ensemble'
  import { localAnalysisLimitSeconds, supportsNativeAnalysis, type LabCapabilities } from './provider'
  import ResearchJobs from './ResearchJobs.svelte'
  import SteadyResults from './SteadyResults.svelte'
  import CoreResults from './CoreResults.svelte'
  import EscapeHistogram from './EscapeHistogram.svelte'
  import TracePlot from './TracePlot.svelte'
  import { evidenceLabel, reading, residual } from './result-format'
  import LocalZ3 from './LocalZ3.svelte'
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
  const z3Module: string | undefined = import.meta.env.VITE_LOCAL_Z3_MODULE
  let escapeProgress = $state.raw<EscapeProgress>()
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
  const resultTitle = $derived(
    evidence?.roots
      ? 'Steady-state results'
      : evidence?.cores
        ? 'Core discovery'
        : evidence?.trials
          ? 'Escape ensemble'
          : 'Path result',
  )
  let submittedModel = $state('')
  const canRestart = $derived(submittedModel === JSON.stringify(spec.model))
  onDestroy(() => analysis?.abort())

  function analyzeLocally(
    input: RunSpec,
    recipe: ReturnType<typeof currentRequest>,
    signal: AbortSignal,
  ) {
    const worker = new Worker(new URL('./research.worker.ts', import.meta.url), { type: 'module' })
    let timer: ReturnType<typeof setTimeout>
    let abort: () => void
    return new Promise((resolve, reject) => {
      abort = () => reject(signal.reason)
      signal.addEventListener('abort', abort, { once: true })
      signal.throwIfAborted()
      worker.onmessage = ({ data }) => {
        if (data.error) reject(Error(data.error))
        else if (data.progress) escapeProgress = data.progress
        else resolve(data.out)
      }
      worker.onerror = () => reject(Error('Analysis unavailable'))
      timer = setTimeout(
        () => reject(Error('Time budget reached. Inconclusive.')),
        (recipe.kind === 'escape' ? escapeAnalysisLimitSeconds : localAnalysisLimitSeconds) * 1000,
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
    escapeProgress = undefined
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
      if (available) {
        await tick()
        const native =
          recipe.kind === 'steady' ? 'polynomial' : recipe.kind === 'cores' ? 'discover' : ''
        if (native && supportsNativeAnalysis(input, available, native)) {
          labActive = true
          activity = native === 'polynomial' ? 'Searching with msolve…' : 'Searching with Z3…'
          try {
            const result = await jobs?.submitJob(
              { solver: solverPayload(native, input) },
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
            const result = await jobs?.submitJob(
              { spec: input, request: recipe },
              AbortSignal.any([signal, AbortSignal.timeout(150_000)]),
            )
            signal.throwIfAborted()
            if (result) {
              report = result
              activity = fallback
                ? 'Lab study completed after the native solver search.'
                : 'Lab study completed.'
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
  function solver(kind: string, cores?: any[]) {
    const payload = solverPayload(kind, report?.spec ?? spec, cores)
    download(kind + '-request.json', JSON.stringify(payload, null, 2))
  }
  async function submitSolver(kind: 'pac' | 'cac', core: PacSupport) {
    if (analysis || !jobs) return
    const active = new AbortController()
    analysis = active
    labActive = true
    activity = 'Checking with Z3…'
    error = ''
    try {
      await jobs.submitJob({ solver: solverPayload(kind, report.spec, [core]) }, active.signal)
      activity = active.signal.aborted ? '' : 'Z3 check completed.'
    } catch (reason) {
      error = reason instanceof Error ? reason.message : String(reason)
      activity = ''
    } finally {
      analysis = undefined
      labActive = false
    }
  }
</script>

<div class="data-view">
  <section class="data-card" aria-label="Analysis setup">
    <div class="data-toolbar analysis-toolbar">
      <label class="data-field">
        <span>Analysis method</span>
        <select bind:value={request.kind}>
          <option value="steady">Steady states</option>
          <option value="cores">Autocatalytic cores</option>
          <option value="escape">First escape ensemble</option>
          <option value="path">NEP path</option>
        </select>
      </label>
      <button class={{ primary: !analysis }} onclick={analysis ? () => analysis?.abort() : start}>
        {#if analysis}
          <Square />{labActive ? 'Stop watching analysis' : 'Cancel analysis'}
        {:else}
          <Play />Analyze
        {/if}
      </button>
    </div>
    {#if request.kind === 'escape'}
      <p class="data-muted">Each trial records the first sample that meets the boundary condition.</p>
      <div class="data-fields">
        <label
          >Boundary species
          <select
            value={request.speciesId || spec.model.species[0].id}
            onchange={(e) => (request.speciesId = e.currentTarget.value)}
          >
            {#each spec.model.species as species}<option value={species.id}>{species.name}</option
              >{/each}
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
        <label
          >Trials<input
            type="number"
            min="1"
            max={maxEscapeTrials}
            step="1"
            bind:value={request.trials}
          /></label
        >
        <label>Histogram bins<input type="number" min="1" max="128" bind:value={request.bins} /></label>
      </div>
    {:else if request.kind === 'path'}
      <p class="data-muted">
        Set the initial concentrations to a stable root. The endpoint must have one unstable direction
        and preserve conserved totals.
      </p>
      {#if spec.model.species.length === 1}
        <label class="data-field"
          >Unstable endpoint · µM<input type="number" min="0" bind:value={request.endpoint} /></label
        >
      {:else}
        <div class="data-table" data-scroll>
          <table aria-label="Endpoint concentrations">
            <thead><tr><th scope="col">Species</th><th scope="col">Endpoint (µM)</th></tr></thead>
            <tbody>
              {#each spec.model.species as species (species.id)}
                <tr
                  ><th scope="row">{species.id}</th><td>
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
                  </td></tr
                >
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
      <div class="data-fields">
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
      </div>
    {:else if request.kind === 'cores'}
      <p class="data-muted">
        The numerical search covers up to 8 species and reactions, supports up to 4 × 4, and absolute
        integer flows 1–4.
      </p>
    {:else}
      <p class="data-muted">
        Find steady-state concentrations and inspect their stability. The numerical search may miss
        roots.
      </p>
    {/if}
    {#if activity}<p role="status" class="data-feedback">{activity}</p>{/if}
    {#if error}<p role="alert" class="data-feedback">{error}</p>{/if}
  </section>
  {#if request.kind === 'escape' && escapeProgress && !evidence?.trials}
    <section class="data-card" role="status" aria-label="Escape ensemble progress">
      <h2>{analysis ? 'Escape ensemble in progress' : 'Partial escape results'}</h2>
      <dl class="data-metrics">
        <div>
          <dt>Trials completed</dt>
          <dd>{escapeProgress.completed} / {escapeProgress.total}</dd>
        </div>
        <div>
          <dt>Censored</dt>
          <dd>{escapeProgress.censored}</dd>
        </div>
      </dl>
      {#if analysis}<progress
          aria-label="Escape trials completed"
          value={escapeProgress.completed}
          max={escapeProgress.total}
        ></progress>{/if}
      <EscapeHistogram counts={escapeProgress.histogram} duration={escapeProgress.horizon} />
    </section>
  {/if}
  {#if evidence}
    <section class="data-card" aria-label={resultTitle}>
      <header class="data-toolbar">
        <div>
          <h2>{resultTitle}</h2>
          <p class="data-muted">Model revision {report.spec.model.revision}</p>
        </div>
        <div class="data-actions">
          <span
            class="data-status"
            data-tone={evidence.status === 'witnessFound' || evidence.converged ? 'positive' : undefined}
          >
            {evidence.path
              ? evidence.converged
                ? 'Converged'
                : 'Unresolved'
              : evidenceLabel(evidence.status)}
          </span>
          <button onclick={() => download('evidence.json', JSON.stringify(report, null, 2))}
            ><Download />Download evidence</button
          >
        </div>
      </header>
      {#if evidence.roots}
        <SteadyResults {evidence} species={report.spec.model.species} {canRestart} {restart} />
        {#if report.spec.model.species.filter((item: RunSpec['model']['species'][number]) => !item.fixed).length === 1}
          <details class="data-disclosure">
            <summary>Solver exports</summary>
            <div class="data-disclosure-body">
              <button onclick={() => solver('polynomial')}>Export msolve request</button>
            </div>
          </details>
        {/if}
      {:else if evidence.cores}
        <CoreResults
          {evidence}
          species={report.spec.model.species}
          {canRestart}
          {restart}
          nativeSolvers={lab?.nativeSolvers ?? []}
          disabled={!!analysis}
          {submitSolver}
          exportSolver={solver}
          showGridInput={!z3Module || request.kind !== 'cores'}
          bind:gridDenominator
        />
      {:else if evidence.trials}
        <dl class="data-metrics">
          <div>
            <dt>Trials</dt>
            <dd>{evidence.trials.length}</dd>
          </div>
          <div>
            <dt>Escaped</dt>
            <dd>{evidence.trials.length - evidence.censored}</dd>
          </div>
          <div>
            <dt>Censored</dt>
            <dd>{evidence.censored}</dd>
          </div>
        </dl>
        <EscapeHistogram
          counts={evidence.histogram}
          duration={evidence.horizon ?? report.spec.duration}
        />
        <details class="data-disclosure">
          <summary>Trial results</summary>
          <div class="data-disclosure-body">
            {#if evidence.trials.length > 100}<p class="data-muted">
                First 100 trials. Download evidence for the full set.
              </p>{/if}
            <div class="data-table" data-scroll>
              <table aria-label="Escape trial results">
                <thead
                  ><tr><th scope="col">Seed</th><th scope="col" class="numeric">Escape time (s)</th></tr
                  ></thead
                >
                <tbody>
                  {#each evidence.trials.slice(0, 100) as trial}
                    <tr
                      ><th scope="row">{trial.seed}</th><td class="numeric"
                        >{trial.time == null ? 'Censored' : reading(trial.time)}</td
                      ></tr
                    >
                  {/each}
                </tbody>
              </table>
            </div>
          </div>
        </details>
      {:else if evidence.path}
        <dl class="data-metrics">
          <div>
            <dt>Residual</dt>
            <dd>{residual(evidence.residual)}</dd>
          </div>
          <div>
            <dt>Action</dt>
            <dd>{reading(evidence.history.at(-1))}</dd>
          </div>
          {#if evidence.variables}
            <div>
              <dt>Dynamic rank</dt>
              <dd>{evidence.rank}</dd>
            </div>
            <div>
              <dt>Compatibility residual</dt>
              <dd>{residual(evidence.compatibilityError)}</dd>
            </div>
          {/if}
        </dl>
        {#if evidence.variables}
          <label class="data-field">
            <span>Path series</span>
            <select bind:value={pathSeries}>
              {#each evidence.variables as id, i}<option value={i}>{id}</option>{/each}
            </select>
          </label>
        {/if}
        <figure aria-label="Candidate path">
          <TracePlot
            data={[
              evidence.path.map((_: unknown, i: number) => i / Math.max(1, evidence.path.length - 1)),
              evidence.variables
                ? evidence.path.map((point: number[]) => point[pathSeries])
                : evidence.path,
            ]}
            series={[
              {
                label: evidence.variables?.[pathSeries] ?? report.spec.model.species[0].name,
                stroke: '#89b8da',
              },
            ]}
            xLabel="Path position"
            label="Concentration (µM)"
            height={210}
          />
        </figure>
      {/if}
    </section>
  {/if}
  {#if request.kind === 'cores' && z3Module}
    <LocalZ3
      module={z3Module}
      {spec}
      candidateSpec={evidence?.cores ? report.spec : undefined}
      candidates={evidence?.cores ?? []}
      bind:gridDenominator
      disabled={!!analysis}
    />
  {/if}
  {#if lab}<ResearchJobs {lab} bind:this={jobs} />{/if}
</div>
