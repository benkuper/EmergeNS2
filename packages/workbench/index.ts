import type { RunSpec, Model, Species } from '../contracts/types'
import { validRun } from '../contracts/validate.js'
export function species(id: string, name = id, initial = 0): Species {
  return { id, name, initial, source: 0, sink: 0, fixed: false }
}
export const example: RunSpec = {
  version: 1,
  method: 'euler',
  step: 0.01,
  duration: 12,
  every: 5,
  seed: '42',
  model: {
    volume: 1,
    pulses: [],
    unit: 'µM',
    revision: 1,
    species: [species('A', 'Substrate', 10), species('B', 'Product')],
    reactions: [{ id: 'r1', left: ['A'], right: ['B'], rate: 0.35, reverse: 0.05 }],
  },
}
export type Proposal = {
  kind: 'changes'
  baseRevision: number
  ops: { op: 'setInitial'; speciesId: string; value: number }[]
}
export function validate(spec: RunSpec) {
  if (!validRun(spec))
    throw Error('Invalid run settings. Check positive times, units and nonnegative concentrations.')
  const m = spec.model,
    ids = new Set(m.species.map((s) => s.id))
  if (new Set([...ids, ...m.reactions.map((r) => r.id)]).size !== m.species.length + m.reactions.length)
    throw Error('Duplicate ID')
  for (const s of m.species) if (!s.name.trim()) throw Error('Name required for ' + s.id)
  if (spec.equilibrium && (spec.method !== 'euler' || m.pulses.length))
    throw Error('Disable equilibrium stopping for non-autonomous models')
  for (const p of m.pulses)
    if (!m.species.some((s) => s.id === p.speciesId && !s.fixed))
      throw Error('Pulse requires a dynamic species')
  for (const r of m.reactions) {
    const all = [...r.left, ...r.right]
    if (!all.length || all.some((id) => !ids.has(id))) throw Error('Check species IDs in ' + r.id)
  }
  return spec
}
export function apply(model: Model, p: Proposal, grants: string[]) {
  if (
    !grants.includes('changes.propose') ||
    p?.kind !== 'changes' ||
    p.baseRevision !== model.revision ||
    !Array.isArray(p.ops) ||
    !p.ops.length
  )
    throw Error('Missing permission, empty or stale proposal')
  const seen = new Set<string>()
  for (const op of p.ops) {
    const s = model.species.find((s) => s.id === op.speciesId)
    if (!s || seen.has(s.id) || op.op !== 'setInitial' || !Number.isFinite(op.value) || op.value < 0)
      throw Error('Invalid or duplicate starting value')
    seen.add(s.id)
  }
  for (const op of p.ops) model.species.find((s) => s.id === op.speciesId)!.initial = op.value
}
type ReversibleEdit = { undo: () => void; redo: () => void }
type EditDirection = 'undo' | 'redo'
type SnapshotEdit = { snapshot: RunSpec; onRestore?: (direction: EditDirection) => void }
type JournalEntry = SnapshotEdit | ReversibleEdit

export class Journal {
  history: JournalEntry[] = []
  private future: JournalEntry[] = []
  constructor(
    public spec = structuredClone(example),
    private restoreSnapshot?: (snapshot: RunSpec, restored: RunSpec) => void,
  ) {
    validate(spec)
  }
  get canRedo() {
    return this.future.length > 0
  }
  private record(entry: JournalEntry) {
    this.history.push(entry)
    if (this.history.length > 100) this.history.shift()
    this.future = []
  }
  edit(
    change: (draft: RunSpec) => void,
    continuation?: RunSpec,
    onRestore?: SnapshotEdit['onRestore'],
  ) {
    const draft = structuredClone(this.spec)
    change(draft)
    draft.model.revision = this.spec.model.revision + 1
    validate(draft)
    if (continuation !== this.spec || this.canRedo) this.record({ snapshot: this.spec, onRestore })
    return (this.spec = draft)
  }
  perform(action: ReversibleEdit) {
    action.redo()
    this.record(action)
  }
  undo() {
    return this.restore(this.history, this.future, 'undo')
  }
  redo() {
    return this.restore(this.future, this.history, 'redo')
  }
  private restore(from: JournalEntry[], to: JournalEntry[], direction: EditDirection) {
    const entry = from.at(-1)
    if (!entry) throw Error('Nothing to ' + direction)
    if ('snapshot' in entry) {
      const previous = this.spec
      this.spec = structuredClone(entry.snapshot)
      this.spec.model.revision = previous.model.revision + 1
      this.restoreSnapshot?.(entry.snapshot, this.spec)
      entry.onRestore?.(direction)
      to.push({ snapshot: previous, onRestore: entry.onRestore })
    } else {
      entry[direction]()
      to.push(entry)
    }
    from.pop()
    return this.spec
  }
}
export function projection(m: Model) {
  return { revision: m.revision, species: m.species.map(({ id, initial }) => ({ id, initial })) }
}
export function omitModelItems(model: Model, omitted: ReadonlySet<string>): Model {
  if (!omitted.size) return model
  const positions = new Map<number, number>()
  const species = model.species.filter(({ id }, index) => {
    if (omitted.has(id)) return false
    positions.set(index, positions.size)
    return true
  })
  const reactions = model.reactions.filter(
    ({ id, left, right }) =>
      !omitted.has(id) && !left.some((id) => omitted.has(id)) && !right.some((id) => omitted.has(id)),
  )
  const pulses = model.pulses.filter(({ speciesId }) => !omitted.has(speciesId))
  const exchanges = model.exchanges?.flatMap((exchange) => {
    const a = positions.get(exchange.a)
    const b = positions.get(exchange.b)
    return a === undefined || b === undefined ? [] : [{ ...exchange, a, b }]
  })
  return { ...model, species, reactions, pulses, ...(exchanges && { exchanges }) }
}
export function estimate(s: RunSpec) {
  const steps = Math.ceil(s.duration / s.step),
    samples = 1 + Math.ceil(steps / s.every)
  return { steps, samples, bytes: samples * (s.model.species.length + 1) * 8 }
}
