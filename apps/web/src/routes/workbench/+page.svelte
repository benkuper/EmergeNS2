<script lang="ts">
  import { compileFeed } from '@core/extension-sdk/feed'
  import type { Pulse } from '@core/contracts/types'
  let proposedFeed = $state.raw<Pulse>(),
    feedRevision = $state(0)
  import Research from '$lib/Research.svelte'
  import Studies from '$lib/Studies.svelte'
  import Inspect from '$lib/Inspect.svelte'
  import Graph from '$lib/Graph.svelte'
  import { archive, restore, csv } from '@core/workbench/storage'
  import { inspect } from '@core/extension-sdk/loader.js'
  import { compose, barrierFromRate } from '@core/workbench/composition'
  import { generate, fromBarrier } from '@core/workbench/generate'
  import { onMount } from 'svelte'
  import { base } from '$app/paths'
  import {
    Play,
    Undo2,
    Download,
    FolderOpen,
    PanelLeft,
    PanelRight,
    Network,
    Plus,
    Trash2,
    Pause,
    Square,
    FlaskConical,
  } from '@lucide/svelte'
  import { persist, recover, checkSpace } from '$lib/draft'
  import { get, set } from 'idb-keyval'
  import type { RunSpec, ResultManifest } from '@core/contracts/types'
  import { example, Journal, apply, species, projection, estimate, type Proposal } from '@core/workbench'
  import { guest } from '@core/extension-host'
  import template from '../../../../../design-kit/examples/double-selection.mjs?raw'
  import { builtin, invoke, download } from '$lib/tools'
  import { submit, poll, request, type Ticket } from '$lib/remote'
  import { discover, start } from '$lib/provider'
  import Plot from '$lib/Plot.svelte'
  import './style.css'
  let openInput: HTMLInputElement
  let checkpoint = $state<string>()
  let journal = new Journal()
  let spec = $state.raw<RunSpec>(example)
  let model = $derived(spec.model)
  let selected = $state(['A']),
    tab = $state('Model'),
    left = $state(true),
    right = $state(true)
  let message = $state(''),
    ready = $state(false),
    saved = $state(false)
  let runs = $state.raw<ResultManifest[]>([]),
    index = $state(0),
    result = $derived(runs[index])
  let job = $state.raw<ReturnType<typeof start>>(),
    progress = $state(0),
    paused = $state(false),
    busy = $state(false)
  let script = $state(template),
    pending = $state.raw<Proposal>(),
    monitor = $state({ speciesId: 'B', level: 5 }),
    metric = $state('')
  let ticket = $state.raw<Ticket>(),
    recommend = $state(false)
  async function manage(action: string) {
    if (!ticket || !lab) return
    try {
      await request(lab.apiBase, token, '/' + ticket.id + action, action ? 'POST' : 'DELETE')
      if (!action) {
        ticket = undefined
        await set('ticket', null)
      }
    } catch (e) {
      fail(e)
    }
  }
  let lab = $state.raw<Awaited<ReturnType<typeof discover>>>(null),
    remote = $state(false),
    token = $state('')
  let batch = $state(false)
  let secondInitial = $state(5)
  let submission = $derived.by(() => {
    if (!batch || !lab || lab.batch < 2) return spec
    const second = structuredClone(spec)
    second.model.species[0].initial = secondInitial
    second.seed = String(BigInt(spec.seed) + 1n)
    return [spec, second]
  })
  let pack = $state.raw(builtin),
    candidate = $state.raw<Awaited<ReturnType<typeof inspect>>>()
  let lock = $state.raw<{ id: string; version: string; digest: string } | null>(null)
  let installed = $state.raw<typeof candidate>(),
    safe = $state(false),
    offline = $state(false)
  let generator = $state('chain-1'),
    levels = $state(4),
    limitA = $state(3),
    limitB = $state(3),
    requireReachable = $state(true)
  let savedScript = $state(''),
    unknownFields = $state.raw<Record<string, unknown>>({})
  let count = $state(6),
    density = $state(0.2),
    seed = $state('42'),
    barrier = $state(2),
    temperature = $state(298),
    rateIndex = $state(0)
  let feedAmount = $state(1),
    feedStep = $state(1)
  let graph = $state(false),
    columns = $state<string[]>([])
  function activate(data: typeof candidate) {
    installed = data
    pack = data ?? builtin
  }
  async function install() {
    if (!candidate || safe) return
    try {
      await set('installed', candidate)
      activate(candidate)
      lock = { id: candidate.manifest.id, version: candidate.manifest.version, digest: candidate.digest }
      candidate = undefined
      message = ''
    } catch (e) {
      fail(e)
    }
  }
  function choose(id: string) {
    if (model.species.some((s) => s.id === id)) selected = [id]
    document.getElementById('edit-' + id)?.focus()
  }
  async function openFile(input: HTMLInputElement) {
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    try {
      if (file.size > 64 * 1024 * 1024) throw Error('Project exceeds 64 MiB')
      if (file.name.endsWith('.emergens')) {
        const saved = await restore(new Uint8Array(await file.arrayBuffer()))
        load(saved.project)
        runs = saved.runs
        columns = runs[0]?.spec.model.species.map((s) => s.id) ?? []
      } else load(JSON.parse(await file.text()))
    } catch (e) {
      fail(e)
    }
  }
  async function cacheApp() {
    try {
      await navigator.serviceWorker.register(base + '/service-worker.js')
      await navigator.serviceWorker.ready
      offline = true
    } catch (e) {
      fail(e)
    }
  }
  function generateModel() {
    try {
      const next =
        generator === 'chain-1'
          ? generate(seed, count, density)
          : compose({
              version: 'composition-1',
              seed,
              levels,
              density,
              limitA,
              limitB,
              requireReachable,
            })
      edit((s) => {
        s.model = next.model
        s.seed = seed
      })
      selected = [next.model.species[0].id]
      monitor.speciesId = selected[0]
    } catch (e) {
      fail(e)
    }
  }
  let canUndo = $state(false),
    draftWritable = $state(true)
  function fail(e: unknown) {
    message = String(e)
  }
  function load(p: any) {
    if (p?.version !== 1) throw Error('Unsupported project format')
    if (!p.model && !p.spec) throw Error('Missing model')
    const next = new Journal(p.model ? p : p.spec)
    if (p.physics?.length) throw Error('Missing physics provider. Cannot load this model.')
    unknownFields = Object.fromEntries(Object.entries(p).filter(([k]) => k.includes('.')))
    if (p.generator && ['composition-1', 'chain-1'].includes(p.generator.version)) {
      const g = p.generator
      generator = g.version
      levels = g.levels
      limitA = g.limitA
      limitB = g.limitB
      requireReachable = g.requireReachable
      density = g.density
      seed = g.seed
      count = g.count
    }
    index = 0
    lock = p.lock ?? null
    if (lock && lock.digest !== installed?.digest)
      message =
        'Missing extension ' +
        lock.id +
        ' · ' +
        lock.version +
        '. Install the matching ZIP to restore it.'
    if (p.monitor && typeof p.monitor.speciesId === 'string' && Number.isFinite(p.monitor.level))
      monitor = p.monitor
    else monitor = { speciesId: next.spec.model.species[0].id, level: 1 }
    draftWritable = true
    proposedFeed = undefined
    journal = next
    spec = next.spec
    selected = [spec.model.species[0].id]
    pending = undefined
    runs = []
    canUndo = false
    metric = ''
    tab = 'Model'
  }
  onMount(() => {
    get('command')
      .then((s) => (savedScript = s ?? ''))
      .catch(fail)
    get('ticket')
      .then((t) => (ticket = t))
      .catch(fail)
    get('checkpoint')
      .then((v) => (checkpoint = v))
      .catch(fail)
    safe = location.search.includes('safe')
    offline = !!navigator.serviceWorker?.controller
    Promise.all([recover(), get('installed')])
      .then(([p, ext]) => {
        if (ext && !safe) activate(ext)
        if (p) {
          load(p)
          runs = p.runs ?? []
          columns = runs[0]?.spec.model.species.map((s: { id: string }) => s.id) ?? []
        }
      })
      .catch((e) => {
        draftWritable = false
        fail(e)
      })
      .finally(() => (ready = true))
    discover(base)
      .then((value) => (lab = value))
      .catch(() => (message = 'Lab unavailable. Local execution is ready.'))
    return () => job?.cancel()
  })
  const project = $derived({
    ...unknownFields,
    version: 1,
    spec,
    monitor,
    lock,
    generator: { version: generator, levels, limitA, limitB, requireReachable, density, seed, count },
  })
  $effect(() => {
    if (ready && draftWritable) {
      saved = false
      persist($state.snapshot(project), runs)
        .then(() => (saved = true))
        .catch(fail)
    }
  })
  function edit(change: (draft: RunSpec) => void) {
    try {
      spec = journal.edit(change)
      canUndo = true
      pending = undefined
      proposedFeed = undefined
      message = ''
      metric = ''
    } catch (e) {
      fail(e)
      spec = structuredClone(journal.spec)
    }
  }
  function undo() {
    spec = journal.undo()
    canUndo = !!journal.history.length
    pending = undefined
    metric = ''
    message = ''
  }
  function addSpecies() {
    let i = model.species.length + 1
    while (model.species.some((s) => s.id === 'S' + i)) i++
    edit((s) => s.model.species.push(species('S' + i)))
  }
  function addReaction() {
    let i = model.reactions.length + 1
    while (model.reactions.some((r) => r.id === 'r' + i)) i++
    edit((s) =>
      s.model.reactions.push({
        id: 'r' + i,
        left: [model.species[0].id],
        right: model.species[1] ? [model.species[1].id] : [],
        rate: 0.1,
        reverse: 0,
      }),
    )
  }
  function side(value: string) {
    return value
      .split('+')
      .map((x) => x.trim())
      .filter(Boolean)
  }
  async function localBatch(inputs: RunSpec[]) {
    if (busy) return
    busy = true
    message = ''
    paused = false
    try {
      for (const input of inputs) {
        job = start(input, (p) => (progress = p))
        const out = await job.result
        runs = [out, ...runs].slice(0, 12)
      }
      columns = runs[0].spec.model.species.map((s) => s.id)
      index = 0
      tab = 'Results'
    } catch (e) {
      fail(e)
    } finally {
      busy = false
      job = undefined
    }
  }
  async function run(resume?: string, reconnect = false) {
    message = ''
    progress = 0
    paused = false
    busy = true
    metric = ''
    try {
      let out: ResultManifest
      if (remote && lab) {
        if (!reconnect) {
          if (ticket) throw Error('Delete or detach the previous job before submitting')
          if (!lab.methods.includes(spec.method)) throw Error('Method unavailable on this lab')
          ticket = await submit(lab.apiBase, token, submission)
        }
        const outputs = await poll(lab.apiBase, token, ticket!, (p) => (progress = p))
        out = outputs[0]
        runs = [
          ...outputs.slice(1),
          ...runs.filter(
            (r) =>
              !outputs.some(
                (o) =>
                  o.digest &&
                  r.digest === o.digest &&
                  r.provider === o.provider &&
                  r.engine === o.engine,
              ),
          ),
        ]
      } else {
        const frozen = spec
        await checkSpace(estimate(frozen).bytes)
        job = start(
          resume ? JSON.parse(resume).out.spec : frozen,
          (p) => (progress = p),
          (text) => {
            checkpoint = text
            set('checkpoint', text).catch(fail)
          },
          resume,
        )
        out = await job.result
      }
      columns = out.spec.model.species.map((s) => s.id)
      runs = [out, ...runs].slice(0, 12)
      index = 0
      tab = 'Results'
      progress = 1
    } catch (e) {
      fail(e)
    } finally {
      busy = false
      job = undefined
    }
  }
  async function tool(id: string, text?: string) {
    pending = undefined
    proposedFeed = undefined
    message = ''
    metric = ''
    const snapshot = spec,
      selection = selected.join(',')
    try {
      const out =
        id === 'script'
          ? await guest(script, { model: projection(model), selectedIds: [...selected] })
          : await invoke(pack, id, model, [...selected], $state.snapshot(monitor), result, text)
      if (spec !== snapshot || selection !== selected.join(','))
        throw Error('Selection changed. Try again.')
      if (id === 'script' && out?.kind === 'core.feed.v1') {
        proposedFeed = compileFeed(model, out)
        feedRevision = model.revision
      } else if (id !== 'script' && out.kind === 'download') download('starting.levels.tsv', out.text)
      else if (id !== 'script' && out.kind === 'metric')
        metric = out.label + ' · ' + (out.value === null ? 'Not observed' : out.value + ' s')
      else {
        apply(structuredClone(model), out, ['changes.propose'])
        pending = out
      }
    } catch (e) {
      fail(e)
    }
  }
  function read(event: Event, handler: (contents: string) => void) {
    const input = event.currentTarget as HTMLInputElement,
      file = input.files?.[0]
    input.value = ''
    if (!file) return
    if (file.size > 4194304) {
      message = 'File exceeds 4 MiB'
      return
    }
    file.text().then(handler).catch(fail)
  }
