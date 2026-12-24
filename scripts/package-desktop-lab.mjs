import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { loadPostgresBinaries } from '../apps/web/dev-postgres.mjs'
import { prepareWindowsSolvers } from '../apps/web/dev-solvers.mjs'

const cache = resolve('target/desktop/lab')
const pythonRelease = '3.13.18+20261215'
const pythonTargets = {
  'linux-x64': [
    'x86_64-unknown-linux-gnu',
    'ff74eb4cbfedf13968cb04545b4626bbcd1c05bf976f7dbaa625cb5143ef44b7',
  ],
  'darwin-x64': [
    'x86_64-apple-darwin',
    'f42a1c210e73a27dcbecb5bafc0ef6733b5d9f2606c73fc714ecef3e3428cfc0',
  ],
  'darwin-arm64': [
    'aarch64-apple-darwin',
    'd48c41b0e03bb060c3a87e18b00e4b1947671fb0286fa6c9066e1637f40c82c8',
  ],
}
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const exec = (command, args, options = {}) =>
  execFileSync(command, args, { stdio: 'inherit', windowsHide: true, ...options })

export function labArchive(arch) {
  const dir = join(cache, process.platform + '-' + arch)
  return join(dir, readFileSync(join(dir, 'archive.txt'), 'utf8').trim())
}

