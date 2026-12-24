import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { names, specs } from './benchmark-inputs.mjs'

export function deviceReview() {
  const wasm = readFileSync('apps/web/src/lib/wasm/web_bindings_bg.wasm')
  // Use a classic worker so file:// documents can run with networking
  // disabled. Only the synchronous entry point is used in this artifact.
  const js = readFileSync('apps/web/src/lib/wasm/web_bindings.js', 'utf8')
    .replace(/^export \{ initSync, __wbg_init as default \};$/gm, '')
    .replace(/^export (class|function) /gm, '$1 ')
    .replaceAll('import.meta.url', 'self.location.href')
  const native = JSON.parse(
    execFileSync(
      'cargo',
      ['run', '--locked', '--quiet', '--release', '-p', 'engine', '--example', 'measure'],
      { input: JSON.stringify(specs) },
    ),
  )
  const payload = JSON.stringify({
    names,
    specs,
    reference: native.map((r) => r.evidence),
    engineHash: createHash('sha256').update(wasm).digest('hex'),
    wasm: wasm.toString('base64'),
    worker: js + '\n' + readFileSync('scripts/device.worker.js', 'utf8'),
  }).replaceAll('<', '\\u003c')
  return Buffer.from(
    readFileSync('scripts/device-review.html', 'utf8').replace('/*PAYLOAD*/', () => payload),
  )
}
