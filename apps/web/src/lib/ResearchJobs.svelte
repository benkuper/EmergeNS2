<script lang="ts">
  import { Download } from '@lucide/svelte'
  import { del, get, set } from 'idb-keyval'
  import { onMount, onDestroy } from 'svelte'
  import { digest } from '@core/extension-sdk/loader.js'
  import type { LabCapabilities } from './provider'
  import { download } from './tools'
  import { evidenceLabel, reading, residual } from './result-format'
  import EscapeHistogram from './EscapeHistogram.svelte'
  import ValueTable from './ValueTable.svelte'

  type Ticket = { id: string; apiBase: string }
  type Pending = { text: string; apiBase: string; key: string }
  type Status = {
    state: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'
    progress: number
    attempt: number
    reason?: string
    sha256?: string
    partial?: { completed: number; total: number; censored: number; histogram: number[] }
  }
  let { lab }: { lab: LabCapabilities } = $props()
  type Evidence = {
    solverRequest?: { kind: string }
    evidence: {
      status?: string
      variables?: string[]
      roots?: { point: number | number[]; residual: number }[]
      cores?: { species: string[]; reactions: string[]; minimumProduction: number }[]
      witness?: Record<string, number | string>
    }
  }
  let ticket = $state<Ticket>(),
    status = $state<Status>(),
    message = $state(''),
    busy = $state(false),
    watchingAutomatically = $state(false),
    evidence = $state<Evidence>(),
    savedBytes: Uint8Array<ArrayBuffer> | undefined
  let controller: AbortController | undefined
  const jobKey = 'research-ticket'
  const submitKey = 'pending-research-submit'

  onMount(() => {
    get<Ticket>(jobKey)
      .then((value) => {
        if (!ticket && value?.apiBase === lab.apiBase && /^[a-zA-Z0-9-]+$/.test(value.id)) ticket = value
      })
      .catch((error) => {
        message = String(error)
      })
  })
  onDestroy(() => controller?.abort())

  async function send(path: string, method: string, signal: AbortSignal, body?: string, key?: string) {
    const response = await fetch(lab.apiBase + '/jobs' + path, {
      method,
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      redirect: 'error',
      cache: 'no-store',
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(key ? { 'Idempotency-Key': key } : {}),
      },
      body,
    })
    if (!response.ok) throw Error('Lab research request failed (' + response.status + ').')
    return response
  }

  async function follow(signal: AbortSignal, active: Ticket) {
    const path = '/' + active.id
    for (;;) {
      signal.throwIfAborted()
      const current: Status = await (await send(path, 'GET', signal)).json()
      status = current
      if (current.state === 'completed') {
        const response = await send(path + '/chunks/evidence', 'GET', signal)
        const bytes = new Uint8Array(await response.arrayBuffer())
        if (
          !current.sha256 ||
          bytes.length > 6 * 1024 * 1024 ||
          (await digest(bytes)) !== current.sha256
        )
          throw Error('Research evidence checksum mismatch')
        signal.throwIfAborted()
        const document = JSON.parse(new TextDecoder().decode(bytes))
        if (!document?.evidence || typeof document.evidence !== 'object')
          throw Error('Invalid research evidence')
        evidence = document
        savedBytes = bytes
        return evidence
      }
      if (current.state === 'failed' || current.state === 'cancelled')
        throw Error(current.reason ?? 'Lab research ' + current.state)
      await new Promise((resolve) => setTimeout(resolve, 750))
    }
  }

  async function execute<T>(task: (signal: AbortSignal) => Promise<T>, parent?: AbortSignal) {
    if (busy) return
    busy = true
    watchingAutomatically = !!parent
    message = ''
    const active = new AbortController()
    controller = active
    const signal = parent ? AbortSignal.any([active.signal, parent]) : active.signal
    try {
      return await task(signal)
    } catch (error) {
      if (!signal.aborted) {
        if (parent) throw error
        message = error instanceof Error ? error.message : String(error)
      }
    } finally {
      busy = false
      watchingAutomatically = false
    }
  }

  export function submitJob(payload: unknown, parent: AbortSignal) {
    if (busy) throw Error('A lab research job is already being watched')
    const snapshot = JSON.stringify(payload, null, 2)
    return execute(async (signal) => {
      const previous = await get<Pending>(submitKey)
      const key =
        previous?.text === snapshot && previous.apiBase === lab.apiBase
          ? previous.key
          : crypto.randomUUID()
      await set(submitKey, { text: snapshot, apiBase: lab.apiBase, key })
      const { id } = await (await send('', 'POST', signal, snapshot, key)).json()
      if (typeof id !== 'string' || !/^[a-zA-Z0-9-]+$/.test(id)) throw Error('Invalid research job ID')
      const next = { id, apiBase: lab.apiBase }
      await set(jobKey, next)
      ticket = next
      await del(submitKey)
      status = undefined
      evidence = undefined
      savedBytes = undefined
      return follow(signal, next)
    }, parent)
  }

  function manage(action: 'cancel' | 'delete') {
    const active = ticket
    if (!active) return
    return execute(async (signal) => {
      const path = '/' + active.id
      if (action === 'cancel') {
        await send(path + '/cancel', 'POST', signal)
        await follow(signal, active)
      } else {
        await send(path, 'DELETE', signal)
        await del(jobKey)
        clearTicket()
      }
    })
  }

  function reconnect() {
    const active = ticket
    if (active) return execute((signal) => follow(signal, active))
  }

  function clearTicket() {
    ticket = undefined
    status = undefined
    evidence = undefined
    savedBytes = undefined
  }

  const terminal = $derived(status && ['failed', 'completed', 'cancelled'].includes(status.state))
