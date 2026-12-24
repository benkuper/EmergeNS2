export function analyze(bytes: Uint8Array<ArrayBuffer>, values: number[]) {
  return new Promise<number>((resolve, reject) => {
    if (values.length > 10000) throw Error('Input exceeds block')
    const w = new Worker(new URL('./analysis.worker.ts', import.meta.url), { type: 'module' })
    function finish(error: string, value?: number) {
      clearTimeout(limit)
      w.terminate()
      if (error || !Number.isFinite(value)) reject(Error(error || 'Invalid metric'))
      else resolve(value!)
    }
    const limit = setTimeout(() => finish('Analysis timed out'), 1000)
    w.onmessage = ({ data }) => finish(data.error, data.value)
    w.onerror = () => finish('Analysis failed')
    w.postMessage({ bytes, values })
  })
}
