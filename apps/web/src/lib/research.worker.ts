import init, { analyze } from './wasm/web_bindings'
self.onmessage = async ({ data }) => {
  try {
    await init()
    self.postMessage({
      out: JSON.parse(analyze(JSON.stringify(data.spec), JSON.stringify(data.request))),
    })
  } catch (e) {
    self.postMessage({ error: String(e) })
  }
}
