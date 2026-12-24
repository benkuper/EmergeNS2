export function guest(code: string, input: unknown, handler = 'default') {
  return new Promise<any>((resolve, reject) => {
    const worker = new Worker(new URL('./guest.worker.ts', import.meta.url), { type: 'module' })
    const timer = setTimeout(() => finish('Script timed out'), 3000)
    function finish(error?: string, value?: unknown) {
      clearTimeout(timer)
      worker.terminate()
      if (error) reject(Error(error))
      else resolve(value)
    }
    worker.onerror = (e) => finish(e.message || 'Interpreter failed')
    worker.onmessage = ({ data }) => finish(data.error, data.value)
    try {
      worker.postMessage({ code, input, handler })
    } catch (e) {
      finish(String(e))
    }
  })
}
