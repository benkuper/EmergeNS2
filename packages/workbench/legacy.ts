import type { Reaction, RunSpec, Species } from '../contracts/types'
import { example, validate } from './index'

type Fields = Record<string, unknown>

function fields(value: unknown): Fields | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Fields) : undefined
}

function entries(value: unknown, label: string): Fields[] {
  if (value == null) return []
  if (!Array.isArray(value)) throw Error(`Invalid legacy ${label}`)
  return value.map((item) => {
    const entry = fields(item)
    if (!entry) throw Error(`Invalid entry in legacy ${label}`)
    return entry
  })
}

function parameters(panel: unknown) {
  const result = new Map<string, unknown>()
  for (const { controlAddress, value } of entries(fields(panel)?.parameters, 'parameters')) {
    if (typeof controlAddress === 'string') result.set(controlAddress, value)
  }
  return result
}

function name(value: unknown, label: string) {
  if (typeof value !== 'string' || !value.trim()) throw Error(`Missing name for legacy ${label}`)
  return value
}

function number(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw Error(`Invalid legacy ${label}`)
  return value
}

function initial(value: unknown) {
  if (!Array.isArray(value)) return number(value ?? 0, 'starting concentration')
  const patches = entries(value, 'starting concentrations')
  if (patches.length !== 1 || patches[0].patch !== 0)
    throw Error('Legacy projects with spatial patches cannot be imported')
  return number(patches[0].startConcent, 'starting concentration')
}

function targetName(value: string) {
  return value
    .replace(/^\/(?:entities\/)?/i, '')
    .toLowerCase()
    .replace(/\s/g, '')
}

function savedSide(reaction: Fields, key: 'reactants' | 'products') {
  if (Object.hasOwn(reaction, key)) return entries(reaction[key], key).map((reference) => reference.ent)
  const keys = key === 'reactants' ? ['reactant1', 'reactant2'] : ['product']
  return keys.flatMap((field) => (reaction[field] == null ? [] : [reaction[field]]))
}

function editorSide(reaction: Fields, key: 'reactants' | 'products', direct: Map<string, unknown>) {
  const container = fields(reaction.containers)?.[key]
  const values = container ? parameters(container) : direct
  const address = key === 'reactants' ? /^\/reactant\d+$/ : /^\/product\d*$/
  return [...values].flatMap(([path, value]) => (address.test(path) ? [value] : []))
}

export function isLegacyProject(value: unknown) {
  const project = fields(value)
  return project?.version === undefined && fields(project?.metaData)?.version !== undefined
}

