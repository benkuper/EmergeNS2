import type { RunSpec } from '@core/contracts/types'
import { validate } from '@core/workbench'

export type PacSupport = { species: string[]; reactions: string[] }
export type PacRequest = { kind: 'pac'; spec: RunSpec; supports: [PacSupport]; bound: number }
export type PacResult =
  | { status: 'witnessFound'; witness: Record<string, number>; minimumProduction: number }
  | { status: 'provenUnsatUnderBounds' }
  | { status: 'unknown'; reason: string }

export type PacJob = { moduleUrl: string; request: PacRequest }

export function validPacBound(bound: number | undefined): bound is number {
  return typeof bound === 'number' && Number.isInteger(bound) && bound >= 1 && bound <= 100
}

export function checkPacRequest({ spec, supports: [support], bound }: PacRequest) {
  const { model } = validate(spec)
  if (
    model.pulses.length ||
    model.exchanges?.length ||
    model.species.length > 64 ||
    model.reactions.length > 128
  )
    throw Error(
      'PAC verification requires an autonomous single-patch model with at most 64 species and 128 reactions.',
    )
  if (!validPacBound(bound)) throw Error('Set an integer flux bound from 1 to 100.')

  const species = new Set(support.species)
  const dynamicIds = new Set(model.species.filter((item) => !item.fixed).map((item) => item.id))
  const reactionById = new Map(model.reactions.map((reaction) => [reaction.id, reaction]))
  if (
    !species.size ||
    species.size !== support.species.length ||
    support.species.some((id) => !dynamicIds.has(id)) ||
    !support.reactions.length ||
    new Set(support.reactions).size !== support.reactions.length
  )
    throw Error('Select distinct dynamic species and reactions for PAC verification.')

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
  return { species, reactions, bound }
}

const integer = (value: number) => (value < 0 ? `(- ${-value})` : String(value))
const count = (side: string[], id: string) => side.filter((item) => item === id).length

export function solvePac(
  { species, reactions, bound }: ReturnType<typeof checkPacRequest>,
  evaluate: (commands: string) => string,
): PacResult {
  const names = reactions.map((_, index) => `v${index}`)
  // Z3's elapsed-time option starts a thread. Use its work limit and the worker's deadline.
  const code = ['(set-option :rlimit 1000000)', '(set-logic QF_LIA)']
  for (const [index, reaction] of reactions.entries()) {
    const name = names[index]
    code.push(
      `(declare-const ${name} Int)`,
      `(assert (and (>= ${name} ${integer(-bound)}) (<= ${name} ${bound}) (distinct ${name} 0)))`,
    )
    if (!reaction.reverse) code.push(`(assert (> ${name} 0))`)
    if (!reaction.rate) code.push(`(assert (< ${name} 0))`)
  }
  for (const id of species) {
    const terms = reactions.map((reaction, index) => {
      const coefficient = count(reaction.right, id) - count(reaction.left, id)
      return `(* ${integer(coefficient)} ${names[index]})`
    })
    code.push(`(assert (> (+ 0 ${terms.join(' ')}) 0))`)
  }

  const status = evaluate([...code, '(check-sat)'].join('\n')).trim()
  if (status === 'unsat') return { status: 'provenUnsatUnderBounds' }
  if (status !== 'sat') return { status: 'unknown', reason: 'Z3 did not complete the bounded check.' }

  const values = evaluate(`(get-value (${names.join(' ')}))`).trim()
  const pair = /\(\s*(v\d+)\s+(\d+|\(\s*-\s+\d+\s*\))\s*\)/g
  const entries = Array.from(
    values.matchAll(pair),
    ([, name, value]) => [name, Number(value.replace(/[()\s]/g, ''))] as const,
  )
  const byName = new Map(entries)
  if (
    !values.startsWith('(') ||
    !values.endsWith(')') ||
    values.slice(1, -1).replace(pair, '').trim() ||
    entries.length !== names.length ||
    byName.size !== names.length
  )
    return { status: 'unknown', reason: 'Z3 returned an unreadable witness.' }

  // Verify the witness from the original reaction sides and rates independently of the SMT expression.
  const production = new Map(Array.from(species, (id) => [id, 0]))
  const witness: [string, number][] = []
  for (const [index, reaction] of reactions.entries()) {
    const flux = byName.get(names[index]) ?? 0
    if (
      !Number.isInteger(flux) ||
      !flux ||
      Math.abs(flux) > bound ||
      !(flux > 0 ? reaction.rate : reaction.reverse)
    )
      return { status: 'unknown', reason: 'Z3 returned a witness outside the allowed fluxes.' }
    witness.push([reaction.id, flux])
    for (const id of reaction.left) if (species.has(id)) production.set(id, production.get(id)! - flux)
    for (const id of reaction.right) if (species.has(id)) production.set(id, production.get(id)! + flux)
  }
  const minimumProduction = Math.min(...production.values())
  if (minimumProduction <= 0)
    return {
      status: 'unknown',
      reason: 'The returned witness does not produce every supported species.',
    }
  return { status: 'witnessFound', witness: Object.fromEntries(witness), minimumProduction }
}
