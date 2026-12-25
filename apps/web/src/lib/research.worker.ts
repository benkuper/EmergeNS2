import init, { analyze, analyze_pacs, recorded_cores } from './wasm/web_bindings'
import { runEscapeEnsemble } from './escape-ensemble'
self.onmessage = async ({ data }) => {
  try {
    await init()
    if (!data.samples && data.request.kind === 'escape') {
      const out = runEscapeEnsemble(data.spec, data.request, analyze, (progress) =>
        self.postMessage({ progress }),
      )
      self.postMessage({ out })
      return
    }
    const spec = JSON.stringify(data.spec)
    const out = data.samples
      ? recorded_cores(spec, JSON.stringify(data.samples))
      : data.request.kind === 'pac'
        ? analyze_pacs(spec, (core) => self.postMessage({ core: JSON.parse(core) }))
        : analyze(spec, JSON.stringify(data.request))
    self.postMessage({ out: JSON.parse(out) })
  } catch (e) {
    self.postMessage({ error: String(e) })
  }
}
