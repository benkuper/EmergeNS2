import { expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { initSync, Simulation } from '../apps/web/src/lib/wasm/web_bindings'
import decay from '../fixtures/decay.json'
import bad from '../fixtures/invalid.json'
import { validRun, validResult } from '../packages/contracts/validate.js'
import { execute } from '../packages/extension-host/interpreter'
test('shared contracts and analytical decay', () => {
  expect(validRun(decay)).toBe(true)
  expect(validRun(bad)).toBe(false)
  initSync({ module: readFileSync('apps/web/src/lib/wasm/web_bindings_bg.wasm') })
  const run = new Simulation(JSON.stringify(decay))
  expect(run.advance(2000)).toBe(1)
  const out = JSON.parse(run.result())
  run.free()
  expect(validResult(out)).toBe(true)
  const native = JSON.parse(
    execFileSync('cargo', ['run', '--quiet', '-p', 'cli'], { input: JSON.stringify(decay) }).toString(),
  )
  expect(native.digest).toEqual(out.digest)
  expect(native.values).toEqual(out.values)
  out.t.forEach((t: number, i: number) =>
    expect(Math.abs(out.values[0][i] - 2 * Math.exp(-t))).toBeLessThan(0.0004),
  )
}, 60000)
test('guest limits and no ambient host', async () => {
  expect(
    await execute('export default x=>[typeof Date,typeof fetch,typeof document,typeof process,x]', {
      id: 'A',
    }),
  ).toEqual(['undefined', 'undefined', 'undefined', 'undefined', { id: 'A' }])
  for (const src of ['()=>{while(true){}}', '()=>new ArrayBuffer(64000000)']) {
    await expect(execute('export default ' + src, {}, 'default', 50)).rejects.toThrow()
  }
})
