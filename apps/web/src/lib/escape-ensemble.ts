import type { RunSpec } from '@core/contracts/types'

export const maxEscapeTrials = 2048
export const escapeAnalysisLimitSeconds = 60

export type EscapeRequest = {
  kind: 'escape'
  level: number
  trials: number
  bins: number
  speciesId?: string
  direction?: string
  startIndex?: number
}
type Trial = { index: number; seed: string; time: number | null; censored: boolean }
export type EscapeProgress = { completed: number; total: number; histogram: number[]; censored: number; horizon: number }
type EscapeReport = {
  spec: RunSpec
  request: EscapeRequest
  version: string
  evidence: {
    trials: Trial[]
    histogram: number[]
    censored: number
    horizon: number
    binWidth: number
  }
}
export type EscapeEvidence = EscapeReport['evidence']

export function runEscapeEnsemble(
  spec: RunSpec,
  request: EscapeRequest,
  analyze: (spec: string, request: string) => string,
  publish: (progress: EscapeProgress) => void,
) {
  const { trials, bins, startIndex = 0 } = request
  const last = startIndex + trials - 1
  if (!Number.isInteger(trials) || trials < 1 || trials > maxEscapeTrials)
    throw Error(`Choose between 1 and ${maxEscapeTrials} trials.`)
  if (!Number.isInteger(bins) || bins < 1 || bins > 128)
    throw Error('Choose between 1 and 128 histogram bins.')
  if (!Number.isInteger(startIndex) || startIndex < 0 || last > 0xffff_ffff)
    throw Error('Trial indices exceed the supported range.')
  if (BigInt(spec.seed) + BigInt(last) > 9_999_999_999_999_999_999n)
    throw Error('Trial seed exceeds the 19-digit limit.')

  const steps = Math.ceil(spec.duration / spec.step)
  const batchSize = Math.min(32, Math.max(1, Math.floor(200_000 / steps)))
  const serialized = JSON.stringify(spec)
  let report: EscapeReport | undefined
  const histogram = Array<number>(bins).fill(0)
  const observations: Trial[] = []
  let censored = 0
  for (let done = 0; done < trials;) {
    const count = Math.min(batchSize, trials - done)
    const start = startIndex + done
    const part: EscapeReport = JSON.parse(
      analyze(serialized, JSON.stringify({ ...request, trials: count, startIndex: start })),
    )
    const evidence = part.evidence
    if (
      evidence.trials.length !== count ||
      evidence.histogram.length !== bins ||
      evidence.histogram.reduce((a, b) => a + b, evidence.censored) !== count ||
      evidence.trials.some((trial, i) => trial.index !== start + i)
    )
      throw Error('Inconsistent escape trial counts.')
    for (const [i, value] of evidence.histogram.entries()) histogram[i] += value
    censored += evidence.censored
    observations.push(...evidence.trials)
    done += count
    publish({ completed: done, total: trials, histogram: [...histogram], censored, horizon: spec.duration })
    report = part
  }
  return {
    ...report!,
    request,
    evidence: { ...report!.evidence, histogram, censored, trials: observations },
  }
}
