import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { loadPostgresBinaries } from '../apps/web/dev-postgres.mjs'
import { prepareWindowsSolvers } from '../apps/web/dev-solvers.mjs'

const cache = resolve('target/desktop/lab')
const pythonRelease = '3.13.18+20261215'
const macZ3 = {
  x64: 'd95519c4f3ed9393bb5f996e514c8f177bb148989bdfc32e95587f0307c4e7b0',
  arm64: '41828fa07d5cb77bfaee326e8e6dac074f26329c09c633f9e66012bb917cf8ae',
}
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

async function downloadArchive(url, expected, file) {
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) })
  if (!response.ok) throw Error(`Could not download ${url} (${response.status})`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (hash(bytes) !== expected) throw Error(`Archive checksum mismatch for ${url}`)
  writeFileSync(file, bytes)
}

async function stagePython(root, work) {
  const [target, expected] = pythonTargets[process.platform + '-' + process.arch]
  const asset = `cpython-${pythonRelease}-${target}-install_only_stripped.tar.gz`
  const archive = join(work, 'python.tar.gz')
  await downloadArchive(
    `https://github.com/astral-sh/python-build-standalone/releases/download/20261215/${asset}`,
    expected,
    archive,
  )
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

function thinMacBinary(file) {
  const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64'
  const architectures = exec('lipo', ['-archs', file], { encoding: 'utf8', stdio: 'pipe' }).trim()
  if (architectures === arch) return
  const thin = file + '.thin'
  exec('lipo', [file, '-thin', arch, '-output', thin])
  chmodSync(thin, statSync(file).mode & 0o777)
  renameSync(thin, file)
}

function compactMacPostgres(root) {
  for (const name of ['initdb', 'postgres', 'pg_ctl']) {
    thinMacBinary(join(root, 'bin', name))
  }
  const library = join(root, 'lib')
  const copies = new Map()
  for (const entry of readdirSync(library, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.dylib')) continue
    const file = join(library, entry.name)
    const digest = hash(readFileSync(file))
    const original = copies.get(digest)
    if (original) {
      rmSync(file)
      symlinkSync(original, file)
    } else {
      copies.set(digest, entry.name)
      thinMacBinary(file)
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
      const release = `z3-4.16.0-${process.arch}-osx-15.7.3`
      const archive = join(work, 'z3.zip')
      await downloadArchive(
        `https://github.com/Z3Prover/z3/releases/download/z3-4.16.0/${release}.zip`,
        macZ3[process.arch],
        archive,
      )
      exec('tar', ['-xf', archive, '-C', work, `${release}/bin/z3`, `${release}/LICENSE.txt`])
      copyFileSync(join(work, release, 'bin', 'z3'), z3)
      thinMacBinary(z3)
      copyFileSync(join(work, release, 'LICENSE.txt'), join(root, 'solver', 'Z3-LICENSE.txt'))
      const prefix =
        process.env.EMERGENS_MACOS_MSOLVE_ROOT ||
        exec('brew', ['--prefix', 'msolve'], { encoding: 'utf8', stdio: 'pipe' }).trim()
      copyFileSync(join(prefix, 'bin', 'msolve'), msolve)
      mkdirSync(library, { recursive: true })
      exec('dylibbundler', [
        '-b',
        '-x',
        msolve,
        '-d',
        library,
        '-p',
        '@loader_path/../lib/',
        '-s',
        join(prefix, 'lib'),
      ])
      for (const path of [msolve, ...readdirSync(library).map((name) => join(library, name))]) {
        const links = exec('otool', ['-L', path], { encoding: 'utf8', stdio: 'pipe' })
        if (/^\s*\/(opt\/homebrew|usr\/local)\//m.test(links))
          throw Error(`The bundled library still points at Homebrew: ${path}\n${links}`)

        // dylibbundler can rewrite several source paths to one path that dyld rejects as a duplicate.
        const commands = exec('otool', ['-l', path], { encoding: 'utf8', stdio: 'pipe' })
        const rpaths = new Set()
        for (const [, rpath] of commands.matchAll(
          /cmd LC_RPATH\n\s*cmdsize \d+\n\s*path (.+) \(offset \d+\)/g,
        )) {
          if (rpaths.has(rpath)) exec('install_name_tool', ['-delete_rpath', rpath, path])
          rpaths.add(rpath)
        }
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
    if (process.platform === 'darwin') {
      compactMacPostgres(join(root, 'postgres'))
    } else if (process.platform === 'linux') {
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
    const directories = ['postgres', 'python', 'solver']
    const sevenZip = join(process.env.ProgramFiles ?? 'C:\\Program Files', '7-Zip', '7z.exe')
    if (process.platform === 'win32' && existsSync(sevenZip)) {
      // Windows Server's system tar can create a tar archive but may lack XZ support.
      const plainTar = join(work, 'lab.tar')
      const tarExe = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
      exec(tarExe, ['-cf', plainTar, '-C', root, ...directories])
      exec(sevenZip, ['a', '-txz', '-mx=6', archive, plainTar])
    } else {
      exec('tar', ['-cJf', archive, '-C', root, ...directories])
    }
    const filename = `lab-${hash(readFileSync(archive)).slice(0, 16)}.tar.xz`
    renameSync(archive, join(output, filename))
    writeFileSync(join(output, 'archive.txt'), filename + '\n')
    return join(output, filename)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}
