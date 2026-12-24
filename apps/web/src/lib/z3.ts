import type { Model, Reaction, RunSpec } from '@core/contracts/types'
import { validate } from '@core/workbench'

export type PacSupport = { species: string[]; reactions: string[] }
export type VerificationRequest = { spec: RunSpec; bound: number } & (
  | { kind: 'pac' | 'multi-pac'; supports: PacSupport[] }
  | { kind: 'cac'; supports: PacSupport[]; gridDenominator: number }
)
export type DiscoveryRequest = {
  kind: 'discover'
  spec: RunSpec
  bound: number
  maxSize: number
  limit: number
}
export type Z3Request = VerificationRequest | DiscoveryRequest
type PacWitness = { witness: Record<string, number>; minimumProduction: number }
export type DiscoveredCore = PacSupport & PacWitness
export type DiscoveryResult = {
  status: 'discovery'
  cores: DiscoveredCore[]
  completeUnderBounds: boolean
  reason?: string
}
export type Z3Result =
  | DiscoveryResult
  | ({ status: 'witnessFound' } & PacWitness)
  | {
      status: 'witnessFound'
      concentrations: Record<string, string>
      fluxes: Record<string, string>
      minimumProduction: string
    }
  | { status: 'provenUnsatUnderBounds' }
  | { status: 'unknown'; reason: string }
export type Z3Job = { moduleUrl: string; request: Z3Request }
export type Z3Update = { result: Z3Result; done: boolean }
export type Evaluate = (commands: string) => string

export function inIntegerRange(value: number | undefined, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
}

export function checkModel({ spec, bound }: Z3Request) {
  const { model } = validate(spec)
  if (
    model.pulses.length ||
    model.exchanges?.length ||
    model.species.length > 64 ||
    model.reactions.length > 128
  )
    throw Error(
      'Z3 core analysis requires an autonomous single-patch model with at most 64 species and 128 reactions.',
    )
  if (!inIntegerRange(bound, 1, 100)) throw Error('Set an integer bound from 1 to 100.')
  return model
}

type CheckedSupport = { species: Set<string>; reactions: Reaction[] }

export function checkSupports(model: Model, supports: PacSupport[]) {
  if (!inIntegerRange(supports.length, 1, 16)) throw Error('Choose one to sixteen supports.')
  const dynamicIds = new Set(model.species.filter((item) => !item.fixed).map((item) => item.id))
  const reactionById = new Map(model.reactions.map((reaction) => [reaction.id, reaction]))
  return supports.map((support): CheckedSupport => {
    const species = new Set(support.species)
    if (
      !species.size ||
      species.size !== support.species.length ||
      support.species.some((id) => !dynamicIds.has(id)) ||
      !support.reactions.length ||
      new Set(support.reactions).size !== support.reactions.length
    )
      throw Error('Select distinct dynamic species and reactions for each support.')
    const reactions = support.reactions.map((id) => {
      const reaction = reactionById.get(id)
      if (
        !reaction ||
        !reaction.left.some((id) => species.has(id)) ||
        !reaction.right.some((id) => species.has(id))
      )
        throw Error('Every reaction must use a supported species on each side.')
      return reaction
    })
    return { species, reactions }
  })
}

export function usedReactions(supports: CheckedSupport[]) {
  return new Map(supports.flatMap((support) => support.reactions.map((r) => [r.id, r] as const)))
}

export const integer = (value: number | bigint) => (value < 0 ? `(- ${-value})` : String(value))
export const sum = (terms: string[]) => (terms.length ? `(+ 0 ${terms.join(' ')})` : '0')
export const variables = (ids: Iterable<string>, offset = 0) =>
  new Map(Array.from(ids, (id, index) => [id, `v${offset + index}`]))

export function productionTerm(id: string, reactions: Iterable<Reaction>, names: Map<string, string>) {
  const terms: string[] = []
  for (const reaction of reactions) {
    const coefficient =
      reaction.right.filter((item) => item === id).length -
      reaction.left.filter((item) => item === id).length
    if (coefficient) terms.push(`(* ${integer(coefficient)} ${names.get(reaction.id)})`)
  }
  return sum(terms)
}

