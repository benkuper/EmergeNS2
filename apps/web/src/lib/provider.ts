import type { RunSpec, ResultManifest } from '@core/contracts/types'
import { estimate, validate } from '@core/workbench'
export type ConcentrationSample = { time: number; values: number[] }
export const localRunLimits = { bytes: 32_000_000, samples: 9999 }
export const localAnalysisLimitSeconds = 15
export function exceedsLocalRunLimit({ bytes, samples }: ReturnType<typeof estimate>) {
  return bytes > localRunLimits.bytes || samples > localRunLimits.samples
}
export function start(
  spec: RunSpec,
  progress: (value: number, sample?: ConcentrationSample) => void,
  save?: (text: string) => void,
  checkpoint?: string,
) {
  validate(spec)
  if (exceedsLocalRunLimit(estimate(spec))) throw Error('Increase steps per sample to reduce output')
  const worker = new Worker(new URL('./run.worker.ts', import.meta.url), { type: 'module' })
  let stop: () => void
  const result = new Promise<{ result: ResultManifest; completedAt: number }>((resolve, reject) => {
    stop = () => reject(Error('Cancelled'))
    worker.onmessage = ({ data }) => {
      if (data.error) reject(Error(data.error))
      else if (data.result) resolve({ result: data.result, completedAt: data.completedAt })
      else if (data.checkpoint) save?.(data.checkpoint)
      else progress(data.progress, data.sample)
    }
    worker.onerror = (e) => reject(Error(e.message || 'Engine unavailable'))
    worker.postMessage({ spec, checkpoint })
  }).finally(() => worker.terminate())
  return {
    result,
    cancel: () => {
      worker.terminate()
      stop()
    },
    pause: (pause: boolean) => worker.postMessage({ pause }),
  }
}
export type LabCapabilities = {
  apiBase: string
  retention: number
  batch: number
  methods: string[]
  studies: string[]
  nativeSolvers: string[]
}
export function supportsNativeAnalysis(
  spec: RunSpec,
  lab: LabCapabilities,
  solver: 'polynomial' | 'discover',
) {
  const { species, reactions, pulses, exchanges } = spec.model
  if (solver === 'discover')
    return lab.nativeSolvers.includes(solver) && species.some((item) => !item.fixed)
  return (
    lab.nativeSolvers.includes(solver) &&
    pulses.length === 0 &&
    !exchanges?.length &&
    species.length <= 64 &&
    reactions.length <= 128 &&
    reactions.every((reaction) => reaction.left.length <= 16 && reaction.right.length <= 16) &&
    species.some((item) => !item.fixed)
  )
}
export async function discover(base: string): Promise<LabCapabilities | null> {
  const { apiBase } = await (
    await fetch(base + '/deployment.json', { signal: AbortSignal.timeout(3000) })
  ).json()
  if (apiBase === null) return null
  if (
    typeof apiBase !== 'string' ||
    !/^\/[a-zA-Z0-9_/-]+$/.test(apiBase) ||
    new URL(apiBase, location.origin).origin !== location.origin
  )
    throw Error('Invalid service configuration')
  const r = await fetch(apiBase + '/capabilities', {
    redirect: 'error',
    signal: AbortSignal.timeout(3000),
  })
  if (!r.ok) throw Error('Lab capabilities unavailable')
  const c = await r.json()
  if (c.protocolMajor !== 1 || !c.durable || !Array.isArray(c.methods) || !c.methods.includes('euler'))
    throw Error('Incompatible lab API')
  const list = (value: unknown) =>
    Array.isArray(value) ? value.filter((name): name is string => typeof name === 'string') : []
  return {
    apiBase,
    retention: c.retentionHours,
    batch: c.maxBatch ?? 1,
    methods: list(c.methods),
    studies: list(c.studies),
    nativeSolvers: list(c.nativeSolvers),
  }
}
