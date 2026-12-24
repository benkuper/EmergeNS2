import { checkPacRequest, solvePac, type PacJob, type PacResult } from './pac'

type Z3Module = {
  _Z3_mk_config(): number
  _Z3_del_config(config: number): void
  _Z3_mk_context(config: number): number
  _Z3_del_context(context: number): void
  ccall(name: string, result: 'string', types: ['number', 'string'], args: [number, string]): string
}

self.onmessage = async ({ data }: MessageEvent<PacJob>) => {
  let result: PacResult
  try {
    const request = checkPacRequest(data.request)
    const { default: load }: { default: () => Promise<Z3Module> } = await import(
      /* @vite-ignore */ data.moduleUrl
    )
    const z3 = await load()
    const config = z3._Z3_mk_config()
    const context = z3._Z3_mk_context(config)
    z3._Z3_del_config(config)
    try {
      result = solvePac(request, (commands) =>
        z3.ccall('Z3_eval_smtlib2_string', 'string', ['number', 'string'], [context, commands]),
      )
    } finally {
      z3._Z3_del_context(context)
    }
  } catch (error) {
    result = { status: 'unknown', reason: error instanceof Error ? error.message : 'Z3 is unavailable.' }
  }
  self.postMessage(result)
}
