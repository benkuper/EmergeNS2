import { checkModel, solvePac, type Z3Job, type Z3Result, type Z3Update } from './z3'
import { solveCac } from './z3-cac'
import { discoverCores } from './z3-discovery'

type Z3Module = {
  _Z3_mk_config(): number
  _Z3_del_config(config: number): void
  _Z3_mk_context(config: number): number
  _Z3_del_context(context: number): void
  ccall(name: string, result: 'string', types: ['number', 'string'], args: [number, string]): string
}

function publish(result: Z3Result, done: boolean) {
  const update: Z3Update = { result, done }
  self.postMessage(update)
}

self.onmessage = async ({ data }: MessageEvent<Z3Job>) => {
  let result: Z3Result
  try {
    const { request } = data
    const model = checkModel(request)
    const { default: load }: { default: () => Promise<Z3Module> } = await import(
      /* @vite-ignore */ data.moduleUrl
    )
    const z3 = await load()
    const config = z3._Z3_mk_config()
    const context = z3._Z3_mk_context(config)
    z3._Z3_del_config(config)
    try {
      const evaluate = (commands: string) =>
        z3.ccall('Z3_eval_smtlib2_string', 'string', ['number', 'string'], [context, commands])
      if (request.kind === 'discover')
        result = discoverCores(request, model, evaluate, (partial) =>
          publish(data.incremental ? { ...partial, cores: partial.cores.slice(-1) } : partial, false),
        )
      else if (request.kind === 'cac') result = solveCac(request, model, evaluate)
      else result = solvePac(request, model, evaluate)
    } finally {
      z3._Z3_del_context(context)
    }
  } catch (error) {
    result = { status: 'unknown', reason: error instanceof Error ? error.message : 'Z3 is unavailable.' }
  }
  publish(result, true)
}
