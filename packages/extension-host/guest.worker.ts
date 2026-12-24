import { execute } from './interpreter'
self.onmessage = async ({ data }) => {
  try {
    self.postMessage({ value: await execute(data.code, data.input, data.handler) })
  } catch (e) {
    self.postMessage({ error: String(e) })
  }
}