</script>

<section class="data-card" aria-label="Lab research">
  {#if ticket}
    <header class="data-toolbar">
      <h2>Lab research job</h2>
      <span
        class="data-status"
        role="status"
        aria-label="Research job status"
        data-tone={status?.state === 'completed'
          ? 'positive'
          : status?.state === 'failed'
            ? 'caution'
            : undefined}
      >
        {status ? status.state[0].toUpperCase() + status.state.slice(1) : 'Saved'}
      </span>
    </header>
    {#if status?.reason}<p class="data-muted">{status.reason}</p>{/if}
    {#if status && !terminal}
      <progress value={status.progress} aria-label="Lab research progress"></progress>
    {/if}
    {#if status?.partial}
      <dl class="data-metrics">
        <div>
          <dt>Attempt</dt>
          <dd>{status.attempt}</dd>
        </div>
        <div>
          <dt>Trials completed</dt>
          <dd>{status.partial.completed} / {status.partial.total}</dd>
        </div>
        <div>
          <dt>Censored</dt>
          <dd>{status.partial.censored}</dd>
        </div>
      </dl>
      <EscapeHistogram counts={status.partial.histogram} />
    {/if}
    {#if busy && !watchingAutomatically}
      <button onclick={() => controller?.abort()}>Stop watching research</button>
    {:else if !busy}
      <div class="data-actions">
        <button onclick={reconnect}>Reconnect research job</button>
        {#if !terminal}<button onclick={() => manage('cancel')}>Cancel research job</button>{/if}
        <button class="danger" onclick={() => manage('delete')} disabled={!!status && !terminal}
          >Delete research job</button
        >
        <button
          onclick={() =>
            execute(async () => {
              await del(jobKey)
              clearTicket()
            })}>Forget research ticket</button
        >
      </div>
    {/if}
  {/if}
  {#if message}<p role="alert" class="data-feedback">{message}</p>{/if}
  {#if evidence}
    <div class="data-toolbar">
      <h3>Verified research evidence</h3>
      <span
        class="data-status"
        data-tone={evidence.evidence.status === 'witnessFound' ? 'positive' : undefined}
      >
        {evidenceLabel(evidence.evidence.status)}
      </span>
      <button
        onclick={() =>
          savedBytes &&
          download('research-evidence.json', new Blob([savedBytes], { type: 'application/json' }))}
        ><Download />Download research evidence</button
      >
    </div>
    {#if evidence.solverRequest?.kind === 'polynomial' && evidence.evidence.roots?.length}
      <details class="data-disclosure">
        <summary>Polynomial roots</summary>
        <div class="data-disclosure-body">
          <div class="data-table" data-scroll>
            <table aria-label="Verified polynomial roots">
              <thead
                ><tr
                  ><th scope="col">Root</th><th scope="col">Species</th><th scope="col" class="numeric"
                    >Concentration (µM)</th
                  ><th scope="col" class="numeric">Residual</th></tr
                ></thead
              >
              <tbody>
                {#each evidence.evidence.roots as root, rootIndex}
                  {#each [root.point].flat() as value, i}
                    <tr
                      ><th scope="row">{rootIndex + 1}</th><td
                        >{evidence.evidence.variables?.[i] ?? i + 1}</td
                      >
                      <td class="numeric" title={String(value)}>{reading(value)}</td><td class="numeric"
                        >{residual(root.residual)}</td
                      >
                    </tr>
                  {/each}
                {/each}
              </tbody>
            </table>
          </div>
        </div>
      </details>
    {:else if evidence.solverRequest?.kind === 'discover' && evidence.evidence.cores?.length}
      <details class="data-disclosure">
        <summary>Discovered cores</summary>
        <div class="data-disclosure-body">
          <div class="data-table" data-scroll>
            <table aria-label="Verified cores">
              <thead
                ><tr
                  ><th scope="col">Species</th><th scope="col">Reactions</th><th
                    scope="col"
                    class="numeric">Minimum production</th
                  ></tr
                ></thead
              >
              <tbody>
                {#each evidence.evidence.cores as core}
                  <tr
                    ><th scope="row">{core.species.join(' + ')}</th><td>{core.reactions.join(', ')}</td
                    ><td class="numeric">{reading(core.minimumProduction)}</td></tr
                  >
                {/each}
              </tbody>
            </table>
          </div>
        </div>
      </details>
    {:else if evidence.evidence.witness && !Array.isArray(evidence.evidence.witness)}
      <ValueTable
        label="Verified fluxes"
        rowLabel="Reaction"
        valueLabel="Flux"
        rows={Object.entries(evidence.evidence.witness)}
      />
    {/if}
    <details class="data-disclosure">
      <summary>Raw evidence</summary>
      <div class="data-disclosure-body"><pre>{JSON.stringify(evidence, null, 2)}</pre></div>
    </details>
  {/if}
</section>
