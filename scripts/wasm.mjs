import { execFileSync } from 'node:child_process'
import { existsSync, copyFileSync, mkdirSync } from 'node:fs'
const run = (p, ...args) => execFileSync(p, args, { stdio: 'inherit' })
mkdirSync('target', { recursive: true })
run(
  'rustc',
  '--target',
  'wasm32-unknown-unknown',
  '--crate-type=cdylib',
  '--edition=2024',
  '-O',
  '-C',
  'panic=abort',
  '-C',
  'link-arg=--max-memory=4194304',
  '-C',
  'link-arg=--stack-first',
  '-C',
  'link-arg=-zstack-size=65536',
  '-C',
  'link-arg=--strip-all',
  'extensions/mean/lib.rs',
  '-o',
  'target/mean.wasm',
)
run('cargo', 'build', '-p', 'web-bindings', '--release', '--target', 'wasm32-unknown-unknown')
run(
  existsSync('.tools/wasm-bindgen.exe') ? '.tools/wasm-bindgen.exe' : 'wasm-bindgen',
  'target/wasm32-unknown-unknown/release/web_bindings.wasm',
  '--target',
  'web',
  '--out-dir',
  'apps/web/src/lib/wasm',
)
copyFileSync('target/mean.wasm', 'apps/web/src/lib/wasm/mean.wasm')
