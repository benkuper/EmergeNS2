<script lang="ts">
  import { rememberDisclosure } from './workbench-ui.svelte'
  import { base } from '$app/paths'
  import { onDestroy } from 'svelte'
  import type { RunSpec } from '@core/contracts/types'
  import { download } from './tools'
  import ValueTable from './ValueTable.svelte'
  import {
    inIntegerRange,
    type DiscoveryResult,
    type PacSupport,
    type Z3Job,
    type Z3Request,
    type Z3Result,
    type Z3Update,
  } from './z3'

  let {
    module,
    spec,
    candidateSpec,
    candidates,
    gridDenominator = $bindable(1),
    disabled,
  }: {
    module: string
    spec: RunSpec
    candidateSpec?: RunSpec
    candidates: PacSupport[]
    gridDenominator?: number
    disabled: boolean
  } = $props()

  type Evidence = { request: Z3Request; result: Z3Result }
  let fluxBound = $state<number>()
  let concentrationBound = $state<number | undefined>(10)
  let maxSize = $state<number>()
  let limit = $state<number>()
  let selected = $state('')
  let discovery = $state.raw<Evidence>()
  let verification = $state.raw<Evidence>()
  let active = $state.raw<Z3Request>()
  let worker: Worker | undefined
  const validInteger = (value: number | undefined, min = 1): value is number =>
    inIntegerRange(value, min, Number.MAX_SAFE_INTEGER)
  const validFlux = $derived(fluxBound === undefined || validInteger(fluxBound))
  const validDiscovery = $derived(
    validFlux &&
      (maxSize === undefined || validInteger(maxSize, 2)) &&
      (limit === undefined || validInteger(limit)),
  )
  const validGrid = $derived(
    validInteger(concentrationBound) &&
      validInteger(gridDenominator) &&
      Number.isSafeInteger(concentrationBound * gridDenominator),
  )
  const found = $derived(discovery?.result.status === 'discovery' ? discovery.result : undefined)
  const options = $derived([
    ...(found?.cores.map((core, i) => ({
      key: `z3:${i}`,
      core,
      spec: discovery!.request.spec,
      source: 'Z3 discovery',
    })) ?? []),
    ...(candidateSpec
      ? candidates.map((core, i) => ({
          key: `local:${i}`,
          core,
          spec: candidateSpec,
          source: 'Local discovery',
        }))
      : []),
  ])
  const choice = $derived(options.find((item) => item.key === selected) ?? options[0])
  const related = $derived(options.filter((item) => item.source === choice?.source))
  const busy = $derived(!!active || disabled)
  const verificationKind = $derived(
    verification?.request.kind === 'cac'
      ? 'CAC'
      : verification?.request.kind === 'multi-pac'
        ? 'Joint PAC'
        : 'PAC',
  )

  function stop() {
    worker?.terminate()
    worker = undefined
    active = undefined
  }
  onDestroy(stop)

  function finishEarly(request: Z3Request, reason: string) {
    if (request.kind === 'discover') {
      const partial: DiscoveryResult = {
        status: 'discovery',
        cores: found?.cores ?? [],
        completeUnderBounds: false,
        reason,
      }
      discovery = { request, result: partial }
    } else verification = { request, result: { status: 'unknown', reason } }
    stop()
  }

  function run(request: Z3Request) {
    if (busy) return
    if (request.kind === 'discover') discovery = undefined
    verification = undefined
    active = request
    try {
      const current = new Worker(new URL('./z3.worker.ts', import.meta.url), { type: 'module' })
      worker = current
      current.onmessage = ({ data }: MessageEvent<Z3Update>) => {
        if (worker !== current) return
        if (data.result.status === 'unknown') {
          finishEarly(request, data.result.reason)
          return
        }
        const evidence = { request, result: data.result }
        if (request.kind === 'discover') discovery = evidence
        else verification = evidence
        if (data.done) stop()
      }
      current.onerror = () => {
        if (worker === current) finishEarly(request, 'Z3 is unavailable.')
      }
      const job: Z3Job = { moduleUrl: new URL(`${base}/${module}`, location.origin).href, request }
      current.postMessage(job)
    } catch (reason) {
      finishEarly(request, reason instanceof Error ? reason.message : String(reason))
    }
  }

  function discover() {
    if (validDiscovery) run({ kind: 'discover', spec, bound: fluxBound, maxSize, limit })
  }

  function verify(kind: 'pac' | 'multi-pac' | 'cac') {
    if (!choice) return
    const { spec, core } = choice
    const supports = (kind === 'multi-pac' ? related.map((item) => item.core) : [core]).map(
      ({ species, reactions }) => ({ species, reactions }),
    )
    if (kind === 'cac') {
      if (validGrid && concentrationBound !== undefined)
        run({ kind, spec, supports, bound: concentrationBound, gridDenominator })
    } else if (validFlux) run({ kind, spec, supports, bound: fluxBound })
  }

  function exportEvidence(evidence: Evidence) {
    download(`z3-${evidence.request.kind}-evidence.json`, JSON.stringify(evidence, null, 2))
  }
