<script lang="ts">
  import { Download } from '@lucide/svelte'
  import { onMount } from 'svelte'

  interface Release {
    tag: string
    notes: string
    url: string
    automatic: boolean
  }
  type Transfer =
    | { state: 'idle' | 'finished' }
    | { state: 'downloading'; received: number; total: number }
    | { state: 'failed'; message: string }

  let release = $state<Release | null>(null)
  let transfer = $state<Transfer>({ state: 'idle' })
  let starting = $state(false)
  let linkFailed = $state(false)
  let linux = $state(false)
  let dialog: HTMLDialogElement
  let token: string | undefined
  let mounted = false
  let pollTimer: ReturnType<typeof setTimeout> | undefined
  let notes = $derived(release?.notes.split(/^(?=## )/m)
    .filter((section) => !/^## (Downloads|macOS download)\s*$/m.test(section))
    .join('').replace(/^## Changelog\s*$/m, '').trim())

  function request(path: string, method = 'GET') {
    return fetch('/_desktop/update/' + path, {
      method,
      headers: { 'x-emergens-update-token': token ?? '' },
      cache: 'no-store',
    })
  }

  async function poll() {
    try {
      const response = await request('status')
      if (!response.ok) throw new Error()
      transfer = await response.json()
      if (transfer.state !== 'downloading') return
    } catch {
      // The native download can continue while status requests are interrupted.
    }
    if (mounted) pollTimer = setTimeout(poll, 500)
  }

  async function check() {
    if (starting || transfer.state === 'downloading' || dialog?.open) return
    try {
      const response = await request('check')
      if (!response.ok || !mounted) return
      release = await response.json()
      if (release) await poll()
    } catch {
      // An offline launch should leave the Workbench ready to use.
    }
  }

  onMount(() => {
    token = (window as Window & { __EMERGENS_UPDATE_TOKEN__?: string }).__EMERGENS_UPDATE_TOKEN__
    if (!token) return
    linux = navigator.userAgent.includes('Linux')
    mounted = true
    void check()
    const timer = setInterval(check, 60 * 60 * 1000)
    return () => {
      mounted = false
      clearInterval(timer)
      clearTimeout(pollTimer)
    }
  })

  async function install() {
    if (!release || starting) return
    starting = true
    clearTimeout(pollTimer)
    try {
      const response = await request('install/' + release.tag, 'POST')
      if (!response.ok && response.status !== 409) throw new Error()
      transfer = { state: 'downloading', received: 0, total: 0 }
      await poll()
    } catch {
      transfer = { state: 'failed', message: 'The download could not be started.' }
    } finally {
      starting = false
    }
  }

  async function openRelease(event: MouseEvent) {
    event.preventDefault()
    if (!release) return
    try {
      const response = await request('release/' + release.tag, 'POST')
      linkFailed = !response.ok
    } catch {
      linkFailed = true
    }
  }

  function mib(bytes: number) {
    return (bytes / (1024 * 1024)).toFixed(1) + ' MiB'
  }
</script>

<div class="update-slot">
  {#if release}
    <button class="update-button" onclick={() => dialog.showModal()} title={'Update available · ' + release.tag}>
      <Download size={15} aria-hidden="true" />
      <span>Update available</span>
    </button>
  {/if}
</div>

<dialog bind:this={dialog} aria-labelledby="desktop-update-title">
  {#if release}
    <header>
      <h2 id="desktop-update-title">EmergeNS2 {release.tag}</h2>
      <form method="dialog"><button>Close</button></form>
    </header>

    <h3>Changelog</h3>
    {#if notes}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard access to the scrollable changelog) -->
      <div class="notes" role="region" aria-label="Release notes" tabindex="0">{notes}</div>
    {:else}
      <p>No changelog was published for this release.</p>
    {/if}

    {#if transfer.state === 'downloading'}
      {#if transfer.total}
        <progress aria-label="Update download" value={transfer.received} max={transfer.total}></progress>
        <p role="status">
          {transfer.received === transfer.total
            ? 'Verifying download…'
            : `${mib(transfer.received)} of ${mib(transfer.total)} downloaded`}
        </p>
      {:else}
        <progress aria-label="Update download"></progress>
        <p role="status">Starting download…</p>
      {/if}
    {:else if transfer.state === 'finished'}
      <progress aria-label="Update download" value="1" max="1"></progress>
      <p role="status">
        {linux ? 'Update installed. Restart EmergeNS2 to use it.' : 'Download verified and opened. Follow the installer instructions.'}
      </p>
    {:else if transfer.state === 'failed'}
      <p class="error" role="alert">{transfer.message} You can download the update from GitHub.</p>
    {:else if !release.automatic}
      <p>Automatic download is unavailable for this installation. Check GitHub for available downloads.</p>
    {/if}

    <footer>
      <a href={release.url} onclick={openRelease}>View GitHub release</a>
      {#if release.automatic && transfer.state !== 'downloading' && transfer.state !== 'finished'}
        <button class="update-button" disabled={starting} onclick={install}>
          {transfer.state === 'failed' ? 'Retry download' : 'Download update'}
        </button>
      {/if}
    </footer>
    {#if linkFailed}
      <p role="alert">Open this address in your browser</p>
      <input aria-label="GitHub release address" value={release.url} readonly />
    {/if}
  {/if}
</dialog>

<style>
  .update-slot {
    flex: 1;
    display: flex;
    justify-content: center;
  }
  .update-button {
    background: var(--accent-bg);
    border-color: var(--accent);
    color: var(--text);
    white-space: nowrap;
  }
  dialog {
    width: min(540px, calc(100vw - 32px));
    max-height: calc(100dvh - 32px);
    padding: 18px;
    color: var(--text);
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: var(--radius);
  }
  dialog::backdrop {
    background: rgb(0 0 0 / 55%);
  }
  header, footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  footer {
    margin-top: 16px;
  }
  h2 {
    margin: 0;
  }
  h3 {
    margin-bottom: 6px;
  }
  .notes {
    max-height: min(42vh, 360px);
    overflow: auto;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
    padding: 10px;
    background: var(--bg);
    border-radius: var(--radius);
  }
  progress, input {
    width: 100%;
  }
  progress {
    margin-top: 14px;
    accent-color: var(--accent);
  }
  a {
    color: var(--accent);
  }
  .error {
    color: var(--danger);
  }
</style>