</script>

<header>
  <a href="{base}/" class="brand"><Network size={24} />EmergeNS</a><span class="divider"></span><strong
    >Reaction network</strong
  >
  <small>{saved ? 'Saved locally' : 'Local draft'}</small>
  <div class="grow"></div>
  <button disabled={!canUndo} onclick={undo}><Undo2 />Undo</button>
  <button disabled={busy || !ready} onclick={() => openInput.click()}><FolderOpen />Open</button>
  <input
    hidden
    type="file"
    accept=".json,.emergens"
    bind:this={openInput}
    onchange={(e) => openFile(e.currentTarget)}
  />
  <button onclick={() => download('project.json', JSON.stringify(project, null, 2))}
    ><Download />Save JSON</button
  >
  <button
    onclick={() =>
      archive(project, runs, lock)
        .then((b) => download('network.emergens', b))
        .catch(fail)}>Archive</button
  >
  <button disabled={offline} onclick={cacheApp}
    >{offline ? 'Offline ready' : 'Make available offline'}</button
  >
</header>
<div class="bar">
  <button aria-label="Toggle navigator" onclick={() => (left = !left)}><PanelLeft /></button>
  {#each ['Model', 'Results', 'Studies', 'Extensions'] as t}<button
      class={{ active: tab === t }}
      onclick={() => (tab = t)}>{t}</button
    >{/each}
  <div class="grow"></div>
  {#if busy}<progress value={progress}></progress>{/if}
  {#if lab}<button
      onclick={() => {
        recommend = !recommend
        remote = false
      }}>Recommend</button
    ><select disabled={busy} bind:value={remote} aria-label="Run location"
      ><option value={false}>Local only</option><option value={true}>Lab server</option></select
    >{:else}<span class="location">Local only</span>{/if}
  {#if job}
    <button
      onclick={() => {
        paused = !paused
        job?.pause(paused)
      }}><Pause />{paused ? 'Resume' : 'Pause'}</button
    >
    <button onclick={() => job?.cancel()}><Square />Stop</button>
  {:else}<button class="primary" disabled={!ready || busy} onclick={() => run()}
      ><Play />{remote ? 'Submit approved inputs' : 'Run'}</button
    >{/if}
  <button aria-label="Toggle inspector" onclick={() => (right = !right)}><PanelRight /></button>
</div>
{#if recommend}<p>
    Estimated {estimate(spec).steps} steps and {estimate(spec).bytes} bytes. {estimate(spec).steps >
    1000000
      ? 'Consider the lab for unattended computation.'
      : 'Local execution recommended.'} No model is sent until you select Lab server and submit.
  </p>{/if}
{#if remote && lab}
  <section>
    <strong>Review before submission · retention {lab.retention} hours</strong>
    {#if lab.batch >= 2}
      <label><input type="checkbox" bind:checked={batch} />Include a second initial condition</label>
      {#if batch}<label
          >Second {spec.model.species[0].name} level · µM<input
            type="number"
            step="any"
            min="0"
            bind:value={secondInitial}
          /></label
        >{/if}
    {/if}
    <pre>{JSON.stringify(submission, null, 2)}</pre>
    <label>Lab token <input type="password" bind:value={token} /></label>
    {#if ticket}
      <p>Job {ticket.id}</p>
      <div class="actions">
        <button disabled={busy} onclick={() => run(undefined, true)}>Reconnect</button>
        <button onclick={() => manage('/cancel')}>Cancel lab job</button>
        <button disabled={busy} onclick={() => manage('')}>Delete lab copy</button>
        <button
          disabled={busy}
          onclick={() => {
            ticket = undefined
            set('ticket', null)
          }}>Detach</button
        >
      </div>
    {/if}
  </section>
{/if}
{#if message}<div role="alert">
    {message}<button onclick={() => (message = '')}>Dismiss</button>
  </div>{/if}
<main>
  {#if left}
    <aside>
      <h3>Network</h3>
      <h4>Species · {model.species.length}</h4>
      {#each model.species as s}
        <label class="row"
          ><input
            type="checkbox"
            value={s.id}
            bind:group={selected}
            onchange={() => {
              pending = undefined
              proposedFeed = undefined
            }}
          /><b>{s.id}</b>{s.name}</label
        >
      {/each}
      <h4>Reactions · {model.reactions.length}</h4>
      {#each model.reactions as r}<button class="row" onclick={() => (tab = 'Model')}
          >{r.left.join(' + ') || '∅'} {r.reverse ? '⇌' : '→'} {r.right.join(' + ') || '∅'}</button
        >{/each}
      <hr />
      <h4>Runs · {runs.length}</h4>
      {#each runs as r, i}<button
          class={{ row: true, active: tab === 'Results' && index === i }}
          onclick={() => {
            tab = 'Results'
            index = i
            columns = r.spec.model.species.map((s) => s.id)
            metric = ''
          }}>Rev {r.spec.model.revision} · {r.provider} · {r.spec.duration} s</button
        >{:else}<small>Run the model to record a trace.</small>{/each}
    </aside>
  {/if}
  <article>
    {#if tab === 'Model'}
      <div class="title">
        <h1>Model editor</h1>
        <small>Revision {model.revision}</small>
      </div>
      <section>
        <div class="title">
          <h2>Network</h2>
          <button onclick={() => (graph = !graph)}>{graph ? 'Hide graph' : 'Show graph'}</button>
        </div>
        {#if graph}<Graph {model} {choose} />{/if}
        <details>
          <summary>Generate a seeded network</summary>
          <p>
            Replace the network in one edit. The latest generator settings are included in project
            downloads.
          </p>
          <label
            >Generator<select bind:value={generator}
              ><option value="chain-1">Chain v1</option><option value="composition-1"
                >Two building blocks v1</option
              ></select
            ></label
          >
          <label>Seed<input bind:value={seed} /></label>
          {#if generator === 'chain-1'}<label
              >Species count<input type="number" bind:value={count} /></label
            >
          {:else}<p>
              Each level adds one building block. Include only compositions within the A and B limits.
            </p>
            <label>Levels<input type="number" bind:value={levels} /></label>
            <label>Max A<input type="number" bind:value={limitA} /></label><label
              >Max B<input type="number" bind:value={limitB} /></label
            >
            <label
              ><input type="checkbox" bind:checked={requireReachable} />Ensure a route from the building
              blocks</label
            >{/if}
          <label>Extra link probability<input type="number" step=".1" bind:value={density} /></label>
          <button onclick={generateModel}>Generate</button>
        </details>
      </section>
      <section>
        <div class="title">
          <h2>Species</h2>
          <button onclick={addSpecies}><Plus />Species</button>
        </div>
        <div class="scroll">
          <table>
            <thead
              ><tr
                ><th>ID</th><th>Name</th><th>Initial · µM</th><th>Source · µM/s</th><th>Sink · /s</th><th
                  >Fixed</th
                ><th></th></tr
              ></thead
            ><tbody>
              {#each model.species as s, i}
                <tr
                  ><td><b>{s.id}</b></td><td
                    ><input
                      id={'edit-' + s.id}
                      aria-label={'Name ' + s.id}
                      value={s.name}
                      onchange={(e) => edit((d) => (d.model.species[i].name = e.currentTarget.value))}
                    /></td
                  >
                  <td
                    ><input
                      aria-label={'Initial ' + s.id}
                      type="number"
                      step="any"
                      value={s.initial}
                      onchange={(e) =>
                        edit((d) => (d.model.species[i].initial = e.currentTarget.valueAsNumber))}
                    /></td
                  >
                  {#each ['source', 'sink'] as k}<td
                      ><input
                        aria-label={k + ' ' + s.id}
                        type="number"
                        step="any"
                        value={s[k as 'source' | 'sink']}
                        onchange={(e) =>
                          edit(
                            (d) =>
                              (d.model.species[i][k as 'source' | 'sink'] =
                                e.currentTarget.valueAsNumber),
                          )}
                      /></td
                    >{/each}
                  <td
                    ><input
                      aria-label={'Fixed ' + s.id}
                      type="checkbox"
                      checked={s.fixed}
                      onchange={(e) => edit((d) => (d.model.species[i].fixed = e.currentTarget.checked))}
                    /></td
                  >
                  <td
                    ><button
                      aria-label={'Remove ' + s.id}
                      onclick={() => edit((d) => d.model.species.splice(i, 1))}><Trash2 /></button
                    ></td
                  ></tr
                >
              {/each}</tbody
            >
          </table>
        </div>
      </section>
      <section>
        <div class="title">
          <h2>Reactions</h2>
          <button onclick={addReaction}><Plus />Reaction</button>
        </div>
        <div class="scroll">
          <table>
            <thead
              ><tr
                ><th>ID</th><th>Reactants</th><th>Products</th><th>Forward</th><th>Reverse</th><th
                ></th></tr
              ></thead
            ><tbody>
              {#each model.reactions as r, i}
                <tr
                  ><td><b>{r.id}</b></td>
                  {#each ['left', 'right'] as k}
                    <td
                      ><input
                        id={k === 'left' ? 'edit-' + r.id : undefined}
                        aria-label={k + ' ' + r.id}
                        value={(k === 'left' ? r.left : r.right).join(' + ')}
                        onchange={(e) =>
                          edit(
                            (d) =>
                              (d.model.reactions[i][k as 'left' | 'right'] = side(
                                e.currentTarget.value,
                              )),
                          )}
                      /></td
                    >
                  {/each}
                  {#each ['rate', 'reverse'] as k}<td
                      ><input
                        aria-label={k + ' ' + r.id}
                        type="number"
                        step="any"
                        value={r[k as 'rate' | 'reverse']}
                        onchange={(e) =>
                          edit(
                            (d) =>
                              (d.model.reactions[i][k as 'rate' | 'reverse'] =
                                e.currentTarget.valueAsNumber),
                          )}
                      /></td
                    >{/each}
                  <td
                    ><button
                      aria-label={'Remove ' + r.id}
                      onclick={() => edit((d) => d.model.reactions.splice(i, 1))}><Trash2 /></button
                    ></td
                  ></tr
                >
              {/each}</tbody
            >
          </table>
        </div>
        <p>
          Use species IDs separated by +. Repeat an ID for each molecule. A blank side represents the
          environment.
        </p>
        <details>
          <summary>Derive forward rate from activation energy</summary>
          <p>
            Arrhenius conversion with unit prefactor in the channel’s rate units. Replaces the forward
            rate.
          </p>
          <label
            >Reaction<select bind:value={rateIndex}
              >{#each model.reactions as r, i}<option value={i}>{r.id}</option>{/each}</select
            ></label
          >
          <label>Barrier · kJ/mol<input type="number" bind:value={barrier} /></label>
          <label>Temperature · K<input type="number" bind:value={temperature} /></label>
          <button
            onclick={() =>
              edit((s) => (s.model.reactions[rateIndex].rate = fromBarrier(barrier, temperature)))}
            >Convert to rate</button
          >
          <button
            onclick={() => {
              try {
                barrier = barrierFromRate(model.reactions[rateIndex].rate, temperature)
              } catch (e) {
                fail(e)
              }
            }}>Read barrier from rate</button
          >
        </details>
      </section>
      <section>
        <details>
          <summary>Scheduled feeds · {model.pulses.length}</summary>
          <p>Apply to the first selected species after a step, before recording.</p>
          <label>Step number<input type="number" bind:value={feedStep} /></label>
          <label>Amount · µM<input type="number" bind:value={feedAmount} /></label>
          <button
            onclick={() =>
              edit((s) =>
                s.model.pulses.push({ speciesId: selected[0], step: feedStep, amount: feedAmount }),
              )}>Add pulse</button
          >
          {#each model.pulses as p, i}<button onclick={() => edit((s) => s.model.pulses.splice(i, 1))}
              >Remove {p.speciesId} +{p.amount} at step {p.step}</button
            >{/each}
        </details>
      </section>
    {:else if tab === 'Studies'}<h1>Local studies</h1>
      <Research
        {spec}
        restart={(values) => edit((d) => d.model.species.forEach((s, i) => (s.initial = values[i])))}
      /><Studies {spec} submit={localBatch} {fail} />
    {:else if tab === 'Results'}
      <h1>Concentrations</h1>
      {#if result}
        <section>
          <div class="title">
            <h2>{result.provider} · revision {result.spec.model.revision}</h2>
            <button onclick={() => download('run.json', JSON.stringify(result.spec, null, 2))}
              >Run recipe</button
            >
          </div>
          {#if result.t.length > 1}<Plot {result} />{:else}<p>
              One observation at the initial state.
            </p>{/if}
        </section>
        {#key result}<Inspect r={result} {runs} />{/key}
        <section>
          <h2>Recorded samples</h2>
          <div class="title">
            {#each result.spec.model.species as s}<label
                ><input type="checkbox" value={s.id} bind:group={columns} />{s.id}</label
              >{/each}
            <button
              disabled={!columns.length}
              onclick={() => download('trace.csv', csv(result, columns))}>Export CSV</button
            >
          </div>
          <div class="scroll">
            <table>
              <thead
                ><tr
                  ><th>Time · s</th>{#each result.spec.model.species as s}<th>{s.name} · µM</th
                    >{/each}</tr
                ></thead
              ><tbody>
                {#each result.t.slice(0, 100) as t, i}<tr
                    ><td>{+t.toPrecision(6)}</td>{#each result.values as col}<td
                        >{+col[i].toPrecision(6)}</td
                      >{/each}</tr
                  >{/each}
              </tbody>
            </table>
          </div>
          <small>Showing {Math.min(100, result.t.length)} of {result.t.length} samples</small>
        </section>
      {:else}<section>Run a simulation to view its trajectory.</section>{/if}
    {:else}
      <h1>Extensions</h1>
      <section>
        {#if safe}<strong>Safe mode · third-party packages disabled</strong>
        {:else}
          <label
            >Install a local ZIP<input
              type="file"
              accept=".zip"
              onchange={async (e) => {
                const input = e.currentTarget,
                  file = input.files?.[0]
                input.value = ''
                if (!file) return
                try {
                  candidate = undefined
                  if (file.size > 4194304) throw Error('Package too large')
                  candidate = await inspect(new Uint8Array(await file.arrayBuffer()))
                } catch (e) {
                  fail(e)
                }
              }}
            /></label
          >
          {#if candidate}
            <p>Review {candidate.manifest.id} · {candidate.manifest.version}</p>
            <pre>{candidate.digest}</pre>
            {#each candidate.manifest.contributions as c}<p>
                {c.title} · {c.permissions.join(', ')}
              </p>{/each}
            <button onclick={install}>Approve and install</button><button
              onclick={() => (candidate = undefined)}>Decline</button
            >
          {/if}
          {#if installed}<button
              onclick={() => {
                activate(undefined)
                set('installed', null).catch(fail)
                lock = null
              }}>Disable installed package</button
            >{/if}
        {/if}
      </section>
      <section>
        <h2>Selection command</h2>
        <p>
          Share species IDs, starting values and selected IDs with this isolated script. Review changes
          before applying.
        </p>
        <textarea aria-label="Script" bind:value={script}></textarea><button
          class="primary"
          onclick={() => tool('script')}>Preview edits</button
        >
        <div class="title">
          <button
            onclick={() =>
              set('command', script)
                .then(() => (savedScript = script))
                .catch(fail)}>Save command locally</button
          >
          {#if savedScript}<button onclick={() => (script = savedScript)}>Load saved command</button
            >{/if}
          <button onclick={() => (script = template)}>Restore template</button>
        </div>
      </section>
      {#if proposedFeed && feedRevision === model.revision}<section>
          <h2>Proposed feed</h2>
          <p>{proposedFeed.speciesId} +{proposedFeed.amount} µM at step {proposedFeed.step}</p>
          <button
            onclick={() => {
              edit((s) => s.model.pulses.push(proposedFeed!))
              proposedFeed = undefined
            }}>Apply feed</button
          >
        </section>{/if}
      {#if pending}<section>
          <h2>Proposed starting levels</h2>
          {#each pending.ops as op}<p>
              {op.speciesId} · {model.species.find((s) => s.id === op.speciesId)?.initial} → {op.value} µM
            </p>{/each}
          <button
            class="primary"
            onclick={() => edit((d) => apply(d.model, pending!, ['changes.propose']))}
            >Apply changes</button
          ><button onclick={() => (pending = undefined)}>Discard</button>
        </section>{/if}
      {#if !lock || lock.digest === installed?.digest}<section>
          <h2>{pack.manifest.id} · {pack.manifest.version}</h2>
          <div class="actions">
            {#each pack.manifest.contributions as c}
              {#if c.kind === 'importer'}<label
                  >{c.title}<input
                    type="file"
                    accept=".tsv"
                    onchange={(e) => read(e, (t) => tool(c.id, t))}
                  /></label
                >
              {:else if c.kind === 'item'}<div>
                  <h3>{pack.schema.title}</h3>
                  <label
                    >Species<select bind:value={monitor.speciesId}
                      >{#each model.species as s}<option value={s.id}>{s.name}</option>{/each}</select
                    ></label
                  >
                  <label
                    >Threshold · µM<input
                      aria-label="Threshold"
                      type="number"
                      min={pack.schema.properties.level.minimum}
                      bind:value={monitor.level}
                    /></label
                  >
                </div>
              {:else}<button onclick={() => tool(c.id)}>{c.title}</button>{/if}
            {/each}
          </div>
          {#if metric}<p>{metric}</p>{/if}
        </section>{:else}<p>Package unavailable. Monitor settings are preserved.</p>{/if}
    {/if}
  </article>
  {#if right}
    <aside class="right">
      <h3><FlaskConical />Simulation</h3>
      <label class="field"
        >Method<select
          aria-label="Method"
          value={spec.method}
          onchange={(e) =>
            edit((s) => {
              s.method = e.currentTarget.value as RunSpec['method']
              if (s.method !== 'euler') delete s.equilibrium
            })}
        >
          <option value="euler">Euler · fixed step</option><option value="noise"
            >Multiplicative noise</option
          ><option value="ssa">Gillespie events</option></select
        ></label
      >
      {#if spec.method === 'euler' && !model.pulses.length}
        <label class="field"
          ><input
            type="checkbox"
            checked={!!spec.equilibrium}
            onchange={(e) =>
              edit((s) => {
                if (e.currentTarget.checked) s.equilibrium = 1e-8
                else delete s.equilibrium
              })}
          />Stop at equilibrium</label
        >
        {#if spec.equilibrium}<label class="field"
            >Max |dc/dt| · µM/s<input
              type="number"
              step="any"
              value={spec.equilibrium}
              onchange={(e) => edit((s) => (s.equilibrium = e.currentTarget.valueAsNumber))}
            /></label
          >{/if}
      {/if}
      <label class="field"
        >Seed<input
          value={spec.seed}
          onchange={(e) => edit((s) => (s.seed = e.currentTarget.value))}
        /></label
      >
      <label class="field"
        >Volume · L<input
          type="number"
          step="any"
          value={model.volume}
          onchange={(e) => edit((s) => (s.model.volume = e.currentTarget.valueAsNumber))}
        /></label
      >
      {#if spec.method === 'ssa'}<p>
          Integer counts, rounded at initialization. Try 1e-16 L. Step controls observations. Maximum
          100,000 jumps.
        </p>{/if}
      {#each [['duration', 'Duration · s'], ['step', 'Step · s'], ['every', 'Steps per sample']] as field}
        <label class="field"
          >{field[1]}<input
            aria-label={field[1]}
            type="number"
            step="any"
            value={spec[field[0] as 'step']}
            onchange={(e) => edit((d) => (d[field[0] as 'step'] = e.currentTarget.valueAsNumber))}
          /></label
        >
      {/each}
      {#if checkpoint && !remote}<button disabled={busy} onclick={() => run(checkpoint)}
          >Restore last pause</button
        >{/if}
      <hr />
      <h4>Output estimate</h4>
      <p>
        {estimate(spec).steps.toLocaleString()} steps<br />{estimate(spec).samples.toLocaleString()} samples<br
        />{(estimate(spec).bytes / 1024).toFixed(1)} KiB of values
      </p>
    </aside>
  {/if}
</main>
