import { checkModule } from './abi'
self.onmessage = ({ data }) => {
  try {
    checkModule(data.bytes)
    const { memory, buffer, analyze } = new WebAssembly.Instance(new WebAssembly.Module(data.bytes), {})
      .exports as { memory: WebAssembly.Memory; buffer: () => number; analyze: (n: number) => number }
    new Float64Array(memory.buffer, buffer(), data.values.length).set(data.values)
    self.postMessage({ value: analyze(data.values.length) })
  } catch (e) {
    self.postMessage({ error: String(e) })
  }
}
