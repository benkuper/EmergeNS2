import init, { Simulation } from './wasm/web_bindings'
let run: Simulation | undefined,
  paused = false,
  batch = 64,
  last = 0
function advance() {
  if (paused || !run) return
  try {
    const start = performance.now(),
      progress = run.advance(batch)
    const elapsed = performance.now() - start
    batch = Math.round(Math.max(1, Math.min(50000, (batch * 12) / Math.max(1, elapsed))))
    if (progress >= 1) {
      const completedAt = Date.now()
      const result = run.result()
      run.free()
      run = undefined
      self.postMessage({ result: JSON.parse(result), completedAt })
    } else {
      if (start - last > 60) {
        self.postMessage({ progress, sample: JSON.parse(run.sample()) })
        last = start
      }
      setTimeout(advance, 0)
    }
  } catch (e) {
    self.postMessage({ error: String(e) })
  }
}
self.onmessage = async ({ data }) => {
  try {
    if (data.spec) {
      await init()
      run = data.checkpoint
        ? Simulation.restore(data.checkpoint)
        : new Simulation(JSON.stringify(data.spec))
      const sample = JSON.parse(run.sample())
      self.postMessage({ progress: sample.time / data.spec.duration, sample })
      advance()
    } else if (data.pause) {
      paused = true
      if (run) self.postMessage({ checkpoint: run.checkpoint() })
    } else if (paused) {
      paused = false
      advance()
    }
  } catch (e) {
    self.postMessage({ error: String(e) })
  }
}