async function stagePython(root, work) {
  const [target, expected] = pythonTargets[process.platform + '-' + process.arch]
  const asset = `cpython-${pythonRelease}-${target}-install_only_stripped.tar.gz`
  const response = await fetch(
    `https://github.com/astral-sh/python-build-standalone/releases/download/20261215/${asset}`,
    { signal: AbortSignal.timeout(120_000) },
  )
  if (!response.ok) throw Error(`Could not download ${asset} (${response.status})`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (hash(bytes) !== expected) throw Error('Python archive checksum mismatch')
  const archive = join(work, 'python.tar.gz')
  writeFileSync(archive, bytes)
  exec('tar', ['-xf', archive, '-C', root])
}

function linuxLibraries(executables, output, env) {
  mkdirSync(output, { recursive: true })
  for (const executable of executables) {
    const linked = exec('ldd', [executable], { encoding: 'utf8', stdio: 'pipe', env })
    if (linked.includes('not found')) throw Error(`Unresolved libraries for ${executable}\n${linked}`)
    for (const [, name, path] of linked.matchAll(/^\s*(\S+) => (\/.+?)\s+\(0x/gm)) {
      if (/^(lib(c|m|pthread|dl|rt|resolv|util)\.so|ld-linux)/.test(name)) continue
      const dest = join(output, name)
      if (resolve(realpathSync(path)) !== dest) copyFileSync(path, dest)
    }
  }
}

async function stageSolvers(root, work) {
  const bin = join(root, 'solver', 'bin')
  mkdirSync(bin, { recursive: true })
  for (const name of ['dev_provider.py', 'provider.py', 'socket_provider.py']) {
    copyFileSync(`services/solvers/${name}`, join(root, 'solver', name))
  }
  const env = { ...process.env, LAB_SOLVER_BIN: bin }
  let python
  if (process.platform === 'win32') {
    const source = await prepareWindowsSolvers(
      new URL('../', import.meta.url),
      new AbortController().signal,
    )
    cpSync(dirname(source.LAB_DEV_PYTHON), join(root, 'python'), { recursive: true })
    cpSync(source.LAB_SOLVER_BIN, bin, {
      recursive: true,
      filter: (file) => basename(file).toLowerCase() !== 'libz3.dll',
    })
    const runtime = join(root, 'postgres', 'bin')
    for (const name of ['vcruntime140.dll', 'vcruntime140_1.dll']) {
      copyFileSync(join(root, 'python', name), join(runtime, name))
    }
    python = join(root, 'python', 'python.exe')
    try {
      exec(python, ['-I', '-B', join(root, 'solver', 'dev_provider.py'), '--setup'], { env })
    } catch {
      copyFileSync(join(source.LAB_SOLVER_BIN, 'libz3.dll'), join(bin, 'libz3.dll'))
    }
  } else {
    await stagePython(root, work)
    python = join(root, 'python', 'bin', 'python3')
    const z3 = join(bin, 'z3')
    const msolve = join(bin, 'msolve')
    const library = join(root, 'solver', 'lib')
    if (process.platform === 'darwin') {
      for (const [name, path] of [
        ['z3', z3],
        ['msolve', msolve],
      ]) {
        const prefix = exec('brew', ['--prefix', name], { encoding: 'utf8', stdio: 'pipe' }).trim()
        copyFileSync(join(prefix, 'bin', name), path)
      }
      exec('dylibbundler', ['-b', '-x', z3, '-x', msolve, '-d', library, '-p', '@loader_path/../lib/'])
      for (const path of [z3, msolve, ...readdirSync(library).map((name) => join(library, name))]) {
        const links = exec('otool', ['-L', path], { encoding: 'utf8', stdio: 'pipe' })
        if (/^\s*\/(opt\/homebrew|usr\/local)\//m.test(links))
          throw Error(`The bundled library still points at Homebrew: ${path}\n${links}`)
        exec('codesign', ['--force', '--sign', '-', path])
      }
    } else {
      const suffix = process.env.EMERGENS_LINUX_SOLVER_ROOT
      for (const [name, path] of [
        ['z3', z3],
        ['msolve', msolve],
      ]) {
        copyFileSync(suffix ? join(suffix, 'usr/bin', name) : `/usr/bin/${name}`, path)
      }
      const linkedEnv = { ...process.env }
      if (suffix) linkedEnv.LD_LIBRARY_PATH = join(suffix, 'usr/lib/x86_64-linux-gnu')
      else {
        const version = exec('dpkg-query', ['-W', '-f=${Version}\\n', 'msolve'], {
          encoding: 'utf8',
          stdio: 'pipe',
        })
        writeFileSync(join(bin, 'msolve-version.txt'), version.trim() + '\n')
      }
      linuxLibraries([z3, msolve], library, linkedEnv)
      env.LAB_SOLVER_LIB = library
    }
  }
  exec(python, ['-I', '-B', join(root, 'solver', 'dev_provider.py'), '--setup'], { env })
}

export async function prepareLabArchive() {
  const output = join(cache, process.platform + '-' + process.arch)
  mkdirSync(output, { recursive: true })
  const work = mkdtempSync(join(cache, 'prepare-'))
  try {
    const root = join(work, 'runtime')
    const tools = join(cache, 'dependencies', process.platform + '-' + process.arch)
    const postgres = await loadPostgresBinaries(tools)
    const postgresSource = dirname(dirname(postgres.initdb))
    cpSync(postgresSource, join(root, 'postgres'), {
      recursive: true,
      verbatimSymlinks: true,
      filter: (file) => {
        if (dirname(file) !== dirname(postgres.initdb)) return true
        const name = basename(file)
        return (
          /^(initdb|postgres|pg_ctl)(\.exe)?$/.test(name) ||
          (/\.(dll|so(\.\d+)*|dylib)$/.test(name) && !name.startsWith('wx'))
        )
      },
    })
    copyFileSync(join(dirname(postgresSource), 'LICENSE.md'), join(root, 'postgres', 'LICENSE.md'))
    if (process.platform === 'linux') {
      const postgresRoot = join(root, 'postgres')
      const library = join(postgresRoot, 'lib')
      linuxLibraries(
        ['initdb', 'postgres', 'pg_ctl'].map((name) => join(postgresRoot, 'bin', name)),
        library,
        { ...process.env, LD_LIBRARY_PATH: library },
      )
    }
    await stageSolvers(root, work)

    const archive = join(work, 'lab.tar.xz')
    exec('tar', ['-cJf', archive, '-C', root, 'postgres', 'python', 'solver'])
    const filename = `lab-${hash(readFileSync(archive)).slice(0, 16)}.tar.xz`
    renameSync(archive, join(output, filename))
    writeFileSync(join(output, 'archive.txt'), filename + '\n')
    return join(output, filename)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}
