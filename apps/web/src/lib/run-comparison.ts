import type { ResultManifest } from '@core/contracts/types'

function normalized(value: unknown) {
  return JSON.stringify(value, (_, entry: unknown) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry
    return Object.fromEntries(Object.entries(entry).sort(([a], [b]) => a.localeCompare(b)))
  })
}

export function compareRuns(previous: ResultManifest, current: ResultManifest) {
  const before = previous.spec
  const after = current.spec
  const changes: { label: string; value: string }[] = []

  function showChange(label: string, before: string | number, after: string | number, unit = '') {
    if (before !== after) changes.push({ label, value: `${before}${unit} → ${after}${unit}` })
  }

  showChange('Method', before.method, after.method)
  showChange('Seed', before.seed, after.seed)
  showChange('Duration', before.duration, after.duration, ' s')
  showChange('Step', before.step, after.step, ' s')
  showChange('Steps per sample', before.every, after.every)
  showChange('Equilibrium threshold', before.equilibrium ?? 'Off', after.equilibrium ?? 'Off')
  showChange('Volume', before.model.volume, after.model.volume, ' L')

  const startingLevels = new Map(before.model.species.map(({ id, initial }) => [id, initial]))
  for (const { id, initial } of after.model.species) {
    const previousLevel = startingLevels.get(id)
    if (previousLevel !== undefined) showChange(`Starting ${id}`, previousLevel, initial, ' µM')
  }

  const speciesSettings = (model: typeof before.model) =>
    model.species.map(({ id, name, fixed, source, sink }) => ({ id, name, fixed, source, sink }))
  const sections = [
    ['Entities', speciesSettings(before.model), speciesSettings(after.model)],
    ['Reactions', before.model.reactions, after.model.reactions],
    ['Scheduled feeds', before.model.pulses, after.model.pulses],
    ['Spatial exchanges', before.model.exchanges ?? [], after.model.exchanges ?? []],
  ] as const
  for (const [label, before, after] of sections) {
    if (normalized(before) !== normalized(after)) changes.push({ label, value: 'Changed' })
  }

  return changes
}