export function migrateLegacyProject(value: unknown) {
  const project = fields(value)
  const version = fields(project?.metaData)?.version
  if (!project || typeof version !== 'string' || !/^1\.\d+\.\d+$/.test(version))
    throw Error('Unsupported legacy EmergeNS file version')

  const simulation = parameters(project.simulation)
  if (simulation.get('/isSpace') === true || simulation.get('/heterogeneousSpace') === true)
    throw Error('Legacy projects with spatial patches cannot be imported')
  const snapshot = fields(project.currentSimul)
  const savedEntities = entries(snapshot?.entities, 'simulation entities')
  const savedReactions = entries(snapshot?.reactions, 'simulation reactions')
  const editorEntities = entries(fields(project.entities)?.items, 'editor entities')
  const editorReactions = entries(fields(project.reactions)?.items, 'editor reactions')
  const editorByName = new Map(editorEntities.map((entity) => [entity.niceName, parameters(entity)]))
  // Some desktop versions saved unnamed simulation entities alongside a complete editor model.
  const useSnapshot =
    savedEntities.length > 0 &&
    savedEntities.every(({ name }) => typeof name === 'string' && name.trim())
  const entities = useSnapshot
    ? savedEntities
    : editorEntities.filter(
        (entity) =>
          entity.enabled !== false && editorByName.get(entity.niceName)?.get('/enabled') !== false,
      )
  if (!entities.length) throw Error('The legacy project has no species to import')

  const names = entities.map((entity) => name(useSnapshot ? entity.name : entity.niceName, 'species'))
  if (new Set(names).size !== names.length) throw Error('Duplicate species name in legacy project')
  const validId = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/
  const usedIds = new Set(names.filter((label) => validId.test(label)))
  let nextSpeciesId = 1
  let nextReactionId = 1
  const idsByName = new Map<string, string>()
  const editorTargets = new Map<string, string | null>()
  const energies = new Map<string, number>()
  const species: Species[] = entities.map((entity, index) => {
    const label = names[index]
    const editor = editorByName.get(label)
    let id = label
    if (!validId.test(id)) {
      do id = `s${nextSpeciesId++}`
      while (usedIds.has(id))
      usedIds.add(id)
    }
    idsByName.set(label, id)
    const target = targetName(label)
    editorTargets.set(target, editorTargets.has(target) ? null : id)
    const setting = (key: string, fallback: unknown) => entity[key] ?? editor?.get(`/${key}`) ?? fallback
    energies.set(id, number(setting('freeEnergy', 0), 'free energy'))
    return {
      id,
      name: label,
      initial: initial(setting('startConcent', useSnapshot ? 0 : 0.5)),
      fixed: setting('chemostat', false) === true,
      source: number(setting('creationRate', 0.1), 'creation rate'),
      sink: number(setting('destructionRate', 0.1), 'destruction rate'),
    }
  })

  const reactionNames: Record<string, string> = {}
  const resolve = (reference: unknown, reaction: string, fromEditor: boolean) => {
    const label = name(reference, `species reference in ${reaction}`)
    const id = fromEditor ? editorTargets.get(targetName(label)) : idsByName.get(label)
    if (!id) throw Error(`Unknown or ambiguous legacy species “${label}” in reaction “${reaction}”`)
    return id
  }
  const reactionId = () => {
    let id: string
    do id = `r${nextReactionId++}`
    while (usedIds.has(id))
    return id
  }
  // The saved simulation holds the computed rates and active network. Older projects can
  // have no saved reaction list, in which case the editor contains the reaction definitions.
  const reactions: Reaction[] =
    useSnapshot && savedReactions.length
      ? savedReactions.map((reaction) => {
          const label = name(reaction.name, 'reaction')
          const id = reactionId()
          reactionNames[id] = label
          return {
            id,
            left: savedSide(reaction, 'reactants').map((ref) => resolve(ref, label, false)),
            right: savedSide(reaction, 'products').map((ref) => resolve(ref, label, false)),
            rate: number(reaction.assocRate, 'association rate'),
            reverse:
              reaction.isReversible === false ? 0 : number(reaction.dissocRate, 'dissociation rate'),
          }
        })
      : editorReactions.flatMap((reaction) => {
          const params = parameters(reaction)
          if (reaction.enabled === false || params.get('/enabled') === false) return []
          const label = name(reaction.niceName, 'reaction')
          const left = editorSide(reaction, 'reactants', params).map((ref) => resolve(ref, label, true))
          const right = editorSide(reaction, 'products', params).map((ref) => resolve(ref, label, true))
          const sideEnergy = (side: string[]) =>
            simulation.get('/ignoreFreeEnergy') === true
              ? 0
              : side.reduce((total, id) => total + (energies.get(id) ?? 0), 0)
          const leftEnergy = sideEnergy(left)
          const rightEnergy = sideEnergy(right)
          const barrier =
            simulation.get('/ignoreBarriers') === true
              ? 0
              : number(params.get('/energyBarrier') ?? 1, 'energy barrier')
          const activation = barrier + Math.max(leftEnergy, rightEnergy)
          const id = reactionId()
          reactionNames[id] = label
          return [
            {
              id,
              left,
              right,
              rate: Math.exp(leftEnergy - activation),
              reverse: params.get('/reversible') === false ? 0 : Math.exp(rightEnergy - activation),
            },
          ]
        })

  const mode = simulation.get('/concentrationMode')
  const stochastic =
    mode == null ? simulation.get('/stochasticity') === true : mode === 'Stochastic' || mode === 1
  const method = simulation.get('/gillespieMode') === true ? 'ssa' : stochastic ? 'noise' : 'euler'
  if (method !== 'ssa' && (mode === 'Off' || mode === 2))
    throw Error('The legacy project has no enabled simulation method')
  const duration = number(simulation.get('/totalTime') ?? 1, 'duration')
  const step = number(simulation.get('/dt') ?? 0.01, 'time step')
  const checkpoints = number(simulation.get('/checkpoints') ?? 100, 'checkpoint count')
  if (step <= 0 || !Number.isInteger(checkpoints) || checkpoints <= 0)
    throw Error('Invalid legacy time step or checkpoint count')
  const steps = duration / step
  // Desktop volume multiplies concentration directly to get counts. The new engine uses litres.
  const legacyVolume = number(simulation.get('/volume') ?? 1, 'volume')
  const volume = legacyVolume / 6.02214076e17
  if (method === 'ssa' && legacyVolume > 0) {
    for (const entity of species) {
      // Desktop casts its float product to an integer. Preserve that starting count if rounding differs.
      const count = Math.floor(Math.fround(Math.fround(entity.initial) * Math.fround(legacyVolume)))
      if (entity.initial >= 0 && Math.round(entity.initial * (volume * 6.02214076e17)) !== count)
        entity.initial = count / legacyVolume
    }
  }
  const spec: RunSpec = {
    version: 1,
    method,
    seed: example.seed,
    duration,
    step,
    every: Math.max(1, Math.floor(steps / checkpoints), Math.ceil(Math.ceil(steps) / 9997)),
    model: { revision: 1, unit: 'µM', volume, species, reactions, pulses: [] },
  }
  const settings = parameters(project.settings)
  if (settings.get('/fixSeedOfRandomGenerator') === true) {
    const seed = String(settings.get('/seedOfRandomGenerator') ?? '1234')
      .trim()
      .replace(/^0+(?=\d)/, '')
    if (/^\d{1,19}$/.test(seed)) spec.seed = seed
  }
  if (method === 'euler' && simulation.get('/detectEquil') === true) {
    const tolerance = number(simulation.get('/eps') ?? 0.0001, 'equilibrium tolerance')
    if (tolerance > 0) spec.equilibrium = tolerance
  }
  return { version: 1, spec: validate(spec), 'ui.reactionNames': reactionNames }
}
