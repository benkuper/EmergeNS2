<script lang="ts">
  import { compileFeed } from '@core/extension-sdk/feed'
  import type { Pulse } from '@core/contracts/types'
  let proposedFeed = $state.raw<Pulse>(),
    feedRevision = $state(0)
  import Studies from '$lib/Studies.svelte'
  import Inspect from '$lib/Inspect.svelte'
  import Graph from '$lib/Graph.svelte'
  import Racs from '$lib/Racs.svelte'
  import SpeciesColor from '$lib/SpeciesColor.svelte'
  import { speciesColors } from '$lib/species-colors'
  import { trackHelp } from '$lib/hover-help'
  import { retainRows, selectRow, type ListSelection, type SelectionMode } from '$lib/list-selection'
  import { archive, restore } from '@core/workbench/storage'
  import RunSamples from '$lib/RunSamples.svelte'
  import { isLegacyProject, migrateLegacyProject } from '@core/workbench/legacy'
  import { inspect } from '@core/extension-sdk/loader.js'
  import { compose, barrierFromRate } from '@core/workbench/composition'
  import { generate, fromBarrier } from '@core/workbench/generate'
  import { mount, onMount, unmount } from 'svelte'
  import { fly, slide } from 'svelte/transition'
  import { base } from '$app/paths'
  import { dev } from '$app/environment'
  import modelSchema from '@core/contracts/model.schema.json'
  import {
    Play,
    Undo2,
    Redo2,
    Download,
    FilePlus,
    FolderOpen,
    Archive,
    Network,
    Plus,
    Trash2,
    Pause,
    Square,
    FlaskConical,
    CircleDot,
    ArrowRightLeft,
    History,
    LayoutTemplate,
  } from '@lucide/svelte'
  import { persist, recover, checkSpace } from '$lib/draft'
  import { del, get, set } from 'idb-keyval'
  import type { RunSpec, ResultManifest, Reaction } from '@core/contracts/types'
  import { example, Journal, apply, species, projection, estimate, type Proposal } from '@core/workbench'
  import { guest } from '@core/extension-host'
  import template from '../../../../../design-kit/examples/double-selection.mjs?raw'
  import { builtin, invoke, download, type Pack } from '$lib/tools'
  import { submit, poll, request, RemoteJobCancelled, type Ticket } from '$lib/remote'
  import { discover, exceedsLocalRunLimit, start, type ConcentrationSample } from '$lib/provider'
  import Plot from '$lib/Plot.svelte'
  import LiveField from '$lib/LiveField.svelte'
  import EditableName from '$lib/EditableName.svelte'
  import ReactionSide, { speciesDragType } from '$lib/ReactionSide.svelte'
  import Disclosure from '$lib/Disclosure.svelte'
  import PanelContent from '$lib/PanelContent.svelte'
  import PanelViews from '$lib/PanelViews.svelte'
  import FeatureStatus from '$lib/FeatureStatus.svelte'
  import { createWorkspace } from '$lib/workspace'
  import './style.css'
  const speciesIdPattern = new RegExp(modelSchema.properties.species.items.properties.id.pattern)
  const speciesFields = [
    ['initial', 'Initial · µM', 'Initial', 'Starting concentration for the next run.'],
    [
      'source',
      'Source · µM/s',
      'source',
      'Concentration added per second, independent of the current level.',
    ],
    [
      'sink',
      'Sink · /s',
      'sink',
      'First-order removal rate, proportional to the current concentration.',
    ],
  ] as const
  const reactionSides = [
    ['left', 'Reactants'],
    ['right', 'Products'],
  ] as const
  const reactionRates = [
    ['rate', 'Forward rate'],
    ['reverse', 'Reverse rate'],
  ] as const
  const simulationFields = [
    ['duration', 'Duration · s', 'Simulated time before the run stops.'],
    [
      'step',
      'Step · s',
      'Integration step for Euler and noise runs, or observation interval for Gillespie runs.',
    ],
    ['every', 'Steps per sample', 'Record one concentration sample every N steps.'],
  ] as const
  let openInput: HTMLInputElement
  let checkpoint = $state<string>()
  type ModelLabels = {
    descriptions: Map<string, string>
    reactions: Map<string, string>
    feeds: (string | null)[]
  }
  const emptyLabels = (): ModelLabels => ({ descriptions: new Map(), reactions: new Map(), feeds: [] })
  const labelSnapshots = new WeakMap<RunSpec, ModelLabels>()
  let modelLabels = $state.raw(emptyLabels())
  function storeLabels(snapshot: RunSpec, labels: ModelLabels) {
    labelSnapshots.set(snapshot, labels)
    modelLabels = labels
  }
  function restoreLabels(snapshot: RunSpec, restored: RunSpec) {
    storeLabels(restored, labelSnapshots.get(snapshot) ?? emptyLabels())
  }
  class RunName {
    value = $state('')
  }
  const runNames = new WeakMap<ResultManifest, RunName>()
  let journal = new Journal(undefined, restoreLabels)
  let spec = $state.raw<RunSpec>(journal.spec)
  let model = $derived(spec.model)
  let speciesSelection = $state.raw<ListSelection<string>>({ items: ['A'], anchor: 'A', active: 'A' })
  type Selection =
    | { kind: 'species' }
    | { kind: 'reaction'; rows: ListSelection<string> }
    | { kind: 'run'; rows: ListSelection<ResultManifest> }
    | { kind: 'feed'; rows: ListSelection<number> }
  let target = $state.raw<Selection>({ kind: 'species' })
  let explicitlySelected = false
  let selected = $derived(speciesSelection.items)
  let markedSpecies = $derived(new Set(selected))
  let selectedReactions = $derived(target.kind === 'reaction' ? target.rows.items : [])
  let markedReactions = $derived(new Set(selectedReactions))
  let selectedRuns = $derived(target.kind === 'run' ? target.rows.items : [])
  let selectedFeeds = $derived(target.kind === 'feed' ? target.rows.items : [])
  let reaction = $derived(
    model.reactions.find((r) => target.kind === 'reaction' && r.id === target.rows.active),
  )
  let inspectedRun = $derived(target.kind === 'run' ? target.rows.active : undefined)
  let inspectedFeedIndex = $derived(target.kind === 'feed' ? target.rows.active : undefined)
  let inspectedFeed = $derived(
    inspectedFeedIndex === undefined ? undefined : model.pulses[inspectedFeedIndex],
  )
  let selectedSpecies = $derived(model.species.filter((s) => markedSpecies.has(s.id)))
  let host: HTMLElement
  let shell: HTMLElement
  let controlHelp = $state('')
  let graphHelp = $state('')
  let colors = $state.raw(speciesColors(example.model.species))
  let workspace: ReturnType<typeof createWorkspace> | undefined
  let reduced = $state(false)
  let message = $state(''),
    ready = $state(false),
    saved = $state(false)
  let runs = $state.raw<ResultManifest[]>([]),
    index = $state(0),
    result = $derived(runs[index])
  let resultView = $state('graph')
  let live = $state.raw<{ spec: RunSpec; sample: ConcentrationSample }>()
  let concentration = $derived.by(() => {
    const reading =
      live ??
      (result
        ? {
            spec: result.spec,
            sample: { time: result.t.at(-1), values: result.values.map((series) => series.at(-1)) },
          }
        : undefined)
    if (!reading) return undefined
    return {
      values: new Map(reading.spec.model.species.map((item, i) => [item.id, reading.sample.values[i]])),
      description: live
        ? 'Latest recorded sample in the running simulation'
        : 'Final sample of the selected run (revision ' + reading.spec.model.revision + ')',
      time: reading.sample.time,
    }
  })
  let job = $state.raw<ReturnType<typeof start>>(),
    progress = $state(0),
    paused = $state(false),
    busy = $state(false)
  let script = $state(template),
    pending = $state.raw<Proposal>(),
    monitor = $state({ speciesId: 'B', level: 5 }),
    metric = $state('')
  let toolSource = $state.raw<Pack | 'script'>('script')
  let latestTool = 0
  let ticket = $state.raw<Ticket>()
  async function manage(action: string) {
    if (!ticket || !lab) return
    try {
      await request(lab.apiBase, '/' + ticket.id + action, action ? 'POST' : 'DELETE')
      if (!action) {
        ticket = undefined
        await set('ticket', null)
      }
    } catch (e) {
      fail(e)
    }
  }
  let discoveredLab = $state.raw<Awaited<ReturnType<typeof discover>>>(),
    lab = $derived(discoveredLab ?? null),
    runLocation = $state<'auto' | 'device' | 'lab'>('auto')
  let labDiscovery: Promise<Awaited<ReturnType<typeof discover>>> | undefined
  const findLab = () => labDiscovery ?? Promise.resolve(null)
  let batch = $state(false)
  let secondInitial = $state(5)
  let submission = $derived.by(() => {
    if (!batch || !lab || lab.batch < 2) return spec
    const second = structuredClone(spec)
    second.model.species[0].initial = secondInitial
    second.seed = String(BigInt(spec.seed) + 1n)
    return [spec, second]
  })
  let candidate = $state.raw<Awaited<ReturnType<typeof inspect>>>()
  let lock = $state.raw<{ id: string; version: string; digest: string } | null>(null)
  let installed = $state.raw<typeof candidate>(),
    safe = $state(false)
  let activePacks = $derived<Pack[]>(
    !lock || lock.digest === installed?.digest ? [installed ?? builtin] : [],
  )
  const defaultGenerator = {
    version: 'chain-1',
    levels: 4,
    limitA: 3,
    limitB: 3,
    requireReachable: true,
    count: 6,
    density: 0.2,
    seed: example.seed,
  }
  let generator = $state(defaultGenerator.version),
    levels = $state(defaultGenerator.levels),
    limitA = $state(defaultGenerator.limitA),
    limitB = $state(defaultGenerator.limitB),
    requireReachable = $state(defaultGenerator.requireReachable)
  let savedScript = $state(''),
    unknownFields = $state.raw<Record<string, unknown>>({})
  let count = $state(defaultGenerator.count),
    density = $state(defaultGenerator.density),
    seed = $state(defaultGenerator.seed),
    barrier = $state(2),
    temperature = $state(298)
  let feedAmount = $state(1),
    feedStep = $state(1)
  let columns = $state<string[]>([])
  async function install() {
    const approved = candidate
    if (!approved || safe) return
    try {
      await set('installed', approved)
      installed = approved
      lock = { id: approved.manifest.id, version: approved.manifest.version, digest: approved.digest }
      if (candidate === approved) candidate = undefined
      message = ''
    } catch (e) {
      fail(e)
    }
  }
  function choose(id: string, mode: SelectionMode = 'single', activate = mode === 'single') {
    explicitlySelected = true
    if (model.species.some((s) => s.id === id)) {
      const previous = target.kind === 'species' ? speciesSelection : undefined
      speciesSelection = selectRow(
        model.species.map((item) => item.id),
        previous,
        id,
        mode,
      )
      target = { kind: 'species' }
    } else {
      const previous = target.kind === 'reaction' ? target.rows : undefined
      target = {
        kind: 'reaction',
        rows: selectRow(
          model.reactions.map((item) => item.id),
          previous,
          id,
          mode,
        ),
      }
      speciesSelection = { items: [] }
    }
    pending = undefined
    proposedFeed = undefined
    metric = ''
    workspace?.show('inspector', activate)
  }
  function selectRun(run: ResultManifest, i: number, mode: SelectionMode = 'single') {
    explicitlySelected = true
    const previous = target.kind === 'run' ? target.rows : undefined
    const rows = selectRow(runs, previous, run, mode)
    target = { kind: 'run', rows }
    speciesSelection = { items: [] }
    pending = undefined
    proposedFeed = undefined
    const active = rows.active
    if (active) {
      index = active === run ? i : runs.indexOf(active)
      columns = active.spec.model.species.map((s) => s.id)
    }
    metric = ''
  }
  function selectFeed(i: number, mode: SelectionMode) {
    const previous = target.kind === 'feed' ? target.rows : undefined
    target = {
      kind: 'feed',
      rows: selectRow(
        model.pulses.map((_, index) => index),
        previous,
        i,
        mode,
      ),
    }
    explicitlySelected = true
    workspace?.show('inspector', false)
  }
  function newProject() {
    if (!confirm('Start a new project and replace the current local draft and its runs?')) return
    const starter = structuredClone(example)
    starter.model.species = [species('A')]
    starter.model.reactions = []
    saved = false
    load({ version: 1, spec: starter, generator: defaultGenerator })
    message = ''
    checkpoint = undefined
    void del('checkpoint').catch(fail)
  }
  async function openFile(input: HTMLInputElement) {
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    try {
      if (file.size > 64 * 1024 * 1024) throw Error('Project exceeds 64 MiB')
      const filename = file.name.toLowerCase()
      if (filename.endsWith('.emergens')) {
        const saved = await restore(new Uint8Array(await file.arrayBuffer()))
        load(saved.project)
        restoreRuns(saved.runs, saved.project['ui.runNames'])
      } else {
        const data = JSON.parse(await file.text())
        if (filename.endsWith('.ens') || isLegacyProject(data)) {
          const project = migrateLegacyProject(data)
          load(project)
          const { method, seed } = project.spec
          message =
            method === 'euler'
              ? ''
              : method === 'ssa'
                ? `Legacy model opened. Gillespie runs use EmergeNS2’s random generator with seed ${seed}.`
                : `Legacy model opened. EmergeNS2 uses a different noise model with seed ${seed}.`
        } else load(data)
      }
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
      const previous = spec
      edit((s) => {
        s.model = next.model
        s.seed = seed
      })
      if (spec === previous) return
      const id = next.model.species[0].id
      speciesSelection = { items: [id], anchor: id, active: id }
      target = { kind: 'species' }
      monitor.speciesId = id
    } catch (e) {
      fail(e)
    }
  }
  let canUndo = $state(false),
    canRedo = $state(false),
    draftWritable = $state(true)
  function fail(e: unknown) {
    message = String(e)
  }
  function load(p: any, showModel = true) {
    if (p?.version !== 1) throw Error('Unsupported project format')
    if (!p.model && !p.spec) throw Error('Missing model')
    const next = new Journal(p.model ? p : p.spec, restoreLabels)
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
    storeLabels(spec, {
      descriptions: readLabels(p['ui.speciesDescriptions'], model.species),
      reactions: readLabels(p['ui.reactionNames'], model.reactions),
      feeds: model.pulses.map((_, i) => readNameAt(p['ui.feedNames'], i)),
    })
    colors = speciesColors(spec.model.species, p['ui.speciesColors'])
    const id = spec.model.species[0].id
    speciesSelection = { items: [id], anchor: id, active: id }
    target = { kind: 'species' }
    explicitlySelected = false
    pending = undefined
    runs = []
    columns = []
    lastEdit = undefined
    updateHistory()
    metric = ''
    if (showModel) workspace?.show('model')
  }
  onMount(() => {
    const panes = {
      network: speciesManager,
      reactions,
      runs: runManager,
      model: editor,
      results,
      racs,
      studies,
      extensions,
      inspector,
      simulation,
    }
    const stopHelp = trackHelp(shell, (text) => (controlHelp = text))
    window.addEventListener('keydown', shortcuts)
    workspace = createWorkspace(host, (id, element) => {
      const instance = mount(PanelContent, { target: element, props: { content: panes[id] } })
      return () => {
        void unmount(instance)
      }
    })
    const media = matchMedia('(prefers-reduced-motion: reduce)')
    const syncMotion = () => (reduced = media.matches)
    syncMotion()
    media.addEventListener('change', syncMotion)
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
    if (!dev) {
      void navigator.serviceWorker?.register(base + '/service-worker.js').catch(() => {
        // The connected workbench can start even when browser caching is unavailable.
      })
    }
    Promise.all([recover(), get('installed')])
      .then(([p, ext]) => {
        if (ext && !safe) installed = ext
        if (p) {
          load(p, false)
          restoreRuns(p.runs ?? [], p['ui.runNames'])
        }
      })
      .catch((e) => {
        draftWritable = false
        fail(e)
      })
      .finally(() => (ready = true))
    labDiscovery = discover(base)
      .catch(() => null)
      .then((value) => (discoveredLab = value))
    return () => {
      job?.cancel()
      workspace?.dispose()
      workspace = undefined
      media.removeEventListener('change', syncMotion)
      stopHelp()
      window.removeEventListener('keydown', shortcuts)
    }
  })
  const project = $derived({
    ...unknownFields,
    version: 1,
    spec,
    monitor,
    lock,
    'ui.speciesColors': Object.fromEntries(model.species.map(({ id }) => [id, colors[id]])),
    'ui.speciesDescriptions': Object.fromEntries(modelLabels.descriptions),
    'ui.reactionNames': Object.fromEntries(modelLabels.reactions),
    'ui.feedNames': model.pulses.map((_, i) => modelLabels.feeds[i] ?? null),
    'ui.runNames': runs.map((run) => runName(run).value || null),
    generator: { version: generator, levels, limitA, limitB, requireReachable, density, seed, count },
  })
  let queuedDraft: { project: object; runs: ResultManifest[] } | undefined
  let writingDraft = false
  async function saveDraft() {
    if (writingDraft) return
    writingDraft = true
    while (queuedDraft) {
      const draft = queuedDraft
      queuedDraft = undefined
      try {
        await persist(draft.project, draft.runs)
        if (!queuedDraft) saved = true
      } catch (e) {
        if (!queuedDraft) fail(e)
      }
    }
    writingDraft = false
  }
  $effect(() => {
    if (ready && draftWritable) {
      saved = false
      queuedDraft = { project: $state.snapshot(project), runs }
      void saveDraft()
    }
  })
  let lastEdit: { session: symbol; spec: RunSpec } | undefined
  function edit(
    change: (draft: RunSpec) => void,
    session?: symbol,
    renamedSpecies?: { from: string; to: string },
  ) {
    try {
      const continuation = lastEdit && lastEdit.session === session ? lastEdit.spec : undefined
      let labels = modelLabels
      spec = journal.edit(
        (draft) => {
          const previous = draft.model
          // The draft keeps pulse references when filtering, including identical feeds.
          const feeds = new Map(previous.pulses.map((pulse, i) => [pulse, labels.feeds[i]]))
          change(draft)
          if (previous !== draft.model) {
            labels = emptyLabels()
          } else {
            const descriptions = retainLabels(labels.descriptions, draft.model.species)
            if (renamedSpecies) {
              const description = labels.descriptions.get(renamedSpecies.from)
              if (description) descriptions.set(renamedSpecies.to, description)
            }
            labels = {
              descriptions,
              reactions: retainLabels(labels.reactions, draft.model.reactions),
              feeds: draft.model.pulses.map((pulse) => feeds.get(pulse) ?? null),
            }
          }
        },
        continuation,
        renamedSpecies &&
          ((direction) => {
            const { from, to } = renamedSpecies
            if (direction === 'undo') remapSpeciesUi(to, from)
            else remapSpeciesUi(from, to)
          }),
      )
      storeLabels(spec, labels)
      if (renamedSpecies) remapSpeciesUi(renamedSpecies.from, renamedSpecies.to)
      lastEdit = session ? { session, spec } : undefined
      updateHistory()
      pending = undefined
      proposedFeed = undefined
      message = ''
      metric = ''
      pruneSelection()
    } catch (e) {
      if (session) return e instanceof Error ? e.message : String(e)
      fail(e)
    }
  }
  function pruneSelection() {
    if (model.species.some(({ id }) => !colors[id]))
      colors = { ...colors, ...speciesColors(model.species, colors) }
    speciesSelection = retainRows(
      speciesSelection,
      model.species.map((item) => item.id),
    )
    if (!model.species.some(({ id }) => id === monitor.speciesId))
      monitor.speciesId = model.species[0].id
    if (target.kind === 'reaction') {
      const rows = retainRows(
        target.rows,
        model.reactions.map((item) => item.id),
      )
      if (rows !== target.rows) target = { kind: 'reaction', rows }
    }
    if (target.kind === 'feed') target = { kind: 'species' }
  }
  function updateHistory() {
    canUndo = !!journal.history.length
    canRedo = journal.canRedo
  }
  function performEdit(action: Parameters<Journal['perform']>[0]) {
    journal.perform(action)
    lastEdit = undefined
    updateHistory()
  }
  function hasModelId(id: string) {
    return model.species.some((item) => item.id === id) || model.reactions.some((item) => item.id === id)
  }
  function renameSpecies(id: string, value: string) {
    if (!speciesIdPattern.test(value)) {
      fail(
        'A species ID must start with a letter and use up to 64 letters, digits, underscores, or hyphens.',
      )
      return
    }
    if (hasModelId(value)) {
      fail('The ID ' + value + ' is already in use.')
      return
    }
    const replace = (current: string) => (current === id ? value : current)
    edit(
      ({ model: draft }) => {
        const item = draft.species.find((item) => item.id === id)!
        item.id = value
        item.name = value
        for (const reaction of draft.reactions) {
          reaction.left = reaction.left.map(replace)
          reaction.right = reaction.right.map(replace)
        }
        for (const pulse of draft.pulses) pulse.speciesId = replace(pulse.speciesId)
      },
      undefined,
      { from: id, to: value },
    )
  }
  function remapSpeciesUi(from: string, to: string) {
    const { [from]: color, ...remaining } = colors
    colors = { ...remaining, [to]: color }
    const replace = (id: string | undefined) => (id === from ? to : id)
    speciesSelection = {
      items: speciesSelection.items.map((id) => (id === from ? to : id)),
      anchor: replace(speciesSelection.anchor),
      active: replace(speciesSelection.active),
    }
    if (monitor.speciesId === from) monitor.speciesId = to
  }
  function readLabels(value: unknown, items: { id: string }[]) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return new Map<string, string>()
    const entries = new Map(
      Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
    )
    return retainLabels(entries, items)
  }
  function retainLabels(labels: Map<string, string>, items: { id: string }[]) {
    return new Map(
      items.flatMap(({ id }) => {
        const label = labels.get(id)
        return label ? [[id, label] as const] : []
      }),
    )
  }
  function readNameAt(value: unknown, index: number): string | null {
    return Array.isArray(value) && typeof value[index] === 'string' ? value[index] : null
  }
  function changeModelLabel(field: 'descriptions' | 'reactions', id: string, value: string) {
    const previous = modelLabels[field].get(id) ?? ''
    if (previous === value) return
    function setLabel(label: string) {
      const labels = new Map(modelLabels[field])
      if (label) labels.set(id, label)
      else labels.delete(id)
      storeLabels(spec, { ...modelLabels, [field]: labels })
    }
    performEdit({ undo: () => setLabel(previous), redo: () => setLabel(value) })
  }
  function reactionName(id: string) {
    return modelLabels.reactions.get(id) || id
  }
  function feedName(pulse: Pulse, i: number) {
    return modelLabels.feeds[i] || feedDetails(pulse)
  }
  function feedDetails(pulse: Pulse) {
    return pulse.speciesId + ' +' + pulse.amount + ' µM at step ' + pulse.step
  }
  function renameFeed(i: number, value: string) {
    const previous = modelLabels.feeds[i] ?? null
    function setName(name: string | null) {
      const feeds = model.pulses.map((_, index) =>
        index === i ? name : (modelLabels.feeds[index] ?? null),
      )
      storeLabels(spec, { ...modelLabels, feeds })
    }
    performEdit({ undo: () => setName(previous), redo: () => setName(value) })
  }
  function runName(run: ResultManifest) {
    let name = runNames.get(run)
    if (!name) {
      name = new RunName()
      runNames.set(run, name)
    }
    return name
  }
  function restoreRuns(items: ResultManifest[], names: unknown) {
    items.forEach((run, i) => (runName(run).value = readNameAt(names, i) ?? ''))
    runs = items
    columns = items[0]?.spec.model.species.map(({ id }) => id) ?? []
  }
  function renameRun(run: ResultManifest, value: string) {
    const name = runName(run)
    const previous = name.value
    performEdit({ undo: () => (name.value = previous), redo: () => (name.value = value) })
  }
  function runDetails(run: ResultManifest) {
    return run.provider + ' · ' + run.spec.duration + ' s'
  }
  function restoreEdit(direction: 'undo' | 'redo') {
    spec = journal[direction]()
    lastEdit = undefined
    updateHistory()
    pending = undefined
    proposedFeed = undefined
    metric = ''
    message = ''
    pruneSelection()
  }
  function deleteSpecies(ids: string[]) {
    if (!ids.length) return
    const removed = new Set(ids)
    if (model.species.every(({ id }) => removed.has(id))) {
      fail('Keep at least one species in the model.')
      return
    }
    edit(({ model: draft }) => {
      const positions = new Map<number, number>()
      draft.species = draft.species.filter(({ id }, index) => {
        if (removed.has(id)) return false
        positions.set(index, positions.size)
        return true
      })
      draft.reactions = draft.reactions.filter(
        ({ left, right }) => !left.some((id) => removed.has(id)) && !right.some((id) => removed.has(id)),
      )
      draft.pulses = draft.pulses.filter(({ speciesId }) => !removed.has(speciesId))
      if (draft.exchanges) {
        draft.exchanges = draft.exchanges.flatMap((exchange) => {
          const a = positions.get(exchange.a)
          const b = positions.get(exchange.b)
          return a === undefined || b === undefined ? [] : [{ ...exchange, a, b }]
        })
      }
    })
  }
  function deleteReactions(ids: string[]) {
    if (!ids.length) return
    const removed = new Set(ids)
    edit(({ model: draft }) => {
      draft.reactions = draft.reactions.filter((item) => !removed.has(item.id))
    })
  }
  function deleteFeeds(indices: number[]) {
    if (!indices.some((index) => model.pulses[index])) return
    const removed = new Set(indices)
    edit(({ model: draft }) => {
      draft.pulses = draft.pulses.filter((_, index) => !removed.has(index))
    })
  }
  function replaceRuns(next: ResultManifest[]) {
    const current = result
    const nextIndex = next.indexOf(current)
    runs = next
    index = nextIndex >= 0 ? nextIndex : Math.max(0, Math.min(index, next.length - 1))
    if (nextIndex < 0) columns = next[index]?.spec.model.species.map(({ id }) => id) ?? []
    if (target.kind === 'run') target = { kind: 'run', rows: retainRows(target.rows, next) }
    metric = ''
  }
  function deleteRuns(items: ResultManifest[]) {
    const removed = new Set(items)
    const placements = runs.flatMap((run, position) =>
      removed.has(run)
        ? [{ run, position, following: runs.slice(position + 1).find((item) => !removed.has(item)) }]
        : [],
    )
    if (!placements.length) return
    performEdit({
      undo: () => {
        const restored = runs.filter((run) => !removed.has(run))
        for (const { run, position, following } of placements) {
          const anchor = following ? restored.indexOf(following) : -1
          const at = anchor < 0 ? Math.min(position, restored.length) : anchor
          restored.splice(at, 0, run)
        }
        while (restored.length > 12) {
          const lastKept = restored.findLastIndex((run) => !removed.has(run))
          restored.splice(lastKept, 1)
        }
        replaceRuns(restored)
      },
      redo: () => replaceRuns(runs.filter((item) => !removed.has(item))),
    })
  }
  function shortcuts(event: KeyboardEvent) {
    const origin = event.target
    if (
      !ready ||
      event.defaultPrevented ||
      event.isComposing ||
      event.altKey ||
      !(origin instanceof Element) ||
      (origin !== document.body && !shell.contains(origin)) ||
      origin.closest(
        'input:not([type=checkbox]), textarea, select, [contenteditable]:not([contenteditable=false]), :popover-open',
      )
    )
      return
    if (event.ctrlKey || event.metaKey) {
      const key = event.key.toLowerCase()
      if (key !== 'z' && key !== 'y') return
      event.preventDefault()
      const redo = key === 'y' || event.shiftKey
      if (redo ? canRedo : canUndo) restoreEdit(redo ? 'redo' : 'undo')
      return
    }
    if (event.repeat || (event.key !== 'Delete' && event.key !== 'Backspace')) return
    if (origin.closest('.reaction-side')) return
    const row = origin.closest<HTMLElement>('[data-delete-kind]')
    const id = row?.dataset.deleteId
    const panel = origin.closest<HTMLElement>('[data-panel]')?.dataset.panel
    const graph = origin.closest('.network-canvas')
    if (graph && target.kind !== 'species' && target.kind !== 'reaction') return
    if (row && id !== undefined) {
      event.preventDefault()
      switch (row.dataset.deleteKind) {
        case 'species':
          deleteSpecies(selected.includes(id) ? selected : [id])
          break
        case 'reaction':
          deleteReactions(selectedReactions.includes(id) ? selectedReactions : [id])
          break
        case 'run': {
          const run = runs[Number(id)]
          if (run) deleteRuns(selectedRuns.includes(run) ? selectedRuns : [run])
          break
        }
        case 'feed':
          deleteFeeds(selectedFeeds.includes(Number(id)) ? selectedFeeds : [Number(id)])
          break
      }
    } else if (
      panel === 'inspector' ||
      graph ||
      (origin === document.body && explicitlySelected) ||
      (panel === 'network' && target.kind === 'species') ||
      (panel === 'reactions' && target.kind === 'reaction') ||
      (panel === 'runs' && target.kind === 'run')
    ) {
      event.preventDefault()
      if (target.kind === 'species') deleteSpecies(selected)
      else if (target.kind === 'reaction') deleteReactions(selectedReactions)
      else if (target.kind === 'run') deleteRuns(selectedRuns)
      else deleteFeeds(selectedFeeds)
    }
  }
  function addSpecies() {
    let i = model.species.length + 1
    while (hasModelId('S' + i)) i++
    edit((s) => s.model.species.push(species('S' + i)))
    if (model.species.some((s) => s.id === 'S' + i)) choose('S' + i)
  }
  function addReaction() {
    let i = model.reactions.length + 1
    while (hasModelId('r' + i)) i++
    edit((s) =>
      s.model.reactions.push({
        id: 'r' + i,
        left: [model.species[0].id],
        right: model.species[1] ? [model.species[1].id] : [],
        rate: 0.1,
        reverse: 0,
      }),
    )
    if (model.reactions.some((r) => r.id === 'r' + i)) choose('r' + i)
  }
  function numberEdit(
    previous: number | undefined,
    text: string,
    session: symbol,
    update: (draft: RunSpec, value: number) => void,
  ) {
    const value = Number(text)
    if (value !== previous) return edit((draft) => update(draft, value), session)
  }
  function trackRun(input: RunSpec) {
    live = undefined
    return (value: number, sample?: ConcentrationSample) => {
      progress = value
      if (sample) live = { spec: input, sample }
    }
  }
  async function localBatch(inputs: RunSpec[]) {
    if (busy) return
    busy = true
    message = ''
    paused = false
    try {
      for (const input of inputs) {
        job = start(input, trackRun(input))
        const out = await job.result
        replaceRuns([out, ...runs].slice(0, 12))
      }
      columns = runs[0].spec.model.species.map((s) => s.id)
      index = 0
      resultView = 'graph'
      workspace?.show('results')
    } catch (e) {
      fail(e)
    } finally {
      busy = false
      job = undefined
      live = undefined
    }
  }
  async function run(resume?: string, reconnect = false) {
    if (busy) return
    message = ''
    progress = 0
    paused = false
    busy = true
    metric = ''
    try {
      const frozen: RunSpec = resume ? JSON.parse(resume).out.spec : spec
      const size = estimate(frozen)
      const preferLab =
        !resume && runLocation === 'auto' && size.steps > 1_000_000 && !exceedsLocalRunLimit(size)
      const requiredLab = !resume && (reconnect || runLocation === 'lab')
      const input = requiredLab && !reconnect ? submission : frozen
      const connection = requiredLab || preferLab ? (lab ?? (await findLab())) : null
      let out: ResultManifest | undefined
      let usedFallback = false
      if (requiredLab || connection?.methods.includes(frozen.method)) {
        try {
          if (!connection) throw Error('Lab unavailable')
          if (!reconnect) {
            if (!connection.methods.includes(frozen.method)) throw Error('Method unavailable on this lab')
            ticket = await submit(connection.apiBase, input)
          }
          if (!ticket) throw Error('No saved lab job')
          const outputs = await poll(connection.apiBase, ticket, (p) => (progress = p))
          out = outputs[0]
          replaceRuns([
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
          ])
        } catch (reason) {
          if (requiredLab || reason instanceof RemoteJobCancelled) throw reason
          usedFallback = true
          progress = 0
        }
      }
      if (!out) {
        await checkSpace(size.bytes)
        job = start(
          frozen,
          trackRun(frozen),
          (text) => {
            checkpoint = text
            set('checkpoint', text).catch(fail)
          },
          resume,
        )
        out = await job.result
      }
      columns = out.spec.model.species.map((s) => s.id)
      replaceRuns([out, ...runs].slice(0, 12))
      index = 0
      resultView = 'graph'
      workspace?.show('results')
      progress = 1
      if (usedFallback) message = 'Completed on this device after the lab could not complete the run.'
    } catch (e) {
      fail(e)
    } finally {
      busy = false
      job = undefined
      live = undefined
    }
  }
  async function tool(command: 'script' | { pack: Pack; id: string; text?: string }) {
    pending = undefined
    proposedFeed = undefined
    message = ''
    metric = ''
    const invocation = ++latestTool,
      snapshot = spec,
      selection = selected.join(','),
      observedRun = result
    try {
      const out =
        command === 'script'
          ? await guest(script, { model: projection(model), selectedIds: [...selected] })
          : await invoke(
              command.pack,
              command.id,
              model,
              [...selected],
              $state.snapshot(monitor),
              observedRun,
              command.text,
            )
      if (invocation !== latestTool) return
      if (
        spec !== snapshot ||
        selection !== selected.join(',') ||
        (command !== 'script' && (result !== observedRun || !activePacks.includes(command.pack)))
      )
        throw Error('Selection changed. Try again.')
      toolSource = command === 'script' ? command : command.pack
      if (command === 'script' && out?.kind === 'core.feed.v1') {
        proposedFeed = compileFeed(model, out)
        feedRevision = model.revision
      } else if (command !== 'script' && out.kind === 'download')
        download('starting.levels.tsv', out.text)
      else if (command !== 'script' && out.kind === 'metric')
        metric = out.label + ' · ' + (out.value === null ? 'Not observed' : out.value + ' s')
      else {
        apply(structuredClone(model), out, ['changes.propose'])
        pending = out
      }
    } catch (e) {
      if (invocation === latestTool) fail(e)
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

<div class="workbench" bind:this={shell}>
  <header class="app-header">
    <a href="{base}/" class="brand" aria-label="EmergeNS">
      <Network size={24} /><span>EmergeNS</span>
    </a>
    <small>{saved ? 'Saved locally' : 'Local draft'}</small>
    <div class="grow"></div>
    <div class="header-actions">
      {#if busy}<progress value={progress} aria-label="Run progress"></progress>{/if}
      <button
        class="icon-button"
        title="Reset layout"
        aria-label="Reset layout"
        data-help="Restore the default Dockview panel arrangement."
        onclick={() => workspace?.reset()}><LayoutTemplate /></button
      >
      <button
        class="icon-button"
        title="Undo"
        aria-label="Undo"
        aria-keyshortcuts="Control+Z Meta+Z"
        data-help="Undo the last change."
        disabled={!canUndo}
        onclick={() => restoreEdit('undo')}
      >
        <Undo2 />
      </button>
      <button
        class="icon-button"
        title="Redo"
        aria-label="Redo"
        aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y"
        data-help="Redo the last undone change."
        disabled={!canRedo}
        onclick={() => restoreEdit('redo')}><Redo2 /></button
      >
      {#if job}
        <button
          class="icon-button"
          title={paused ? 'Resume' : 'Pause'}
          aria-label={paused ? 'Resume' : 'Pause'}
          data-help={paused
            ? 'Resume the paused local simulation.'
            : 'Pause the local simulation and save a checkpoint.'}
          onclick={() => {
            paused = !paused
            job?.pause(paused)
          }}
        >
          {#if paused}<Play />{:else}<Pause />{/if}
        </button>
        <button
          class="icon-button"
          title="Stop"
          aria-label="Stop"
          data-help="Cancel the current local simulation."
          onclick={() => job?.cancel()}><Square /></button
        >
      {:else}
        <button
          class="icon-button run-button"
          title="Run"
          aria-label="Run"
          data-help="Run the current model using the selected run location."
          disabled={!ready || busy}
          onclick={() => run()}><Play /></button
        >
      {/if}
      <span class="header-separator" aria-hidden="true"></span>
      <button
        class="icon-button"
        title="New project"
        aria-label="New"
        data-help="Start a new project with one species and no reactions."
        disabled={busy || !ready}
        onclick={newProject}
      >
        <FilePlus />
      </button>
      <button
        class="icon-button"
        title="Open"
        aria-label="Open"
        data-help="Open a model JSON file, a legacy EmergeNS (.ens) file, or a project archive."
        disabled={busy || !ready}
        onclick={() => openInput.click()}
      >
        <FolderOpen />
      </button>
      <input
        hidden
        type="file"
        accept=".json,.emergens,.ens"
        bind:this={openInput}
        onchange={(e) => openFile(e.currentTarget)}
      />
      <button
        class="icon-button"
        title="Save JSON"
        aria-label="Save JSON"
        onclick={() => download('project.json', JSON.stringify(project, null, 2))}><Download /></button
      >
      <button
        class="icon-button"
        title="Archive"
        aria-label="Archive"
        onclick={() =>
          archive(project, runs, lock)
            .then((b) => download('network.emergens', b))
            .catch(fail)}><Archive /></button
      >
    </div>
  </header>
  {#if lab && (runLocation === 'lab' || ticket)}
    <section class="lab-review data-card" aria-label="Lab run" transition:slide={{ duration: reduced ? 0 : 160 }}>
      <header class="data-toolbar">
        <div>
          <h2>Lab run</h2>
          {#if ticket}<p class="data-code">Job {ticket.id}</p>{/if}
        </div>
        {#if ticket}
          <div class="data-actions">
            <button disabled={busy} onclick={() => run(undefined, true)}>Reconnect</button>
            <button onclick={() => manage('/cancel')}>Cancel lab job</button>
            <button class="danger" disabled={busy} onclick={() => manage('')}>Delete lab copy</button>
            <button disabled={busy} onclick={() => { ticket = undefined; set('ticket', null) }}>Detach</button>
          </div>
        {/if}
      </header>
      {#if runLocation === 'lab'}
        <div class="data-toolbar">
        {#if lab.batch >= 2}
          <label><input type="checkbox" bind:checked={batch} disabled={busy} />Include a second initial condition</label>
          {#if batch}<label class="data-field"
              >Second {spec.model.species[0].name} level · µM<input
                type="number"
                step="any"
                min="0"
                bind:value={secondInitial}
                disabled={busy}
              /></label
            >{/if}
        {/if}
          <button onclick={() => download('lab-inputs.json', JSON.stringify(submission, null, 2))}><Download />Download inputs</button>
        </div>
        <p class="data-muted">{spec.method.toUpperCase()} · {spec.duration} s · {lab.retention} h retention</p>
      {/if}
    </section>
  {/if}
  {#if message}<div
      class="notice"
      role="alert"
      aria-label="Workbench message"
      transition:slide={{ duration: reduced ? 0 : 160 }}
    >
      {message}<button onclick={() => (message = '')}>Dismiss</button>
    </div>{/if}

  <main class="workspace" bind:this={host} aria-label="Reaction network workbench" inert={!ready}></main>
  <footer class="status-bar">
    <FeatureStatus {spec} lab={discoveredLab} {safe} />
    <div class="status-bar-details">
      <span class="footer-help" title={graphHelp || controlHelp || undefined}>
        {graphHelp || controlHelp}
      </span>
      <span>Revision {model.revision}</span>
      <span class="network-count">{model.species.length} species</span>
      <span class="network-count">{model.reactions.length} reactions</span>
      <span>{estimate(spec).samples.toLocaleString()} samples per run</span>
    </div>
  </footer>
</div>

{#snippet removeButton(name: string, remove: () => void, help?: string)}
  <button
    class="icon-button danger remove-item"
    aria-label={'Remove ' + name}
    title={'Remove ' + name}
    data-help={help ?? 'Remove ' + name + '. Undo restores it.'}
    onclick={remove}><Trash2 /></button
  >
{/snippet}

{#snippet speciesManager()}
  <div class="manager">
    <div class="manager-heading">
      <h2><CircleDot />Species <span>{model.species.length}</span></h2>
      <button class="icon-button" aria-label="Add species" title="Add species" onclick={addSpecies}
        ><Plus /></button
      >
    </div>
    <div class="species-list">
      <div class="species-row species-column-headings">
        <span class="species-start" data-help="Starting concentration in µM.">Start</span>
        <span class="species-current" data-help="Concentration in µM at the displayed sample."
          >Conc.</span
        >
      </div>
      {#each model.species.map( (item) => ({ item, value: concentration ? concentration.values.get(item.id) : item.initial }) ) as { item, value } (item.id)}
        <div
          class={['manager-item species-row', { chosen: markedSpecies.has(item.id) }]}
          style:--species-color={colors[item.id]}
          data-delete-kind="species"
          data-delete-id={item.id}
        >
          <input
            type="checkbox"
            aria-label={'Include ' + item.id + ' in selection'}
            data-help={'Include ' + item.name + ' in the species selection.'}
            checked={markedSpecies.has(item.id)}
            onclick={(event) => {
              if (!event.shiftKey) return
              event.preventDefault()
              choose(item.id, 'range')
            }}
            onchange={() => choose(item.id, 'toggle')}
          />
          <EditableName
            name={item.id}
            field={'Species ID ' + item.id}
            detail={modelLabels.descriptions.get(item.id) ??
              (item.name === item.id ? undefined : item.name)}
            accessibleName={item.name === item.id ? item.id : item.id + ' ' + item.name}
            pressed={markedSpecies.has(item.id)}
            help={(modelLabels.descriptions.get(item.id) ?? 'Select to inspect this species.') +
              ' Drag to Reactants or Products to add it to a reaction.'}
            select={(mode) => choose(item.id, mode, false)}
            activate={() => workspace?.show('inspector')}
            coversRow={() => !!workspace?.sharesGroup('network', 'inspector')}
            rename={(name) => renameSpecies(item.id, name)}
            dragStart={(event) => {
              if (!event.dataTransfer) return
              event.dataTransfer.effectAllowed = 'copy'
              event.dataTransfer.setData(speciesDragType, item.id)
            }}
          />
          <SpeciesColor
            name={item.id}
            color={colors[item.id]}
            change={(color) => (colors = { ...colors, [item.id]: color })}
          />
          <div class="species-start">
            <LiveField
              label="Start concentration"
              name={'Starting concentration for ' + item.id}
              help={'Starting concentration of ' + item.name + ' in µM. Changes apply to the next run.'}
              compact
              type="number"
              value={item.initial}
              update={(text, session) =>
                numberEdit(item.initial, text, session, (draft, start) => {
                  draft.model.species.find((species) => species.id === item.id)!.initial = start
                })}
            />
          </div>
          <output
            class="species-current"
            aria-label={'Concentration of ' + item.id}
            aria-live="off"
            data-help={value === undefined
              ? item.name + ' has no value in this run.'
              : item.name +
                ': ' +
                value +
                ' µM. ' +
                (concentration
                  ? concentration.description + ' at ' + concentration.time + ' s.'
                  : 'Starting concentration before the first run.')}
          >
            {value === undefined ? '—' : +value.toPrecision(4)}
          </output>
          {@render removeButton(
            item.id,
            () => deleteSpecies([item.id]),
            'Remove ' +
              item.name +
              ' and its dependent reactions, feeds, and exchanges. Undo restores them.',
          )}
        </div>
      {/each}
    </div>
  </div>
{/snippet}

{#snippet reactions()}
  <div class="manager">
    <div class="manager-heading">
      <h2><ArrowRightLeft />Reactions <span>{model.reactions.length}</span></h2>
      <button class="icon-button" aria-label="Add reaction" title="Add reaction" onclick={addReaction}
        ><Plus /></button
      >
    </div>
    {#each model.reactions as item (item.id)}
      <div
        class={['manager-item', { chosen: markedReactions.has(item.id) }]}
        data-delete-kind="reaction"
        data-delete-id={item.id}
      >
        <EditableName
          class="reaction-row"
          name={reactionName(item.id)}
          field={'Name ' + item.id}
          detail={(item.left.join(' + ') || '∅') +
            (item.reverse ? ' ⇌ ' : ' → ') +
            (item.right.join(' + ') || '∅')}
          pressed={markedReactions.has(item.id)}
          help={'Reaction ' + item.id + '. Select to inspect its participants and rate constants.'}
          select={(mode) => choose(item.id, mode, false)}
          activate={() => workspace?.show('inspector')}
          coversRow={() => !!workspace?.sharesGroup('reactions', 'inspector')}
          rename={(name) => changeModelLabel('reactions', item.id, name)}
        />
        {@render removeButton(item.id, () => deleteReactions([item.id]))}
      </div>
    {:else}
      <p class="manager-empty">No reactions</p>
    {/each}
  </div>
{/snippet}

{#snippet runManager()}
  <div class="manager">
    <div class="manager-heading"><h2><History />Runs · {runs.length}</h2></div>
    {#each runs as run, i (run)}
      <div
        class={['manager-item', { chosen: selectedRuns.includes(run) }]}
        data-delete-kind="run"
        data-delete-id={i}
      >
        <EditableName
          class="run-row"
          name={runName(run).value || runDetails(run)}
          field={'Name run ' + (i + 1)}
          detail={(runName(run).value ? runDetails(run) + ' · ' : '') +
            'Revision ' +
            run.spec.model.revision}
          pressed={selectedRuns.includes(run)}
          help={'Open the ' +
            run.provider +
            ' run for revision ' +
            run.spec.model.revision +
            ', ' +
            run.t.length +
            ' recorded samples.'}
          select={(mode) => selectRun(run, i, mode)}
          activate={() => workspace?.show('results')}
          coversRow={() => !!workspace?.sharesGroup('runs', 'results')}
          rename={(name) => renameRun(run, name)}
        />
        {@render removeButton(
          'run ' + (i + 1),
          () => deleteRuns([run]),
          'Remove the local copy of this run. Undo restores it.',
        )}
      </div>
    {:else}
      <p class="manager-empty">No recorded runs</p>
    {/each}
  </div>
{/snippet}

{#snippet editor()}
  <PanelViews
    label="Model views"
    views={[
      { id: 'graph', label: 'Graph', content: networkGraph, className: 'network-view' },
      { id: 'generator', label: 'Generator', content: networkGenerator },
      { id: 'feeds', label: 'Scheduled feeds', content: scheduledFeeds },
    ]}
  />
{/snippet}

{#snippet networkGraph()}
  <Graph
    {model}
    {choose}
    {colors}
    reactionNames={modelLabels.reactions}
    describe={(text) => queueMicrotask(() => (graphHelp = text))}
    selection={target.kind === 'reaction' ? selectedReactions : selected}
  />
{/snippet}

{#snippet networkGenerator()}
  <p>
    Replace the network in one edit. The latest generator settings are included in project downloads.
  </p>
  <div class="view-fields">
    <label
      >Generator<select bind:value={generator}
        ><option value="chain-1">Chain v1</option><option value="composition-1"
          >Two building blocks v1</option
        ></select
      ></label
    >
    <label>Seed<input bind:value={seed} /></label>
    {#if generator === 'chain-1'}<label>Species count<input type="number" bind:value={count} /></label>
    {:else}<p>
        Each level adds one building block. Include only compositions within the A and B limits.
      </p>
      <label>Levels<input type="number" bind:value={levels} /></label>
      <label>Max A<input type="number" bind:value={limitA} /></label><label
        >Max B<input type="number" bind:value={limitB} /></label
      >
      <label
        ><input type="checkbox" bind:checked={requireReachable} />Ensure a route from the building blocks</label
      >{/if}
    <label>Extra link probability<input type="number" step=".1" bind:value={density} /></label>
  </div>
  <button onclick={generateModel}>Generate</button>
{/snippet}

{#snippet scheduledFeeds()}
  <p>
    {selected[0]
      ? 'Feed species ' + selected[0] + ' after a step, before recording.'
      : 'Select a species in the Species panel.'}
  </p>
  <div class="view-fields">
    <label>Step number<input type="number" bind:value={feedStep} /></label>
    <label>Amount · µM<input type="number" bind:value={feedAmount} /></label>
  </div>
  <button
    disabled={!selected.length}
    onclick={() =>
      edit((s) => s.model.pulses.push({ speciesId: selected[0], step: feedStep, amount: feedAmount }))}
    >Add pulse</button
  >
  {#each model.pulses as p, i}
    <div
      class={['manager-item', { chosen: selectedFeeds.includes(i) }]}
      data-delete-kind="feed"
      data-delete-id={i}
    >
      <EditableName
        name={feedName(p, i)}
        field={'Name feed ' + (i + 1)}
        detail={modelLabels.feeds[i] ? feedDetails(p) : undefined}
        pressed={selectedFeeds.includes(i)}
        select={(mode) => selectFeed(i, mode)}
        rename={(name) => renameFeed(i, name)}
      />
      {@render removeButton('feed ' + (i + 1), () => deleteFeeds([i]))}
    </div>
  {/each}
{/snippet}

{#snippet studies()}
  <Studies
    {spec}
    {lab}
    {findLab}
    restart={(values) => edit((d) => d.model.species.forEach((s, i) => (s.initial = values[i])))}
    submit={localBatch}
    {fail}
  />
{/snippet}

{#snippet racs()}
  <Racs {runs} {index} select={(i) => selectRun(runs[i], i)} />
{/snippet}

{#snippet results()}
  <PanelViews
    label="Result views"
    bind:selected={resultView}
    views={[
      { id: 'graph', label: 'Graph', content: resultGraph },
      { id: 'stats', label: 'Stats', content: resultStats },
      { id: 'samples', label: 'Samples', content: resultSamples, className: 'sample-view' },
    ]}
  >
    {#snippet actions()}
      {#if result}
        <button
          data-help="Download the selected run recipe."
          onclick={() => download('run.json', JSON.stringify(result.spec, null, 2))}
          ><Download />Recipe</button
        >
      {/if}
    {/snippet}
  </PanelViews>
{/snippet}

{#snippet resultEmpty()}
  <p>Run a simulation to view its results.</p>
{/snippet}

{#snippet resultGraph()}
  {#if result}
    {#if result.t.length > 1}
      <Plot {result} {colors} />
    {:else}
      <p>One observation at the initial state.</p>
    {/if}
  {:else}
    {@render resultEmpty()}
  {/if}
{/snippet}

{#snippet resultStats()}
  {#if result}
    {#key result}<Inspect r={result} {runs} />{/key}
  {:else}
    {@render resultEmpty()}
  {/if}
{/snippet}

{#snippet resultSamples()}
  {#if result}
    {#key result}<RunSamples {result} bind:columns />{/key}
  {:else}
    {@render resultEmpty()}
  {/if}
{/snippet}

{#snippet extensions()}
  <PanelViews
    label="Extension views"
    views={[
      { id: 'packages', label: 'Packages', content: extensionPackages },
      { id: 'script', label: 'Script', content: selectionScript, className: 'script-view' },
      ...activePacks.map(({ manifest }) => ({
        id: 'package-' + manifest.id,
        label: manifest.id,
        content: extensionTools,
      })),
    ]}
  />
{/snippet}

{#snippet extensionPackages()}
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
      <section class="data-card" aria-label="Package review">
        <header class="data-toolbar">
          <div><h2>{candidate.manifest.id}</h2><p class="data-muted">Version {candidate.manifest.version}</p></div>
          <div class="data-actions">
            <button onclick={() => (candidate = undefined)}>Decline</button>
            <button class="primary" onclick={install}>Approve and install</button>
          </div>
        </header>
        <div class="data-table">
          <table aria-label="Package permissions">
            <thead><tr><th scope="col">Contribution</th><th scope="col">Permissions</th></tr></thead>
            <tbody>
              {#each candidate.manifest.contributions as c (c.id)}
                <tr><th scope="row">{c.title}</th><td>{c.permissions.join(', ') || 'None'}</td></tr>
              {/each}
            </tbody>
          </table>
        </div>
        <details class="data-disclosure">
          <summary>Package digest</summary>
          <div class="data-disclosure-body data-code">{candidate.digest}</div>
        </details>
      </section>
    {/if}
  {/if}
  {#if activePacks.length}
    <ul class="extensions-list" aria-label="Active packages">
      {#each activePacks as pack (pack.manifest.id)}
        <li>
          <h3>{pack.manifest.id}</h3>
          <small>{pack.manifest.version} · {pack === builtin ? 'Built in' : 'Installed locally'}</small>
          {#if pack === installed}
            <div class="actions">
              <button
                onclick={() => {
                  installed = undefined
                  set('installed', null).catch(fail)
                  lock = null
                }}>Disable installed package</button
              >
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  {:else}
    <p>Package unavailable. Monitor settings are preserved.</p>
  {/if}
{/snippet}

{#snippet selectionScript()}
  <p>
    Share species IDs, starting values and selected IDs with this isolated script. Review changes before
    applying.
  </p>
  <textarea aria-label="Script" bind:value={script}></textarea>
  <div class="actions">
    <button class="primary" onclick={() => tool('script')}>Preview edits</button>
    <button
      onclick={() =>
        set('command', script)
          .then(() => (savedScript = script))
          .catch(fail)}>Save command locally</button
    >
    {#if savedScript}<button onclick={() => (script = savedScript)}>Load saved command</button>{/if}
    <button onclick={() => (script = template)}>Restore template</button>
  </div>
  {#if proposedFeed && feedRevision === model.revision}<section class="data-card" aria-label="Proposed feed">
      <header class="data-toolbar">
      <h2>Proposed feed</h2>
      <button class="primary"
        onclick={() => {
          edit((s) => s.model.pulses.push(proposedFeed!))
          proposedFeed = undefined
        }}>Apply feed</button
      >
      </header>
      <dl class="data-metrics">
        <div><dt>Species</dt><dd>{proposedFeed.speciesId}</dd></div>
        <div><dt>Amount (µM)</dt><dd>{proposedFeed.amount}</dd></div>
        <div><dt>Step</dt><dd>{proposedFeed.step}</dd></div>
      </dl>
    </section>{/if}
  {@render extensionProposal('script')}
{/snippet}

{#snippet extensionProposal(source: Pack | 'script')}
  {#if pending && toolSource === source}<section class="data-card" aria-label="Proposed starting levels">
    <header class="data-toolbar">
      <h2>Proposed starting levels</h2>
      <div class="data-actions">
        <button onclick={() => (pending = undefined)}>Discard</button>
        <button
          class="primary"
          onclick={() => edit((d) => apply(d.model, pending!, ['changes.propose']))}
          >Apply changes</button
        >
      </div>
    </header>
    <div class="data-table" data-scroll>
      <table aria-label="Proposed concentration changes">
        <thead><tr><th scope="col">Species</th><th scope="col" class="numeric">Current (µM)</th><th scope="col" class="numeric">Proposed (µM)</th></tr></thead>
        <tbody>
          {#each pending.ops as op}
            <tr><th scope="row">{op.speciesId}</th>
              <td class="numeric">{model.species.find((s) => s.id === op.speciesId)?.initial}</td>
              <td class="numeric">{op.value}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    </section>{/if}
{/snippet}

{#snippet extensionTools(id: string)}
  {#each activePacks.filter((entry) => 'package-' + entry.manifest.id === id) as pack (pack)}
    {#each pack.manifest.contributions as c (c.id)}
      <div class="extension-tool">
        {#if c.kind === 'importer'}<label
            >{c.title}<input
              type="file"
              accept={c.fileSuffix}
              onchange={(e) => read(e, (text) => tool({ pack, id: c.id, text }))}
            /></label
          >
        {:else if c.kind === 'item'}
          <h3>{pack.schema.title}</h3>
          <div class="view-fields">
            <label
              >Species<select bind:value={monitor.speciesId}
                >{#each model.species as s}<option value={s.id}>{s.name}</option>{/each}</select
              ></label
            >
            <LiveField
              label="Threshold · µM"
              name="Threshold"
              type="number"
              value={monitor.level}
              update={(text) => {
                const level = Number(text)
                if (level < pack.schema.properties.level.minimum)
                  return 'Threshold is below the minimum.'
                monitor.level = level
                metric = ''
              }}
            />
          </div>
        {:else}<button onclick={() => tool({ pack, id: c.id })}>{c.title}</button>{/if}
      </div>
    {/each}
    {#if metric && toolSource === pack}<p role="status">{metric}</p>{/if}
    {@render extensionProposal(pack)}
  {/each}
{/snippet}

{#snippet reactionFields(item: Reaction, name: string)}
  <div in:fly={{ y: 5, duration: reduced ? 0 : 160 }}>
    <div class="inspector-heading">
      <ArrowRightLeft size={17} />
      <div>
        <small>Reaction{name !== item.id ? ' · ' + item.id : ''}</small>
        <h2>
          <EditableName
            {name}
            field={'Name ' + item.id}
            rename={(name) => changeModelLabel('reactions', item.id, name)}
          />
        </h2>
      </div>
      {@render removeButton(item.id, () => deleteReactions([item.id]))}
    </div>
    {#each reactionSides as [name, label]}
      <ReactionSide
        {label}
        ids={item[name]}
        species={model.species}
        minimum={item[name === 'left' ? 'right' : 'left'].length ? 0 : 1}
        change={(ids) =>
          edit((draft) => {
            draft.model.reactions.find((r) => r.id === item.id)![name] = ids
          })}
      />
    {/each}
    {#each reactionRates as [name, label]}
      <LiveField
        {label}
        name={name + ' ' + item.id}
        help={name === 'rate'
          ? 'Rate constant for the reactants-to-products direction.'
          : 'Rate constant for the products-to-reactants direction.'}
        type="number"
        value={item[name]}
        update={(text, session) =>
          numberEdit(item[name], text, session, (draft, value) => {
            draft.model.reactions.find((r) => r.id === item.id)![name] = value
          })}
      />
    {/each}
    <Disclosure label="Activation energy">
      <p>Arrhenius conversion with a unit prefactor in the channel’s rate units.</p>
      <label class="field">Barrier · kJ/mol<input type="number" bind:value={barrier} /></label>
      <label class="field">Temperature · K<input type="number" bind:value={temperature} /></label>
      <div class="actions">
        <button
          onclick={() =>
            edit((draft) => {
              draft.model.reactions.find((r) => r.id === item.id)!.rate = fromBarrier(
                barrier,
                temperature,
              )
            })}>Convert to rate</button
        >
        <button
          onclick={() => {
            try {
              barrier = barrierFromRate(item.rate, temperature)
            } catch (e) {
              fail(e)
            }
          }}>Read barrier from rate</button
        >
      </div>
    </Disclosure>
  </div>
{/snippet}

{#snippet inspector()}
  <div class="inspector">
    {#if reaction}
      {#key reaction.id}
        {@render reactionFields(reaction, reactionName(reaction.id))}
      {/key}
    {:else if inspectedRun}
      {#key inspectedRun}
        <div in:fly={{ y: 5, duration: reduced ? 0 : 160 }}>
          <div class="inspector-heading">
            <History size={17} />
            <div>
              <small>Run · Revision {inspectedRun.spec.model.revision}</small>
              <h2>
                <EditableName
                  name={runName(inspectedRun).value || runDetails(inspectedRun)}
                  field={'Name run ' + (runs.indexOf(inspectedRun) + 1)}
                  rename={(name) => renameRun(inspectedRun, name)}
                />
              </h2>
            </div>
            {@render removeButton('selected run', () => inspectedRun && deleteRuns([inspectedRun]))}
          </div>
          <dl>
            <dt>Provider</dt>
            <dd>{inspectedRun.provider}</dd>
            <dt>Method</dt>
            <dd>{inspectedRun.spec.method}</dd>
            <dt>Duration</dt>
            <dd>{inspectedRun.spec.duration} s</dd>
            <dt>Samples</dt>
            <dd>{inspectedRun.t.length.toLocaleString()}</dd>
            <dt>Termination</dt>
            <dd>{inspectedRun.termination}</dd>
          </dl>
        </div>
      {/key}
    {:else if inspectedFeed && inspectedFeedIndex !== undefined}
      {#key inspectedFeedIndex}
        {@render feedInspector(inspectedFeed, inspectedFeedIndex)}
      {/key}
    {:else if selectedSpecies.length}
      {#each selectedSpecies as item (item.id)}
        <div class="inspected-item" in:fly={{ y: 5, duration: reduced ? 0 : 160 }}>
          <div class="inspector-heading">
            <CircleDot size={17} />
            <div>
              <small>Species{item.name !== item.id ? ' · ' + item.name : ''}</small>
              <h2>
                <EditableName
                  name={item.id}
                  field={'Species ID ' + item.id}
                  rename={(name) => renameSpecies(item.id, name)}
                />
              </h2>
            </div>
            {@render removeButton(
              item.id,
              () => deleteSpecies([item.id]),
              'Remove ' +
                item.name +
                ' and its dependent reactions, feeds, and exchanges. Undo restores them.',
            )}
          </div>
          <label
            class="field"
            data-help="Optional description shown under the species name in the list."
          >
            Description
            <textarea
              class="species-description"
              rows="2"
              aria-label={'Description ' + item.id}
              value={modelLabels.descriptions.get(item.id) ?? ''}
              onchange={(event) => changeModelLabel('descriptions', item.id, event.currentTarget.value)}
            ></textarea>
          </label>
          {#each speciesFields as [field, label, name, help]}
            <LiveField
              {label}
              name={name + ' ' + item.id}
              {help}
              type="number"
              value={item[field]}
              update={(text, session) =>
                numberEdit(item[field], text, session, (draft, value) => {
                  draft.model.species.find((s) => s.id === item.id)![field] = value
                })}
            />
          {/each}
          <label
            class="check-field"
            data-help="Hold this species at its starting concentration throughout the simulation."
            ><input
              type="checkbox"
              aria-label={'Fixed ' + item.id}
              checked={item.fixed}
              onchange={(e) =>
                edit((draft) => {
                  draft.model.species.find((s) => s.id === item.id)!.fixed = e.currentTarget.checked
                })}
            />Fixed concentration</label
          >
        </div>
      {/each}
    {:else}
      <p class="empty-selection">Select a species, reaction, or run to inspect it.</p>
    {/if}
  </div>
{/snippet}

{#snippet feedInspector(pulse: Pulse, i: number)}
  <div class="inspector-heading">
    <div>
      <small>Scheduled feed · {pulse.speciesId}</small>
      <h2>
        <EditableName
          name={feedName(pulse, i)}
          field={'Name feed ' + (i + 1)}
          rename={(name) => renameFeed(i, name)}
        />
      </h2>
    </div>
    {@render removeButton('selected feed', () => deleteFeeds([i]))}
  </div>
  <dl>
    <dt>Step</dt>
    <dd>{pulse.step}</dd>
    <dt>Amount</dt>
    <dd>{pulse.amount} µM</dd>
  </dl>
{/snippet}

{#snippet simulation()}
  <div class="inspector simulation">
    <div class="inspector-heading">
      <FlaskConical size={17} />
      <h2>Run settings</h2>
    </div>
    {#if lab}
      <label class="field"
        >Run location
        <select disabled={busy} bind:value={runLocation}>
          <option value="auto">Automatic</option>
          <option value="device">This device</option>
          <option value="lab">Lab server</option>
        </select>
      </label>
    {/if}
    <label
      class="field"
      data-help="Choose deterministic integration, concentration noise, or stochastic event simulation."
      >Method<select
        value={spec.method}
        onchange={(e) =>
          edit((draft) => {
            draft.method = e.currentTarget.value as RunSpec['method']
            if (draft.method !== 'euler') delete draft.equilibrium
          })}
      >
        <option value="euler">Euler · fixed step</option>
        <option value="noise">Multiplicative noise</option>
        <option value="ssa">Gillespie events</option>
      </select></label
    >
    {#if spec.method === 'euler' && !model.pulses.length}
      <div transition:slide={{ duration: reduced ? 0 : 170 }}>
        <label class="check-field"
          ><input
            type="checkbox"
            checked={!!spec.equilibrium}
            onchange={(e) =>
              edit((draft) => {
                if (e.currentTarget.checked) draft.equilibrium = 1e-8
                else delete draft.equilibrium
              })}
          />Stop at equilibrium</label
        >
        {#if spec.equilibrium}
          <div transition:slide={{ duration: reduced ? 0 : 170 }}>
            <LiveField
              label="Max |dc/dt| · µM/s"
              type="number"
              value={spec.equilibrium}
              update={(text, session) =>
                numberEdit(spec.equilibrium, text, session, (draft, value) => {
                  draft.equilibrium = value
                })}
            />
          </div>
        {/if}
      </div>
    {/if}
    <div class="simulation-fields">
      <div>
        <LiveField
          label="Seed"
          help="Seed used to reproduce stochastic runs."
          value={spec.seed}
          update={(value, session) => {
            if (value !== spec.seed)
              return edit((draft) => {
                draft.seed = value
              }, session)
          }}
        />
      </div>
      <div>
        <LiveField
          label="Volume · L"
          help="Reaction volume in litres. Gillespie runs use it to convert concentrations to molecule counts."
          type="number"
          value={model.volume}
          update={(text, session) =>
            numberEdit(model.volume, text, session, (draft, value) => {
              draft.model.volume = value
            })}
        />
      </div>
      {#each simulationFields as [name, label, help]}
        <div>
          <LiveField
            {label}
            {help}
            type="number"
            value={spec[name]}
            update={(text, session) =>
              numberEdit(spec[name], text, session, (draft, value) => {
                draft[name] = value
              })}
          />
        </div>
      {/each}
    </div>
    {#if spec.method === 'ssa'}
      <p>Counts are rounded at initialization. Step controls observations. Maximum 100,000 jumps.</p>
    {/if}
    {#if checkpoint}<button disabled={busy} onclick={() => run(checkpoint)}
        >Restore last pause</button
      >{/if}
    <Disclosure label="Output estimate">
      <p>
        {estimate(spec).steps.toLocaleString()} steps · {estimate(spec).samples.toLocaleString()} samples<br
        />
        {(estimate(spec).bytes / 1024).toFixed(1)} KiB of values
      </p>
    </Disclosure>
  </div>
{/snippet}
