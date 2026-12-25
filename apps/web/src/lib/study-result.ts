import type { RunSpec } from '@core/contracts/types'
import type { EscapeEvidence, EscapeRequest } from './escape-ensemble'
import type { SteadyRoot } from './steady-results'
import type { PacSupport } from './z3'

export type StudyKind = 'steady' | 'cores' | 'escape' | 'path'
export type StudyRequest =
  | { kind: 'steady' | 'cores' }
  | EscapeRequest
  | { kind: 'path'; endpoint: number | number[]; intervals: number; bend: number }

export type StudyCore = PacSupport & {
  flows: number[]
  exactFlows?: string[]
  margin: number
  exactMargin?: string
  cacStatus: string
  kinetic?: { point: number[]; flows: number[]; margin: number } | null
  activity?: [number, number][]
}

export type CoreEvidence = { cores: StudyCore[]; complete?: boolean; truncated?: boolean }

type PathEvidence = {
  path: number[] | number[][]
  history: number[]
  residual: number
  converged: boolean
  variables?: string[]
  rank?: number
  compatibilityError?: number
}

export type StudyReport = {
  spec: RunSpec
  evidence: ({ roots: SteadyRoot[] } | CoreEvidence | EscapeEvidence | PathEvidence) & {
    status?: string
  }
}

export type NativeEvidence = {
  status?: string
  variables?: string[]
  roots?: { point: number | number[]; residual: number }[]
  cores?: (PacSupport & { minimumProduction: number })[]
  witness?: Record<string, number | string>
}

export type StudyResult = {
  request: StudyRequest
  submittedModel: string
  report?: StudyReport
  nativeDiscovery?: NativeEvidence
}
