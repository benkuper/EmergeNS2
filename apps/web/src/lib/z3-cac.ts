import type { Model } from '@core/contracts/types'
import {
  checkSupports,
  initialize,
  inIntegerRange,
  integer,
  integerQuery,
  productionTerm,
  usedReactions,
  variables,
  type Evaluate,
  type VerificationRequest,
  type Z3Result,
} from './z3'

type Fraction = { numerator: bigint; denominator: bigint }

function gcd(a: bigint, b: bigint): bigint {
  while (b) [a, b] = [b, a % b]
  return a < 0n ? -a : a
}

function fraction(numerator: bigint, denominator = 1n): Fraction {
  const factor = gcd(numerator, denominator)
  return { numerator: numerator / factor, denominator: denominator / factor }
}

function decimal(value: number): Fraction {
  const [mantissa, power = '0'] = String(value).split('e')
  const [whole, digits = ''] = mantissa.split('.')
  const exponent = Number(power) - digits.length
  const numerator = BigInt(whole + digits)
  return exponent >= 0
    ? fraction(numerator * 10n ** BigInt(exponent))
    : fraction(numerator, 10n ** BigInt(-exponent))
}

const product = (a: Fraction, b: Fraction) =>
  fraction(a.numerator * b.numerator, a.denominator * b.denominator)
const subtract = (a: Fraction, b: Fraction) =>
  fraction(a.numerator * b.denominator - b.numerator * a.denominator, a.denominator * b.denominator)
const negated = (a: Fraction) => ({ numerator: -a.numerator, denominator: a.denominator })
const exactString = (a: Fraction) =>
  a.denominator === 1n ? String(a.numerator) : `${a.numerator}/${a.denominator}`

export function solveCac(
  { bound, gridDenominator, supports: requested }: Extract<VerificationRequest, { kind: 'cac' }>,
  model: Model,
  evaluate: Evaluate,
): Z3Result {
  if (!inIntegerRange(gridDenominator, 1, Number.MAX_SAFE_INTEGER) ||
    !Number.isSafeInteger(bound * gridDenominator))
    throw Error('Choose a positive grid whose upper index is a safe integer.')
  const grid = BigInt(gridDenominator)
  const supports = checkSupports(model, requested)
  const reactions = usedReactions(supports)
  const ids = model.species.filter((item) => !item.fixed).map((item) => item.id)
  const names = variables(ids)
  const fixed = new Map(
    model.species.filter((item) => item.fixed).map((item) => [item.id, decimal(item.initial)]),
  )
  const fluxNames = new Map([...reactions.keys()].map((id, index) => [id, `flow${index}`]))
  const upper = bound * gridDenominator
  const commands: string[] = []
  for (const name of names.values())
    commands.push(`(declare-const ${name} Int)`, `(assert (and (>= ${name} 1) (<= ${name} ${upper})))`)

  const monomial = (side: string[], rate: number) => {
    let coefficient = decimal(rate)
    const factors: string[] = []
    for (const id of side) {
      const concentration = fixed.get(id)
      if (concentration) coefficient = product(coefficient, concentration)
      else {
        coefficient = fraction(coefficient.numerator, coefficient.denominator * grid)
        factors.push(names.get(id)!)
      }
    }
    return { coefficient, factors }
  }
  const terms = [...reactions].map(([id, r]) => ({
    id,
    forward: monomial(r.left, r.rate),
    reverse: monomial(r.right, r.reverse),
  }))
  // A positive common scale clears denominators without changing any flux or production sign.
  let scale = 1n
  for (const { forward, reverse } of terms)
    for (const {
      coefficient: { denominator },
    } of [forward, reverse])
      scale = (scale / gcd(scale, denominator)) * denominator
  const encode = ({ coefficient, factors }: ReturnType<typeof monomial>) => {
    const scaled = integer(coefficient.numerator * (scale / coefficient.denominator))
    return factors.length && coefficient.numerator !== 0n ? `(* ${scaled} ${factors.join(' ')})` : scaled
  }
  for (const { id, forward, reverse } of terms) {
    const name = fluxNames.get(id)!
    commands.push(
      `(define-fun ${name} () Int (- ${encode(forward)} ${encode(reverse)}))`,
      `(assert (distinct ${name} 0))`,
    )
  }
  for (const support of supports)
    for (const id of support.species)
      commands.push(`(assert (> ${productionTerm(id, support.reactions, fluxNames)} 0))`)
  initialize(evaluate, 'QF_NIA', commands)

  const answer = integerQuery(evaluate, [...names.values()])
  if (answer.status === 'unsat') return { status: 'provenUnsatUnderBounds' }
  if (answer.status === 'unknown') return answer
  const values = new Map<string, Fraction>()
  for (const [id, name] of names) {
    const value = answer.values.get(name)
    if (!inIntegerRange(value, 1, upper))
      return { status: 'unknown', reason: 'Z3 returned a concentration outside the grid.' }
    values.set(id, fraction(BigInt(value), grid))
  }

  // Re-evaluate the original mass-action law using the reported concentrations and exact rational arithmetic.
  const rateAt = (side: string[], rate: number) =>
    side.reduce((value, id) => product(value, (values.get(id) ?? fixed.get(id))!), decimal(rate))
  const fluxes = new Map(
    [...reactions].map(([id, r]) => [id, subtract(rateAt(r.left, r.rate), rateAt(r.right, r.reverse))]),
  )
  if ([...fluxes.values()].some((flux) => flux.numerator === 0n))
    return { status: 'unknown', reason: 'The returned CAC witness has a zero net flux.' }
  let minimum: Fraction | undefined
  for (const { species, reactions } of supports) {
    const production = new Map(Array.from(species, (id) => [id, fraction(0n)]))
    for (const reaction of reactions) {
      const flux = fluxes.get(reaction.id)!
      for (const id of reaction.left)
        if (species.has(id)) production.set(id, subtract(production.get(id)!, flux))
      for (const id of reaction.right)
        if (species.has(id)) production.set(id, subtract(production.get(id)!, negated(flux)))
    }
    for (const value of production.values()) {
      if (value.numerator <= 0n)
        return { status: 'unknown', reason: 'The returned CAC witness failed verification.' }
      if (!minimum || subtract(value, minimum).numerator < 0n) minimum = value
    }
  }
  return {
    status: 'witnessFound',
    concentrations: Object.fromEntries([...values].map(([id, value]) => [id, exactString(value)])),
    fluxes: Object.fromEntries([...fluxes].map(([id, value]) => [id, exactString(value)])),
    minimumProduction: exactString(minimum!),
  }
}