</script>

<section class="data-card" aria-label="Local Z3">
  <header class="data-toolbar">
    <h2>Local Z3</h2>
    <div class="data-actions">
      {#if active}
        <button
          onclick={() =>
            active &&
            finishEarly(
              active,
              active.kind === 'discover' ? 'Discovery cancelled.' : 'Verification cancelled.',
            )}
        >
          {active.kind === 'discover' ? 'Cancel Z3 discovery' : 'Cancel Z3 verification'}
        </button>
      {/if}
      <button class="primary" disabled={busy || !validDiscovery} onclick={discover}>
        Find cores with Z3
      </button>
    </div>
  </header>
  <div class="data-fields">
    <label class="data-field"
      ><span>Z3 flux bound</span><input
        type="number"
        min="1"
        placeholder="Any"
        step="1"
        bind:value={fluxBound}
      /></label
    >
    <label class="data-field"
      ><span>Maximum species plus reactions</span><input
        type="number"
        min="2"
        placeholder="Any"
        step="1"
        bind:value={maxSize}
      /></label
    >
    <label class="data-field"
      ><span>Maximum cores</span><input
        type="number"
        min="1"
        placeholder="All"
        step="1"
        bind:value={limit}
      /></label
    >
  </div>

  {#if active && (active.kind !== 'discover' || !found)}
    <p role="status" class="data-feedback">
      {active.kind === 'discover' ? 'Searching with Z3…' : 'Checking with Z3…'}
    </p>
  {/if}

  {#if discovery?.request.kind === 'discover' && found}
    <div role="status" aria-label="Z3 discovery result" class="data-view">
      <dl class="data-metrics">
        <div>
          <dt>Revision</dt>
          <dd>{discovery.request.spec.model.revision}</dd>
        </div>
        <div>
          <dt>Absolute flux bound</dt>
          <dd>{discovery.request.bound ?? 'Any'}</dd>
        </div>
        <div>
          <dt>Maximum support size</dt>
          <dd>{discovery.request.maxSize ?? 'Any'}</dd>
        </div>
      </dl>
      {#if active?.kind === 'discover'}
        <p>Searching · {found.cores.length} verified</p>
      {:else if found.completeUnderBounds}
        <p>
          {found.cores.length
            ? found.cores.length + ' minimal PAC' + (found.cores.length === 1 ? '' : 's') + ' found'
            : 'No PAC exists'}{discovery.request.bound !== undefined ||
          discovery.request.maxSize !== undefined
            ? ' within these bounds.'
            : ' in this model.'}
        </p>
      {:else}
        <p>Incomplete search · {found.reason}</p>
      {/if}
    </div>
    {#if found.cores.length}
      <div class="data-table" data-scroll>
        <table aria-label="Cores found with Z3">
          <thead
            ><tr
              ><th scope="col">Species</th><th scope="col">Reaction fluxes</th><th
                scope="col"
                class="numeric">Minimum production</th
              ></tr
            ></thead
          >
          <tbody>
            {#each found.cores as core}
              <tr
                ><th scope="row">{core.species.join(' + ')}</th>
                <td
                  >{#each Object.entries(core.witness) as [id, value] (id)}<div>
                      {id} <strong>{value}</strong>
                    </div>{/each}</td
                >
                <td class="numeric">{core.minimumProduction}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
    {#if active?.kind !== 'discover'}
      <button onclick={() => discovery && exportEvidence(discovery)}
        >Download Z3 discovery evidence</button
      >
    {/if}
  {/if}

  {#if choice}
    <div class="data-toolbar">
      <label class="data-field">
        <span>Core for verification</span>
        <select value={choice.key} onchange={(e) => (selected = e.currentTarget.value)}>
          {#each options as option (option.key)}
            <option value={option.key}
              >{option.core.species.join(' + ')} · {option.core.reactions.join(', ')} · {option.source},
              revision {option.spec.model.revision}</option
            >
          {/each}
        </select>
      </label>
      <div class="data-actions">
        <button disabled={busy || !validFlux} onclick={() => verify('pac')}>Verify PAC with Z3</button>
        {#if related.length >= 2}
          <button disabled={busy || !validFlux} onclick={() => verify('multi-pac')}
            >Verify joint PACs with Z3</button
          >
        {/if}
      </div>
    </div>
    <div class="data-fields">
      <label class="data-field"
        ><span>CAC concentration bound · µM</span><input
          type="number"
          min="1"
          step="1"
          bind:value={concentrationBound}
        /></label
      >
      <label class="data-field"
        ><span>CAC grid denominator</span><input
          type="number"
          min="1"
          step="1"
          bind:value={gridDenominator}
        /></label
      >
      <button
        disabled={busy || !validGrid || !!spec.model.pulses.length || !!spec.model.exchanges?.length}
        onclick={() => verify('cac')}>Verify CAC with Z3</button
      >
    </div>
  {/if}

  {#if verification && verification.request.kind !== 'discover' && verification.result.status !== 'discovery'}
    <div class="data-view" role="status" aria-label={'Z3 ' + verificationKind + ' result'}>
      <div class="data-toolbar">
        <h3>{verificationKind} result · revision {verification.request.spec.model.revision}</h3>
        <button onclick={() => verification && exportEvidence(verification)}
          >Download Z3 verification evidence</button
        >
      </div>
      {#if verification.request.kind === 'cac'}
        <p class="data-muted">
          Positive concentrations up to {verification.request.bound} µM on the 1/{verification.request
            .gridDenominator} grid
        </p>
      {:else}
        <p class="data-muted">
          Signed integer fluxes{verification.request.bound === undefined
            ? ''
            : `, absolute bound ${verification.request.bound}`}
        </p>
      {/if}
      {#if verification.result.status === 'witnessFound'}
        <span class="data-status" data-tone="positive"
          >{verificationKind} witness verified · minimum production {verification.result
            .minimumProduction}</span
        >
        {#if 'concentrations' in verification.result}
          <ValueTable
            label="Witness concentrations"
            rowLabel="Species"
            valueLabel="Concentration (µM)"
            rows={Object.entries(verification.result.concentrations)}
          />
          <ValueTable
            label="Witness net fluxes"
            rowLabel="Reaction"
            valueLabel="Net flux"
            rows={Object.entries(verification.result.fluxes)}
          />
        {:else}
          <ValueTable
            label="Witness fluxes"
            rowLabel="Reaction"
            valueLabel="Flux"
            rows={Object.entries(verification.result.witness)}
          />
        {/if}
      {:else if verification.result.status === 'provenUnsatUnderBounds'}
        <p>
          No {verificationKind} witness exists{verification.request.bound === undefined
            ? ''
            : ' within this bound'} for {verification.request.kind === 'multi-pac'
            ? 'these supports'
            : 'this support'}.
        </p>
      {:else}<p>Inconclusive · {verification.result.reason}</p>{/if}
      <details class="data-disclosure" {@attach rememberDisclosure('verified-supports')}>
        <summary>Verified supports</summary>
        <div class="data-disclosure-body">
          <div class="data-table">
            <table aria-label="Verified supports">
              <thead><tr><th scope="col">Species</th><th scope="col">Reactions</th></tr></thead>
              <tbody>
                {#each verification.request.supports as core}
                  <tr
                    ><th scope="row">{core.species.join(' + ')}</th><td>{core.reactions.join(', ')}</td
                    ></tr
                  >
                {/each}
              </tbody>
            </table>
          </div>
        </div>
      </details>
    </div>
  {/if}
</section>
