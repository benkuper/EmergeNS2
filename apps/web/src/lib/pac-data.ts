import type { Model, Reaction, Species } from '@core/contracts/types'
import type { Core, CoreSearch } from './core-search'

export type PacCore = Pick<
  Core,
  'species' | 'reactions' | 'flows' | 'margin' | 'exactFlows' | 'exactMargin'
>
type PacReport = Omit<CoreSearch, 'cores'> & { cores: PacCore[] }

export type PacNetwork = {
  species: Pick<Species, 'id' | 'name'>[]
  reactions: Pick<Reaction, 'id' | 'left' | 'right'>[]
}

export type PacCalculation = {
  revision: number
  report: PacReport
  network?: PacNetwork
}

type PacReaction = {
  id: string
  flux: number
  inputs: Map<string, number>
  outputs: Map<string, number>
}

function countSpecies(side: string[]) {
  const counts = new Map<string, number>()
  for (const id of side) counts.set(id, (counts.get(id) ?? 0) + 1)
  return counts
}

export function pacTopology(core: PacCore, network: PacNetwork) {
  const internal = new Set(core.species)
  const names = new Map(network.species.map(({ id, name }) => [id, name]))
  const channels = new Map(network.reactions.map((reaction) => [reaction.id, reaction]))
  const consumers = new Map<string, PacReaction[]>()
  const reactions = core.reactions.map((id, i): PacReaction => {
    const { left, right } = channels.get(id)!
    const flux = core.flows[i]
    const [inputs, outputs] = flux > 0 ? [left, right] : [right, left]
    const reaction = { id, flux, inputs: countSpecies(inputs), outputs: countSpecies(outputs) }
    for (const species of reaction.inputs.keys()) {
      if (!internal.has(species)) continue
      const next = consumers.get(species) ?? []
      next.push(reaction)
      consumers.set(species, next)
    }
    return reaction
  })

  // Follow each internal product to the reactions that consume it.
  const order: ({ species: string } | { reaction: PacReaction })[] = []
  const visitedSpecies = new Set<string>()
  const visitedReactions = new Set<string>()
  function visitSpecies(species: string) {
    if (visitedSpecies.has(species)) return
    visitedSpecies.add(species)
    order.push({ species })
    for (const reaction of consumers.get(species) ?? []) visitReaction(reaction)
  }
  function visitReaction(reaction: PacReaction) {
    if (visitedReactions.has(reaction.id)) return
    visitedReactions.add(reaction.id)
    order.push({ reaction })
    for (const species of reaction.outputs.keys()) {
      if (internal.has(species)) visitSpecies(species)
    }
  }
  for (const species of internal) visitSpecies(species)
  for (const reaction of reactions) visitReaction(reaction)
  return { internal, names, order }
}

export function pacNetwork(model: Model, cores: PacCore[]): PacNetwork {
  const support = new Set(cores.flatMap((core) => core.reactions))
  const reactions = model.reactions
    .filter(({ id }) => support.has(id))
    .map(({ id, left, right }) => ({ id, left, right }))
  const participants = new Set(reactions.flatMap(({ left, right }) => [...left, ...right]))
  return {
    reactions,
    species: model.species
      .filter(({ id }) => participants.has(id))
      .map(({ id, name }) => ({ id, name })),
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isSupport(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((id) => typeof id === 'string') &&
    new Set(value).size === value.length
  )
}

function isPacCore(value: unknown): value is PacCore {
  if (!isRecord(value)) return false
  const { species, reactions, flows, margin } = value
  return (
    isSupport(species) &&
    isSupport(reactions) &&
    Array.isArray(flows) &&
    flows.length === reactions.length &&
    flows.every((flow) => typeof flow === 'number' && Number.isFinite(flow) && flow !== 0) &&
    typeof margin === 'number' &&
    Number.isFinite(margin) &&
    margin > 0
  )
}

function readPacNetwork(value: unknown, cores: PacCore[]): PacNetwork | undefined {
  if (!isRecord(value)) return
  const { species, reactions } = value
  if (!Array.isArray(species) || !Array.isArray(reactions)) return
  const names = new Map<string, string>()
  for (const item of species) {
    if (
      !isRecord(item) ||
      typeof item.id !== 'string' ||
      typeof item.name !== 'string' ||
      names.has(item.id)
    )
      return
    names.set(item.id, item.name)
  }
  const knownSide = (side: unknown): side is string[] =>
    Array.isArray(side) && side.every((id) => typeof id === 'string' && names.has(id))
  const channels = new Map<string, PacNetwork['reactions'][number]>()
  for (const item of reactions) {
    if (
      !isRecord(item) ||
      typeof item.id !== 'string' ||
      channels.has(item.id) ||
      !knownSide(item.left) ||
      !knownSide(item.right)
    )
      return
    channels.set(item.id, { id: item.id, left: item.left, right: item.right })
  }
  if (
    cores.some(
      (core) =>
        core.species.some((id) => !names.has(id)) || core.reactions.some((id) => !channels.has(id)),
    )
  )
    return
  return {
    species: Array.from(names, ([id, name]) => ({ id, name })),
    reactions: [...channels.values()],
  }
}

export function readPacCalculation(value: unknown, model: Model): PacCalculation | undefined {
  if (!isRecord(value)) return
  const { revision, report } = value
  if (
    typeof revision !== 'number' ||
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    !isRecord(report)
  )
    return
  const { cores, truncated, complete, reason, supportLimit, integerFlowBound } = report
  const isPositiveInteger = (limit: unknown): limit is number =>
    typeof limit === 'number' && Number.isSafeInteger(limit) && limit >= 1
  if (
    !Array.isArray(cores) ||
    !cores.every(isPacCore) ||
    typeof truncated !== 'boolean' ||
    (complete !== undefined && typeof complete !== 'boolean') ||
    (reason !== undefined && typeof reason !== 'string') ||
    (supportLimit !== undefined && !isPositiveInteger(supportLimit)) ||
    (integerFlowBound !== undefined && !isPositiveInteger(integerFlowBound))
  )
    return
  return {
    revision,
    report: { cores, truncated, complete, reason, supportLimit, integerFlowBound },
    network:
      readPacNetwork(value.network, cores) ??
      (revision === model.revision ? readPacNetwork(pacNetwork(model, cores), cores) : undefined),
  }
}
