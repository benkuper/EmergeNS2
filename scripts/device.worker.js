// Appended to the generated wasm-bindgen ES module by device-review.mjs.
self.onmessage = ({ data: { specs, names, wasm: encoded, reference } }) => {
  try {
    const module = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))
    const { memory } = initSync({ module })
    for (const [i, spec] of specs.entries()) {
      const expected = reference[i],
        timings = []
      let output
      for (let trial = 0; trial < 21; trial++) {
        const run = new Simulation(JSON.stringify(spec))
        try {
          const start = performance.now()
          while (run.advance(1024) < 1) {}
          timings.push(performance.now() - start)
          if (trial === 20) output = JSON.parse(run.result())
        } finally {
          run.free()
        }
      }
      const first = timings.shift()
      timings.sort((a, b) => a - b)
      const error = Math.max(...output.values.map((col, j) => Math.abs(col.at(-1) - expected.last[j])))
      const events = output.events?.length ?? 0
      const matches =
        output.digest === expected.digest &&
        output.t.length === expected.samples &&
        output.values.length === expected.last.length &&
        events === expected.events &&
        error < 1e-8
      self.postMessage({
        row: {
          name: names[i],
          digest: output.digest,
          engine: output.engine,
          events,
          matches,
          maxEndpointError: error,
          firstMs: first,
          medianMs: (timings[9] + timings[10]) / 2,
          p95Ms: timings[18],
          wasmBytes: memory.buffer.byteLength,
          outputBytes: (1 + output.values.length) * output.t.length * 8,
        },
      })
    }
    self.postMessage({ done: true })
  } catch (error) {
    self.postMessage({ error: String(error) })
  }
}
