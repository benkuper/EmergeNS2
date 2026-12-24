import type { RunSpec, ResultManifest } from '@core/contracts/types'
import { estimate, validate } from '@core/workbench'
export type ConcentrationSample = { time: number; values: number[] }
export function start(
  spec: RunSpec,
  progress: (value: number, sample?: ConcentrationSample) => void,
  save?: (text: string) => void,
  checkpoint?: string,
) {
  validate(spec)
  const cost = estimate(spec)
  if (cost.bytes > 32_000_000 || cost.samples > 9999)
    throw Error('Increase steps per sample to reduce output')
  const worker = new Worker(new URL('./run.worker.ts', import.meta.url), { type: 'module' })
  let stop: () => void
  const result = new Promise<ResultManifest>((resolve, reject) => {
    stop = () => reject(Error('Cancelled'))
    worker.onmessage = ({ data }) => {
      if (data.error) reject(Error(data.error))
      else if (data.result) resolve(data.result)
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
export async function discover(base: string): Promise<LabCapabilities | null> {
  const { apiBase } = await (await fetch(base + '/deployment.json')).json()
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
