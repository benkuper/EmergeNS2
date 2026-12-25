export function reading(value: number | null | undefined) {
  return value == null || !Number.isFinite(value) ? '—' : Number(value.toPrecision(6)).toString()
}

export function residual(value: number | null | undefined) {
  return value == null || !Number.isFinite(value) ? '—' : value.toExponential(3)
}

export function evidenceLabel(status: string | undefined) {
  switch (status) {
    case 'witnessFound':
      return 'Verified'
    case 'noPac':
      return 'No PAC exists in this model'
    case 'provenUnsatUnderBounds':
      return 'No witness within bounds'
    case 'noWitnessWithinBudget':
    case 'unknown':
      return 'Inconclusive'
    case 'unsupported':
      return 'Unsupported'
    default:
      return status ?? 'Complete'
  }
}
