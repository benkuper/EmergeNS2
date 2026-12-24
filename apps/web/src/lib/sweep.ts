import type { RunSpec } from '@core/contracts/types'

export type SweepRequest = { spec: RunSpec; species: number; initials: number[] }
export type SweepBackend = 'webgpu' | 'wasm'
type SweepValues = Float32Array<ArrayBuffer> | Float64Array<ArrayBuffer>
export type SweepOutput = {
  values: SweepValues
  engine: string
  backend: SweepBackend
  precision: 'f32' | 'f64'
  fallback?: string
}
export type SweepMessage =
  { progress: number } | { output: SweepOutput } | { error: string; gpuUnavailable?: boolean }

export const maxSweepTrials = 1024

export function supportsSweep(spec: RunSpec) {
  return (
    spec.method === 'euler' &&
    spec.equilibrium === undefined &&
    !spec.model.pulses.length &&
    !spec.model.exchanges?.length
  )
}

function openWorker() {
  const worker = new Worker(new URL('./sweep.worker.ts', import.meta.url), { type: 'module' })
  let rejectPending: ((reason: Error) => void) | undefined
  return {
    run(request: SweepRequest, backend: SweepBackend, progress: (value: number) => void) {
      return new Promise<SweepOutput>((resolve, reject) => {
        rejectPending = reject
        worker.onmessage = ({ data }: MessageEvent<SweepMessage>) => {
          if ('progress' in data) {
            progress(data.progress)
            return
          }
          rejectPending = undefined
          if ('output' in data) resolve(data.output)
          else reject(Object.assign(new Error(data.error), { gpuUnavailable: data.gpuUnavailable }))
        }
        worker.onerror = (event) => {
          rejectPending = undefined
          reject(Error(event.message || 'Sweep worker unavailable'))
        }
        worker.postMessage({ ...request, backend })
      })
    },
    close() {
      worker.terminate()
      rejectPending?.(new DOMException('Sweep cancelled', 'AbortError'))
      rejectPending = undefined
    },
  }
}

export function createSweepRunner(parallelism = Math.min(4, navigator.hardwareConcurrency || 1)) {
  let gpu: ReturnType<typeof openWorker> | undefined
  const cpu: ReturnType<typeof openWorker>[] = []
  let busy = false

  function close() {
    gpu?.close()
    gpu = undefined
    for (const worker of cpu.splice(0)) worker.close()
  }

  async function run(
    request: SweepRequest,
    backend: SweepBackend,
    progress: (value: number) => void = () => {},
  ): Promise<SweepOutput> {
    if (busy) throw Error('A sweep is already running')
    if (!supportsSweep(request.spec))
      throw Error('Use Euler without feeds, diffusion or equilibrium stopping')
    const { initials, species, spec } = request
    if (
      !Number.isInteger(species) ||
      species < 0 ||
      species >= spec.model.species.length ||
      initials.length < 1 ||
      initials.length > maxSweepTrials ||
      initials.some((value) => !Number.isFinite(value) || value < 0)
    )
      throw Error('Check the sweep species and initial concentrations')

    busy = true
    let fallback: string | undefined
    try {
      if (backend === 'webgpu') {
        gpu ??= openWorker()
        try {
          return await gpu.run(request, backend, progress)
        } catch (error) {
          if (!(error as { gpuUnavailable?: boolean }).gpuUnavailable) throw error
          fallback = (error as Error).message
          progress(0)
        }
      }

      const count = Math.min(Math.max(1, parallelism), initials.length)
      const completed = Array<number>(count).fill(0)
      const outputs = await Promise.all(
        completed.map((_, slot) => {
          const from = Math.floor((slot * initials.length) / count)
          const to = Math.floor(((slot + 1) * initials.length) / count)
          cpu[slot] ??= openWorker()
          return cpu[slot].run({ ...request, initials: initials.slice(from, to) }, 'wasm', (value) => {
            completed[slot] = value * (to - from)
            progress(completed.reduce((sum, n) => sum + n, 0) / initials.length)
          })
        }),
      )
      if (outputs.length === 1) return { ...outputs[0], fallback }
      const values = new Float64Array(initials.length * spec.model.species.length)
      let offset = 0
      for (const output of outputs) {
        values.set(output.values, offset)
        offset += output.values.length
      }
      return { ...outputs[0], values, fallback }
    } catch (error) {
      close()
      throw error
    } finally {
      busy = false
    }
  }

  return { run, close }
}
