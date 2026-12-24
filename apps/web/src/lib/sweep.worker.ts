import init, { compile_euler_sweep, Simulation } from './wasm/web_bindings'
import { gpuEndpoints, type Channel } from './sweep-gpu'
import type { SweepBackend, SweepMessage, SweepRequest } from './sweep'

function cpuEndpoints(
  { spec, species, initials }: SweepRequest,
  progress: (value: number) => void,
): Float64Array<ArrayBuffer> {
  const steps = Math.ceil(spec.duration / spec.step)
  // The endpoint is independent of the observation cadence.
  const trial = { ...spec, every: Math.max(1, steps) }
  const width = trial.model.species.length
  const out = new Float64Array(initials.length * width)
  for (const [index, initial] of initials.entries()) {
    trial.model.species[species].initial = initial
    const run = new Simulation(JSON.stringify(trial))
    try {
      let fraction = run.advance(16384)
      while (fraction < 1) {
        progress((index + fraction) / initials.length)
        fraction = run.advance(16384)
      }
      out.set(JSON.parse(run.sample()).values, index * width)
      progress((index + 1) / initials.length)
    } finally {
      run.free()
    }
  }
  return out
}

self.onmessage = async ({ data }: MessageEvent<SweepRequest & { backend: SweepBackend }>) => {
  const send = (message: SweepMessage, transfer: Transferable[] = []) =>
    self.postMessage(message, { transfer })
  let last = -Infinity
  function progress(value: number) {
    const now = performance.now()
    if (value === 1 || now - last >= 60) {
      send({ progress: value })
      last = now
    }
  }
  try {
    await init()
    const { channels, engine }: { channels: Channel[]; engine: string } = JSON.parse(
      compile_euler_sweep(JSON.stringify(data.spec)),
    )
    if (data.backend === 'webgpu') {
      try {
        const values = await gpuEndpoints(data, channels, progress)
        send({ output: { values, engine, backend: 'webgpu', precision: 'f32' } }, [values.buffer])
      } catch (error) {
        send({ error: error instanceof Error ? error.message : String(error), gpuUnavailable: true })
      }
    } else {
      const values = cpuEndpoints(data, progress)
      send({ output: { values, engine, backend: 'wasm', precision: 'f64' } }, [values.buffer])
    }
  } catch (error) {
    send({ error: error instanceof Error ? error.message : String(error) })
  }
}
