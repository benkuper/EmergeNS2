import type { RunSpec } from '@core/contracts/types'

export type SteadyRoot = {
  point: number[]
  stability?: 'stable' | 'unstable' | 'marginal'
  residual: number
  spectrum?: [number, number][]
  eigenmodes?: ({ real: number[]; imaginary: number[]; residual: number } | null)[]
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
