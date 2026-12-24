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
  let ticket = $state<Ticket>(),
    pending = $state<Pending>(),
    status = $state<Status>(),
    token = $state(''),
    message = $state(''),
    busy = $state(false),
    evidence = $state<{ evidence?: { status?: string } }>(),
    savedBytes: Uint8Array<ArrayBuffer> | undefined
  let controller: AbortController | undefined
  const jobKey = 'research-ticket'
  const submitKey = 'pending-research-submit'

  onMount(() => {
    Promise.all([get<Ticket>(jobKey), get<Pending>(submitKey)])
      .then(([value, submission]) => {
        if (value?.apiBase === lab.apiBase && /^[a-zA-Z0-9-]+$/.test(value.id)) ticket = value
        if (submission?.apiBase === lab.apiBase) pending = submission
      })
      .catch((error) => {
        message = String(error)
      })
  })
  onDestroy(() => controller?.abort())

  let review = $derived(stage ?? pending)

  async function send(path: string, method: string, signal: AbortSignal, body?: string, key?: string) {
    if (!token.trim()) throw Error('Enter your research access token')
    const response = await fetch(lab.apiBase + '/jobs' + path, {
      method,
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      redirect: 'error',
      cache: 'no-store',
      headers: {
        Authorization: 'Bearer ' + token.trim(),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(key ? { 'Idempotency-Key': key } : {}),
      },
      body,
    })
    if (!response.ok) throw Error('Lab response ' + response.status + '. Check the token or job status.')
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
        evidence = JSON.parse(new TextDecoder().decode(bytes))
        savedBytes = bytes
        return
      }
      if (current.state === 'failed' || current.state === 'cancelled') return
      await new Promise((resolve) => setTimeout(resolve, 750))
    }
  }

  async function execute(task: (signal: AbortSignal) => Promise<void>) {
    if (busy) return
    busy = true
    message = ''
    controller = new AbortController()
    try {
      await task(controller.signal)
    } catch (error) {
      if (!controller.signal.aborted) message = error instanceof Error ? error.message : String(error)
    } finally {
      busy = false
    }
  }

  function submit(review: Review) {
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
      await follow(signal, next)
    })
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
        ticket = undefined
        status = undefined
      }
    })
  }

  function reconnect() {
    const active = ticket
    if (active) return execute((signal) => follow(signal, active))
  }

  const terminal = $derived(status && ['failed', 'completed', 'cancelled'].includes(status.state))
</script>

<section aria-label="Lab research">
  {#if review || ticket}
    <h3>Lab research</h3>
    <label
      >Research access token <input
        type="password"
        bind:value={token}
        autocomplete="off"
        disabled={busy}
      /></label
    >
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
    {#if busy}
      <button onclick={() => controller?.abort()}>Stop watching research</button>
    {:else}
      <button onclick={reconnect}>Reconnect research job</button>
      {#if !terminal}<button onclick={() => manage('cancel')}>Cancel research job</button>{/if}
      <button onclick={() => manage('delete')} disabled={!!status && !terminal}
        >Delete research job</button
      >
      <button
        onclick={() =>
          execute(async () => {
            await del(jobKey)
            ticket = undefined
            status = undefined
          })}>Forget research ticket</button
      >
    {/if}
  {/if}
  {#if message}<p role="alert">{message}</p>{/if}
  {#if evidence}
    <details>
      <summary>Verified research evidence · {evidence.evidence?.status ?? 'Complete'}</summary>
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
