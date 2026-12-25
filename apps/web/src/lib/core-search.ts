import type { ResultManifest, RunSpec } from '@core/contracts/types'
import { base } from '$app/paths'
import type { DiscoveredCore, Z3Job, Z3Update } from './z3'

export const browserPacOptimizer: string | undefined = import.meta.env.VITE_LOCAL_Z3_MODULE

export type Core = {
  species: string[]
  reactions: string[]
  flows: number[]
  exactFlows?: string[]
  margin: number
  exactMargin?: string
  activity: [number, number | null][] | null
}

export type CoreSearch = {
  cores: Core[]
  truncated: boolean
  complete?: boolean
  reason?: string
  supportLimit?: number
  integerFlowBound?: number
}

function fromZ3(core: DiscoveredCore): Core {
  const approximate = (value: string | number) =>
    Math.min(Number.MAX_VALUE, Math.max(-Number.MAX_VALUE, Number(value)))
  const fluxes = core.reactions.map((id) => core.witness[id])
  return {
    species: core.species,
    reactions: core.reactions,
    flows: fluxes.map(approximate),
    exactFlows: fluxes.map(String),
    margin: approximate(core.minimumProduction),
    exactMargin: String(core.minimumProduction),
    activity: null,
  }
}

function fromZ3Results(spec: RunSpec, cores: DiscoveredCore[]) {
  const species = new Map(spec.model.species.map(({ id }, index) => [id, index]))
  const reactions = new Map(spec.model.reactions.map(({ id }, index) => [id, index]))
  const compare = (order: Map<string, number>, a: string[], b: string[]) => {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      const difference = order.get(a[i])! - order.get(b[i])!
      if (difference) return difference
    }
    return a.length - b.length
  }
  return cores
    .map(fromZ3)
    .sort(
      (a, b) =>
        a.species.length + a.reactions.length - (b.species.length + b.reactions.length) ||
        compare(species, a.species, b.species) ||
        compare(reactions, a.reactions, b.reactions),
    )
}

async function searchWithZ3(
  spec: RunSpec,
  module: string,
  signal: AbortSignal,
  onCore: (core: Core) => void,
) {
  const worker = new Worker(new URL('./z3.worker.ts', import.meta.url), { type: 'module' })
  let abort: () => void
  return new Promise<CoreSearch>((resolve, reject) => {
    const cores: Core[] = []
    function incomplete(reason: string) {
      if (cores.length) resolve({ cores, complete: false, truncated: true, reason })
      else reject(Error(reason))
    }
    abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    worker.onmessage = ({ data }: MessageEvent<Z3Update>) => {
      const { result, done } = data
      if (result.status !== 'discovery') {
        incomplete(result.status === 'unknown' ? result.reason : 'PAC search did not complete.')
      } else if (done) {
        if (result.completeUnderBounds)
          resolve({ cores: fromZ3Results(spec, result.cores), complete: true, truncated: false })
        else incomplete(result.reason ?? 'PAC search did not complete.')
      } else {
        for (const found of result.cores) {
          const core = fromZ3(found)
          cores.push(core)
          onCore(core)
        }
      }
    }
    worker.onerror = () => incomplete('The optimized search ended early.')
    const job: Z3Job = {
      request: { kind: 'discover', spec },
      moduleUrl: new URL(`${base}/${module}`, location.origin).href,
      incremental: true,
    }
    worker.postMessage(job)
  }).finally(() => {
    signal.removeEventListener('abort', abort)
    worker.terminate()
  })
}

export async function findPacs(
  spec: RunSpec,
  signal: AbortSignal,
  onCore: (core: Core) => void,
  onOptimization: (available: boolean) => void,
) {
  signal.throwIfAborted()
  if (browserPacOptimizer) {
    try {
      const report = await searchWithZ3(spec, browserPacOptimizer, signal, onCore)
      signal.throwIfAborted()
      onOptimization(true)
      return report
    } catch {
      signal.throwIfAborted()
      onOptimization(false)
    }
  }
  return searchCores(spec, signal, { onCore })
}

export function searchCores(
  spec: RunSpec,
  signal: AbortSignal,
  options: { run?: ResultManifest; onCore?: (core: Core) => void } = {},
) {
  signal.throwIfAborted()
  const { run, onCore } = options
  const worker = new Worker(new URL('./research.worker.ts', import.meta.url), { type: 'module' })
  let abort: () => void
  return new Promise<CoreSearch>((resolve, reject) => {
    abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    worker.onmessage = ({ data }) => {
      if (data.error) reject(Error(data.error))
      else if (data.core) onCore?.(data.core)
      else resolve(run ? data.out : data.out.evidence)
    }
    worker.onerror = () => reject(Error('Core search is unavailable.'))
    worker.postMessage(run ? { spec, samples: [run.t, run.values] } : { spec, request: { kind: 'pac' } })
  }).finally(() => {
    signal.removeEventListener('abort', abort)
    worker.terminate()
  })
}
