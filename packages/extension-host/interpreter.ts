import { newQuickJSWASMModule } from 'quickjs-emscripten'
import variant from '@jitl/quickjs-singlefile-cjs-release-sync'
export async function execute(code: string, input: unknown, handler = 'default', ms = 1000) {
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(handler) || code.length > 65536)
    throw Error('Invalid entry or size')
  const payload = JSON.stringify(input)
  if (payload.length > 4_194_304) throw Error('Input exceeds 4 MiB')
  const js = await newQuickJSWASMModule(variant)
  const vm = js.newContext()
  try {
    vm.runtime.setMemoryLimit(32 * 1024 * 1024)
    vm.runtime.setMaxStackSize(512 * 1024)
    const end = Date.now() + ms
    vm.runtime.setInterruptHandler(() => Date.now() >= end)
    const src = code
      .replace(/export\s+default\s+/, 'const guestDefault=')
      .replace(/export\s+function\s+/g, 'function ')
    const name = handler === 'default' ? 'guestDefault' : handler
    const program =
      'delete globalThis.Date;delete globalThis.performance;delete Math.random;delete globalThis.temporal;delete globalThis.Temporal;\n' +
      src +
      '\n;JSON.stringify(' +
      name +
      '(JSON.parse(' +
      JSON.stringify(payload) +
      ')))'
    const result = vm.evalCode(program, 'guest.js', { type: 'global' })
    if (result.error) {
      result.error.dispose()
      throw Error('Script failed. Check syntax, input or resource limits.')
    }
    try {
      if (vm.typeof(result.value) !== 'string') throw Error('Expected serialized output')
      const text = vm.getString(result.value)
      if (new TextEncoder().encode(text).length > 4_194_304) throw Error('Output exceeds 4 MiB')
      return JSON.parse(text)
    } finally {
      result.value.dispose()
    }
  } finally {
    vm.dispose()
  }
}
