import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { labArchive, prepareLabArchive } from './package-desktop-lab.mjs'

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
const buildEnv = { ...process.env, CARGO_TARGET_DIR: cargoTarget }
const releaseConfig = []
const releaseTag = process.env.EMERGENS_RELEASE_TAG
if (releaseTag) {
  const match = /^v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))(?:b([1-9]\d*))?$/.exec(releaseTag)
  if (!match) throw Error(`Invalid release tag ${releaseTag}`)
  const [, base, beta] = match
  // macOS bundle metadata uses a three-part numeric version.
  const version = beta && process.platform !== 'darwin' ? `${base}-beta.${beta}` : base
  const configPath = resolve('target/desktop/release-tauri.conf.json')
  mkdirSync(resolve('target/desktop'), { recursive: true })
  writeFileSync(configPath, JSON.stringify({ version }))
  releaseConfig.push('--config', configPath)
}
const nativeLab = await prepareLabArchive()
if (process.argv.includes('--lab-only')) process.exit(0)
buildEnv.EMERGENS_LAB_ARCHIVE_X64 = process.arch === 'x64' ? nativeLab : labArchive('x64')
if (process.platform === 'darwin') {
  buildEnv.EMERGENS_LAB_ARCHIVE_ARM64 = process.arch === 'arm64' ? nativeLab : labArchive('arm64')
}
if (process.platform === 'darwin') {
  for (const key of [
    'APPLE_CERTIFICATE',
    'APPLE_CERTIFICATE_PASSWORD',
    'APPLE_SIGNING_IDENTITY',
    'APPLE_ID',
    'APPLE_PASSWORD',
    'APPLE_TEAM_ID',
  ]) {
    if (!buildEnv[key]) delete buildEnv[key]
  }
  if (!buildEnv.APPLE_CERTIFICATE && !buildEnv.APPLE_SIGNING_IDENTITY)
    buildEnv.APPLE_SIGNING_IDENTITY = '-'
}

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
    '--dir',
    'apps/desktop',
    'exec',
    'tauri',
    'build',
    '--ci',
    '--features',
    'local-lab',
    '--target',
    target,
    ...releaseConfig,
    ...(skipBundle ? ['--no-bundle'] : ['--bundles', bundle]),
    '--',
    '--locked',
  ],
  buildEnv,
)
if (!skipBundle) {
  const source = join(cargoTarget, target, 'release', 'bundle', bundle)
  const extension = filename.split('.').at(-1)
  const candidates = readdirSync(source).filter((file) => file.endsWith('.' + extension))
  if (candidates.length !== 1) throw Error('Expected one ' + bundle + ' bundle in ' + source)
  mkdirSync(output, { recursive: true })
  const artifact = join(output, filename)
  copyFileSync(join(source, candidates[0]), artifact)
  const downloads = [filename]
  if (process.platform === 'win32') {
    const portable = 'EmergeNS2-Windows-x64.exe'
    copyFileSync(join(cargoTarget, target, 'release', 'emergens2.exe'), join(output, portable))
    downloads.push(portable)
  }
  if (process.platform === 'linux') {
    const extracted = mkdtempSync(join(cargoTarget, 'appimage-'))
    const directory = 'EmergeNS2-Linux-x64'
    const archive = directory + '.tar.gz'
    try {
      execFileSync(artifact, ['--appimage-extract'], { cwd: extracted, stdio: 'ignore' })
      renameSync(join(extracted, 'squashfs-root'), join(extracted, directory))
      execFileSync('tar', ['-czf', join(output, archive), '-C', extracted, directory], {
        stdio: 'inherit',
      })
      downloads.push(archive)
    } finally {
      rmSync(extracted, { recursive: true, force: true })
    }
  }
  for (const download of downloads) {
    const path = join(output, download)
    const sha256 = createHash('sha256').update(readFileSync(path)).digest('hex')
    writeFileSync(path + '.sha256', sha256 + '  ' + download + '\n')
    console.log(path)
  }
}
