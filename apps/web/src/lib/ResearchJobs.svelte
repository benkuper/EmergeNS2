<script lang="ts">
  import { del, get, set } from 'idb-keyval'
  import { onMount, onDestroy } from 'svelte'
  import { digest } from '@core/extension-sdk/loader.js'
  import type { LabCapabilities } from './provider'
  import { download } from './tools'

  type Ticket = { id: string; apiBase: string }
  type Review = { text: string; kind: string }
  type Pending = Review & { apiBase: string; key: string }
  type Status = {
    state: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'
    progress: number
    attempt: number
    reason?: string
    sha256?: string
    partial?: { completed: number; total: number; censored: number; histogram: number[] }
  }
  let { lab, stage }: { lab: LabCapabilities; stage: Review | undefined } = $props()
  type Evidence = {
    solverRequest?: { kind: string }
    evidence: {
      status?: string
      variables?: string[]
      roots?: { point: number | number[]; residual: number }[]
      cores?: { species: string[]; reactions: string[]; minimumProduction: number }[]
    }
  }
  let ticket = $state<Ticket>(),
    pending = $state<Pending>(),
    status = $state<Status>(),
    token = $state(''),
    message = $state(''),
    busy = $state(false),
    watchingAutomatically = $state(false),
    evidence = $state<Evidence>(),
    savedBytes: Uint8Array<ArrayBuffer> | undefined
  let controller: AbortController | undefined
  const jobKey = 'research-ticket'
  const submitKey = 'pending-research-submit'

  onMount(() => {
    Promise.all([get<Ticket>(jobKey), get<Pending>(submitKey)])
      .then(([value, submission]) => {
        if (!ticket && value?.apiBase === lab.apiBase && /^[a-zA-Z0-9-]+$/.test(value.id)) ticket = value
        if (!pending && submission?.apiBase === lab.apiBase) pending = submission
      })
      .catch((error) => {
        message = String(error)
      })
  })
  onDestroy(() => controller?.abort())

  let review = $derived(stage ?? (lab.automatic ? undefined : pending))

  async function send(path: string, method: string, signal: AbortSignal, body?: string, key?: string) {
    if (!lab.automatic && !token.trim()) throw Error('Enter your research access token')
    const response = await fetch(lab.apiBase + '/jobs' + path, {
      method,
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      redirect: 'error',
      cache: 'no-store',
      headers: {
        ...(token.trim() ? { Authorization: 'Bearer ' + token.trim() } : {}),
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

  function submit(review: Review, parent?: AbortSignal) {
    // Capture the exact reviewed request before awaiting any storage or network operation.
    const snapshot = review.text
    return execute(async (signal) => {
      const previous = await get<Pending>(submitKey)
      const key =
        previous?.text === snapshot && previous.apiBase === lab.apiBase
          ? previous.key
          : crypto.randomUUID()
      const submission = { text: snapshot, kind: review.kind, apiBase: lab.apiBase, key }
      await set(submitKey, submission)
      pending = submission
      const { id } = await (await send('', 'POST', signal, snapshot, key)).json()
      if (typeof id !== 'string' || !/^[a-zA-Z0-9-]+$/.test(id)) throw Error('Invalid research job ID')
      const next = { id, apiBase: lab.apiBase }
      await set(jobKey, next)
      ticket = next
      await del(submitKey)
      pending = undefined
      status = undefined
      evidence = undefined
      savedBytes = undefined
      return follow(signal, next)
    }, parent)
  }

  export function submitAutomatically(review: Review, signal: AbortSignal) {
    if (busy) throw Error('A lab research job is already being watched')
    return submit(review, signal)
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

<section aria-label="Lab research">
  {#if review || ticket}
    <h3>Lab research</h3>
    {#if !lab.automatic}
      <label
        >Research access token <input
          type="password"
          bind:value={token}
          autocomplete="off"
          disabled={busy}
        /></label
      >
    {/if}
  {/if}
  {#if review && !ticket}
    <details open>
      <summary>Review {review.kind} inputs · retained for {lab.retention} hours</summary>
      <pre aria-label="Research job inputs">{review.text}</pre>
    </details>
    <button class="primary" onclick={() => review && submit(review)} disabled={busy}
      >Submit reviewed research</button
    >
  {/if}
  {#if ticket}
    <p role="status">
      Lab research job {status?.state ?? 'saved'}{status?.reason ? ' · ' + status.reason : ''}
    </p>
    {#if status && !terminal}<progress value={status.progress} aria-label="Lab research progress"
      ></progress>{/if}
    {#if status?.partial}
      <p>
        Attempt {status.attempt} · {status.partial.completed} of {status.partial.total} trials · {status
          .partial.censored} censored
      </p>
      <p>Histogram counts {status.partial.histogram.join(', ')}</p>
    {/if}
    {#if busy && !watchingAutomatically}
      <button onclick={() => controller?.abort()}>Stop watching research</button>
    {:else if !busy}
      <button onclick={reconnect}>Reconnect research job</button>
      {#if !terminal}<button onclick={() => manage('cancel')}>Cancel research job</button>{/if}
      <button onclick={() => manage('delete')} disabled={!!status && !terminal}
        >Delete research job</button
      >
      <button
        onclick={() =>
          execute(async () => {
            await del(jobKey)
            clearTicket()
          })}>Forget research ticket</button
      >
    {/if}
  {/if}
  {#if message}<p role="alert">{message}</p>{/if}
  {#if evidence}
    <details>
      <summary>Verified research evidence · {evidence.evidence?.status ?? 'Complete'}</summary>
      {#if evidence.solverRequest?.kind === 'polynomial'}
        {#each evidence.evidence.roots ?? [] as root}
          <p>
            {[root.point]
              .flat()
              .map((value, i) => (evidence?.evidence.variables?.[i] ?? '') + ' = ' + value)
              .join(' · ')}
            · residual {root.residual.toExponential(3)}
          </p>
        {/each}
      {:else if evidence.solverRequest?.kind === 'discover'}
        {#each evidence.evidence.cores ?? [] as core}
          <p>
            {core.species.join(' + ')} · {core.reactions.join(', ')} · minimum production {core.minimumProduction}
          </p>
        {/each}
      {/if}
      <pre>{JSON.stringify(evidence, null, 2)}</pre>
    </details>
    <button
      onclick={() =>
        savedBytes &&
        download('research-evidence.json', new Blob([savedBytes], { type: 'application/json' }))}
      >Download research evidence</button
    >
  {/if}
</section>

<style>
  section:empty {
    display: none;
  }
  pre {
    max-height: 18rem;
    overflow: auto;
    font-size: 0.8rem;
  }
  progress {
    width: min(100%, 20rem);
  }
</style>
