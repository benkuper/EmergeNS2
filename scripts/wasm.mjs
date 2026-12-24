import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, copyFileSync, mkdirSync, readFileSync } from 'node:fs'

function run(command, ...args) {
  const { error, status } = spawnSync(command, args, { stdio: 'inherit' })
  if (error) throw error
  if (status !== 0) process.exit(status ?? 1)
}

const target = 'wasm32-unknown-unknown'
const wasmDir = 'apps/web/src/lib/wasm'
const reuseWasm = process.env.EMERGENS_PREBUILT_WASM === '1'
const setup = process.argv.includes('--setup')
const outputs = [
  'mean.wasm',
  'web_bindings.js',
  'web_bindings.d.ts',
  'web_bindings_bg.wasm',
  'web_bindings_bg.wasm.d.ts',
]
if (reuseWasm && !setup && outputs.every((name) => existsSync(`${wasmDir}/${name}`))) {
  console.log('Using prepared WebAssembly assets')
  process.exit(0)
}

const cliRoot = '.tools/wasm-bindgen-cli'
const suffix = process.platform === 'win32' ? '.exe' : ''
const managedCli = `${cliRoot}/bin/wasm-bindgen${suffix}`
const legacyCli = `.tools/wasm-bindgen${suffix}`
const candidates = [managedCli, legacyCli].filter((path) => existsSync(path)).concat('wasm-bindgen')
const manifest = readFileSync('crates/web-bindings/Cargo.toml', 'utf8')
const version = manifest.match(/^wasm-bindgen\s*=\s*"=([^"]+)"/m)?.[1]
if (!version) throw new Error('Expected an exact wasm-bindgen version in crates/web-bindings/Cargo.toml')
let bindgen = candidates.find(
  (cli) =>
    spawnSync(cli, ['--version'], { encoding: 'utf8' }).stdout?.trim() === `wasm-bindgen ${version}`,
)

if (setup || reuseWasm) {
  const targets = execFileSync('rustup', ['target', 'list', '--installed'], { encoding: 'utf8' })
  if (!targets.split(/\s+/).includes(target)) run('rustup', 'target', 'add', target)
  if (!bindgen) {
    run('cargo', 'install', 'wasm-bindgen-cli', '--version', version, '--locked', '--root', cliRoot)
    bindgen = managedCli
  }
}

mkdirSync('target', { recursive: true })
run(
  'rustc',
  '--target',
  target,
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
run('cargo', 'build', '-p', 'web-bindings', '--release', '--target', target)
run(
  bindgen ?? candidates[0],
  `target/${target}/release/web_bindings.wasm`,
  '--target',
  'web',
  '--out-dir',
  wasmDir,
)
copyFileSync('target/mean.wasm', `${wasmDir}/mean.wasm`)
