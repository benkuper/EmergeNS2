import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
const run = (p, ...args) => execFileSync(p, args, { stdio: 'inherit' })
run('cargo', 'build', '-p', 'web-bindings', '--release', '--target', 'wasm32-unknown-unknown')
run(
  existsSync('.tools/wasm-bindgen.exe') ? '.tools/wasm-bindgen.exe' : 'wasm-bindgen',
  'target/wasm32-unknown-unknown/release/web_bindings.wasm',
  '--target',
  'web',
  '--out-dir',
  'apps/web/src/lib/wasm',
)