export function signedRange(reaction: Reaction, name: string, bound: number) {
  return `(assert (and (>= ${name} ${integer(reaction.reverse ? -bound : 0)}) (<= ${name} ${reaction.rate ? bound : 0})))`
}

export function initialize(evaluate: Evaluate, logic: 'QF_LIA' | 'QF_NIA', commands: string[]) {
  const output = evaluate(
    ['(set-option :rlimit 1000000)', `(set-logic ${logic})`, ...commands].join('\n'),
  )
  if (output.trim()) throw Error('Z3 could not initialize the bounded constraints.')
}

export function integerQuery(evaluate: Evaluate, names: string[]) {
  const status = evaluate('(check-sat)').trim()
  if (status === 'unsat') return { status } as const
  if (status !== 'sat')
    return { status: 'unknown', reason: 'Z3 did not complete the bounded check.' } as const

  const output = evaluate(`(get-value (${names.join(' ')}))`).trim()
  const pair = /\(\s*(v\d+)\s+(\d+|\(\s*-\s+\d+\s*\))\s*\)/g
  const entries = Array.from(
    output.matchAll(pair),
    ([, name, value]) => [name, Number(value.replace(/[()\s]/g, ''))] as const,
  )
  const values = new Map(entries)
  if (
    !output.startsWith('(') ||
    !output.endsWith(')') ||
    output.slice(1, -1).replace(pair, '').trim() ||
    entries.length !== names.length ||
    values.size !== names.length ||
    names.some((name) => !Number.isSafeInteger(values.get(name)))
  )
    return { status: 'unknown', reason: 'Z3 returned an unreadable witness.' } as const
  return { status, values } as const
}

export function checkPacWitness(
  supports: CheckedSupport[],
  witness: Record<string, number>,
  bound: number,
) {
  let minimum = Infinity
  for (const { species, reactions } of supports) {
    const production = new Map(Array.from(species, (id) => [id, 0]))
    for (const reaction of reactions) {
      const flux = witness[reaction.id]
      if (
        !Number.isInteger(flux) ||
        !flux ||
        Math.abs(flux) > bound ||
        !(flux > 0 ? reaction.rate : reaction.reverse)
      )
        return null
      for (const id of reaction.left) if (species.has(id)) production.set(id, production.get(id)! - flux)
      for (const id of reaction.right)
        if (species.has(id)) production.set(id, production.get(id)! + flux)
    }
    minimum = Math.min(minimum, ...production.values())
  }
  return minimum > 0 ? minimum : null
}

export function solvePac(request: VerificationRequest, model: Model, evaluate: Evaluate): Z3Result {
  const supports = checkSupports(model, request.supports)
  const reactions = usedReactions(supports)
  const names = variables(reactions.keys())
  const commands: string[] = []
  for (const [id, reaction] of reactions) {
    const name = names.get(id)!
    commands.push(
      `(declare-const ${name} Int)`,
      signedRange(reaction, name, request.bound),
      `(assert (distinct ${name} 0))`,
    )
  }
  for (const support of supports)
    for (const id of support.species)
      commands.push(`(assert (> ${productionTerm(id, support.reactions, names)} 0))`)
  initialize(evaluate, 'QF_LIA', commands)
  const answer = integerQuery(evaluate, [...names.values()])
  if (answer.status === 'unsat') return { status: 'provenUnsatUnderBounds' }
  if (answer.status === 'unknown') return answer

  const witness = Object.fromEntries([...names].map(([id, name]) => [id, answer.values.get(name)!]))
  const minimumProduction = checkPacWitness(supports, witness, request.bound)
  if (minimumProduction === null)
    return { status: 'unknown', reason: 'The returned PAC witness failed verification.' }
  return { status: 'witnessFound', witness, minimumProduction }
}
