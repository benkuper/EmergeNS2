import init, { analyze, recorded_cores } from './wasm/web_bindings'
self.onmessage = async ({ data }) => {
  try {
    await init()
    const spec = JSON.stringify(data.spec)
    const out = data.samples
      ? recorded_cores(spec, JSON.stringify(data.samples))
      : analyze(spec, JSON.stringify(data.request))
    self.postMessage({ out: JSON.parse(out) })
  } catch (e) {
    self.postMessage({ error: String(e) })
  }
}
