import { test, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { checkModule } from '../packages/extension-host/abi'
test('bounded Rust statistic and memory rejection', () => {
  const bytes = new Uint8Array(readFileSync('apps/web/src/lib/wasm/mean.wasm'))
  checkModule(bytes)
  const huge = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 5, 4, 1, 1, 1, 65])
  expect(WebAssembly.validate(huge)).toBe(true)
  expect(() => checkModule(huge)).toThrow(/maximum/)
})
