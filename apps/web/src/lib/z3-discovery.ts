import type { Model } from '@core/contracts/types'
import {
  checkPacWitness,
  checkSupports,
  initialize,
  inIntegerRange,
  integerQuery,
  productionTerm,
  signedRange,
  sum,
  variables,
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
  if (!inIntegerRange(maxSize, 2, 16) || !inIntegerRange(limit, 1, 32))
    throw Error('Set a support size from 2 to 16 and a result limit from 1 to 32.')
  const species = variables(model.species.filter((item) => !item.fixed).map((item) => item.id))
  if (!species.size) throw Error('Discovery requires a dynamic species.')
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
  initialize(evaluate, 'QF_LIA', commands)

  const result: DiscoveryResult = { status: 'discovery', cores: [], completeUnderBounds: false }
  const exclusions: string[] = []
  // Exhaust smaller supports first. Block each found support and every superset, regardless of flux signs.
  for (let total = 2; total <= Math.min(maxSize, names.length); total++) {
    evaluate(['(push)', `(assert (= ${size} ${total}))`, ...exclusions].join('\n'))
    while (true) {
      const answer = integerQuery(evaluate, names)
      if (answer.status === 'unsat') break
      if (answer.status === 'unknown') return { ...result, reason: answer.reason }
      const support = {
        species: [...species].filter(([, flag]) => answer.values.get(flag) === 1).map(([id]) => id),
        reactions: [...fluxes].filter(([, flux]) => answer.values.get(flux) !== 0).map(([id]) => id),
      }
      if (
        !support.species.length ||
        !support.reactions.length ||
        support.species.length + support.reactions.length !== total ||
        [...species.values()].some((flag) => !inIntegerRange(answer.values.get(flag), 0, 1)) ||
        result.cores.some(
          (core) =>
            core.species.every((id) => support.species.includes(id)) &&
            core.reactions.every((id) => support.reactions.includes(id)),
        )
      )
        return { ...result, reason: 'Z3 returned an invalid support.' }
      const witness = Object.fromEntries(
        support.reactions.map((id) => [id, answer.values.get(fluxes.get(id)!)!]),
      )
      const minimumProduction = checkPacWitness(checkSupports(model, [support]), witness, bound)
      if (minimumProduction === null)
        return { ...result, reason: 'The returned PAC witness failed verification.' }
      result.cores.push({ ...support, witness, minimumProduction })
      publish(result)
      if (result.cores.length === limit) return { ...result, reason: 'Result limit reached.' }

      const blocked = [
        ...support.species.map((id) => species.get(id)),
        ...support.reactions.map((id) => fluxes.get(id)),
      ]
      const exclusion = `(assert (or ${blocked.map((name) => `(= ${name} 0)`).join(' ')}))`
      evaluate(exclusion)
      exclusions.push(exclusion)
    }
    evaluate('(pop)')
  }
  return { ...result, completeUnderBounds: true }
}
