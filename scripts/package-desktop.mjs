import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const platforms = {
  win32: ['x86_64-pc-windows-msvc', 'nsis', 'EmergeNS2-Windows-x64-Setup.exe'],
  darwin: ['universal-apple-darwin', 'dmg', 'EmergeNS2-macOS-Universal.dmg'],
  linux: ['x86_64-unknown-linux-gnu', 'appimage', 'EmergeNS2-Linux-x64.AppImage'],
}
const platform = platforms[process.platform]
if (!platform) throw Error('Run the desktop packager on Windows, macOS, or Linux')
const [target, bundle, filename] = platform
const pnpm = process.env.npm_execpath
if (!pnpm) throw Error('Run pnpm package:desktop from the repository root')
const output = resolve('target/desktop/downloads')
const cargoTarget = resolve('target/desktop/rust')

function run(args, env = process.env) {
  execFileSync(process.execPath, [pnpm, ...args], { stdio: 'inherit', env })
}

run(['package:preview', '--site'], {
  ...process.env,
  BASE_PATH: '',
  EMERGENS_DESKTOP: '1',
  VITE_DESKTOP_DOWNLOADS: '',
})
const skipBundle = process.argv.includes('--no-bundle')
run(
  [
    '--dir', 'apps/desktop', 'exec', 'tauri', 'build', '--ci', '--target', target,
    ...(skipBundle ? ['--no-bundle'] : ['--bundles', bundle]),
    '--', '--locked',
  ],
  { ...process.env, CARGO_TARGET_DIR: cargoTarget },
)
if (!skipBundle) {
  const source = join(cargoTarget, target, 'release', 'bundle', bundle)
  const extension = filename.split('.').at(-1)
  const candidates = readdirSync(source).filter((file) => file.endsWith('.' + extension))
  if (candidates.length !== 1) throw Error('Expected one ' + bundle + ' bundle in ' + source)
  mkdirSync(output, { recursive: true })
  const artifact = join(output, filename)
  copyFileSync(join(source, candidates[0]), artifact)
  const sha256 = createHash('sha256').update(readFileSync(artifact)).digest('hex')
  writeFileSync(artifact + '.sha256', sha256 + '  ' + filename + '\n')
  console.log(artifact)
}
