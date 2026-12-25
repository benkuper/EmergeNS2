import type { Model } from '@core/contracts/types'
import {
  checkPacWitness,
  checkSupports,
  exactIntegerQuery,
  initialize,
  inIntegerRange,
  productionTerm,
  signedRange,
  sum,
  variables,
  wireInteger,
  type DiscoveryRequest,
  type DiscoveryResult,
  type Evaluate,
} from './z3'

export function discoverCores(
  { bound, maxSize, limit }: DiscoveryRequest,
  model: Model,
  evaluate: Evaluate,
  publish: (result: DiscoveryResult) => void,
): DiscoveryResult {
  if (
    (maxSize !== undefined && !inIntegerRange(maxSize, 2, Number.MAX_SAFE_INTEGER)) ||
    (limit !== undefined && !inIntegerRange(limit, 1, Number.MAX_SAFE_INTEGER))
  )
    throw Error('Set valid positive search bounds or leave them blank.')
  const result: DiscoveryResult = { status: 'discovery', cores: [], completeUnderBounds: false }
  const species = variables(model.species.filter((item) => !item.fixed).map((item) => item.id))
  if (!species.size || !model.reactions.length) return { ...result, completeUnderBounds: true }
  const fluxes = variables(
    model.reactions.map((reaction) => reaction.id),
    species.size,
  )
  const names = [...species.values(), ...fluxes.values()]
  const commands = names.map((name) => `(declare-const ${name} Int)`)
  for (const [id, flag] of species) {
    commands.push(`(assert (and (>= ${flag} 0) (<= ${flag} 1)))`)
    commands.push(`(assert (=> (= ${flag} 1) (> ${productionTerm(id, model.reactions, fluxes)} 0)))`)
  }
  for (const reaction of model.reactions) {
    const flux = fluxes.get(reaction.id)!
    commands.push(signedRange(reaction, flux, bound))
    for (const side of [reaction.left, reaction.right]) {
      const members = [...new Set(side)].flatMap((id) => (species.has(id) ? [species.get(id)!] : []))
      commands.push(`(assert (=> (distinct ${flux} 0) (> ${sum(members)} 0)))`)
    }
  }
  commands.push(`(assert (> ${sum([...species.values()])} 0))`)
  const size = sum([
    ...species.values(),
    ...[...fluxes.values()].map((flux) => `(ite (= ${flux} 0) 0 1)`),
  ])
  if (maxSize !== undefined) commands.push(`(assert (<= ${size} ${maxSize}))`)
  initialize(evaluate, 'QF_LIA', commands)

  function constrain(commands: string) {
    if (evaluate(commands).trim()) throw Error('Z3 could not update the search constraints.')
  }
  while (true) {
    const answer = exactIntegerQuery(evaluate, names)
    if (answer.status === 'unsat') return { ...result, completeUnderBounds: true }
    if (answer.status === 'unknown') return { ...result, reason: answer.reason }
    if (result.cores.length === limit) return { ...result, reason: 'Result limit reached.' }

    // Restrict each refinement to subsets of the current witness. An unsat
    // check here establishes inclusion minimality without sweeping sizes.
    let values = answer.values
    while (true) {
      const missing = names.filter((name) => values.get(name) === 0n)
      constrain(
        [
          '(push)',
          ...missing.map((name) => `(assert (= ${name} 0))`),
          `(assert (< ${size} ${names.length - missing.length}))`,
        ].join('\n'),
      )
      const smaller = exactIntegerQuery(evaluate, names)
      constrain('(pop)')
      if (smaller.status === 'unknown') return { ...result, reason: smaller.reason }
      if (smaller.status === 'unsat') break
      values = smaller.values
    }
    const support = {
      species: [...species].filter(([, flag]) => values.get(flag) === 1n).map(([id]) => id),
      reactions: [...fluxes].filter(([, flux]) => values.get(flux) !== 0n).map(([id]) => id),
    }
    if (
      [...species.values()].some((flag) => values.get(flag) !== 0n && values.get(flag) !== 1n) ||
      (maxSize !== undefined && support.species.length + support.reactions.length > maxSize) ||
      result.cores.some(
        (core) =>
          core.species.every((id) => support.species.includes(id)) &&
          core.reactions.every((id) => support.reactions.includes(id)),
      )
    )
      return { ...result, reason: 'Z3 returned an invalid support.' }
    const witness = Object.fromEntries(support.reactions.map((id) => [id, values.get(fluxes.get(id)!)!]))
    const minimumProduction = checkPacWitness(checkSupports(model, [support]), witness, bound)
    if (minimumProduction === null)
      return { ...result, reason: 'The returned PAC witness failed verification.' }
    result.cores.push({
      ...support,
      witness: Object.fromEntries(
        Object.entries(witness).map(([id, value]) => [id, wireInteger(value)]),
      ),
      minimumProduction: wireInteger(minimumProduction),
    })
    publish(result)
    const blocked = [
      ...support.species.map((id) => species.get(id)),
      ...support.reactions.map((id) => fluxes.get(id)),
    ]
    constrain(`(assert (or ${blocked.map((name) => `(= ${name} 0)`).join(' ')}))`)
  }
}
