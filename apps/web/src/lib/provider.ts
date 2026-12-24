import type { RunSpec, ResultManifest } from '@core/contracts/types'
import { validResult } from '@core/contracts/validate.js'
import { estimate, validate } from '@core/workbench'
export function start(
  spec: RunSpec,
  progress: (value: number) => void,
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
      else progress(data.progress)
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
export async function discover(base: string) {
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
  if (c.protocolMajor !== 1 || !c.methods.includes('euler')) throw Error('Incompatible lab API')
  return { apiBase, ...{ retention: c.retentionHours } }
}
export async function trial(base: string, spec: RunSpec, token: string): Promise<ResultManifest> {
  const r = await fetch(base + '/trial', {
    method: 'POST',
    redirect: 'error',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(spec),
  })
  if (!r.ok) throw Error(await r.text())
  const out = await r.json()
  if (!validResult(out)) throw Error('Invalid remote result')
  return out
}
