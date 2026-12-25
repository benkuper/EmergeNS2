import type { Model, RunSpec } from '@core/contracts/types'

export const unstableMarker = '🤪'

export type Eigenmode = { real: number[]; imaginary: number[]; residual: number }
export type Stability = 'stable' | 'marginal' | 'unstable'
export const speciesResponseLabel = {
  returns: 'Returns to equilibrium',
  leaves: 'Moves away from equilibrium',
  marginal: 'Marginal response',
  conserved: 'Changes a conserved total',
  fixed: 'Fixed concentration',
  unknown: 'Response unavailable',
}
export type SpeciesResponse = keyof typeof speciesResponseLabel

export type SteadyRoot = {
  point: number[]
  stability?: Stability
  residual: number
  spectrum?: [number, number][]
  eigenmodes?: (Eigenmode | null)[]
  speciesResponses?: SpeciesResponse[]
}

export function isGrowingMode(real: number) {
  return real > 1e-7
}

export function steadyModelSignature(model: Model) {
  // A root supplies every dynamic starting level. Fixed levels are model inputs.
  return JSON.stringify({
    unit: model.unit,
    volume: model.volume,
    species: model.species.map(({ id, initial, fixed, source, sink }) => ({
      id,
      fixed,
      initial: fixed ? initial : undefined,
      source,
      sink,
    })),
    reactions: model.reactions.map(({ id, left, right, rate, reverse }) => ({
      id,
      left,
      right,
      rate,
      reverse,
    })),
    pulses: model.pulses.map(({ speciesId, step, amount }) => ({ speciesId, step, amount })),
    exchanges: (model.exchanges ?? []).map(({ a, b, va, vb, k }) => ({ a, b, va, vb, k })),
  })
}

export function polynomialRoots(
  species: RunSpec['model']['species'],
  evidence: {
    variables?: string[]
    roots?: { point: number | number[]; residual: number }[]
  },
): SteadyRoot[] {
  const variables = evidence.variables ?? species.filter((item) => !item.fixed).map(({ id }) => id)
  return (evidence.roots ?? []).flatMap((root) => {
    const values = [root.point].flat()
    const levels = new Map(variables.map((id, i) => [id, values[i]]))
    const point = species.map((item) => (item.fixed ? item.initial : (levels.get(item.id) ?? NaN)))
    return point.every(Number.isFinite) ? [{ point, residual: root.residual }] : []
  })
}

export function mergeSteadyRoots(numerical: SteadyRoot[], polynomial: SteadyRoot[]) {
  const matched = new Set<number>()
  const additional = polynomial.filter(({ point }) => {
    const match = numerical.findIndex(
      (root, i) =>
        !matched.has(i) &&
        root.point.length === point.length &&
        root.point.every((value, j) => Math.abs(value - point[j]) < 1e-6),
    )
    if (match === -1) return true
    matched.add(match)
    return false
  })
  return [...numerical, ...additional]
}
