import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import * as zlib from 'node:zlib'

const exec = promisify(execFile)
const msys = 'https://mirror.msys2.org/mingw/ucrt64/mingw-w64-ucrt-x86_64-'
const pythonUrl = 'https://www.python.org/ftp/python/3.14.11/python-3.14.11-embed-amd64.zip'
const pythonSha256 = '52b9775fe08eb7344068fb2ea161482cd78fdccbbe921603271cd60aaaec5964'
const windowsPackages = [
  ['msolve-0.12.0-1', '1b9faa51ae02cd827b1a522fddf165bf93bc56f6ef23d602342115f311ceb7db'],
  ['z3-4.16.0-1', '6a1ce0f1f21c2b94ffad0d0f23aadc7021db349b4251dd0712d9d6ab6670a1be'],
  ['flint-3.6.0-3', 'f0d9ee145432bf393db5a3b20d93df0bfd97be123d50e1db653c9183ac0e59af'],
  ['gmp-6.3.0-3', 'c9b9a57e997e450ce420adc8878aac8a5625b918f40eba399a38b0d2cbc5aa91'],
  ['mpfr-4.2.2-5', '54a8730cade5b615ad4c8dd8eb7eb3e064d69ad830b047f6b31c5e8c7d7b30ff'],
  ['openblas-0.3.34-1', 'd9e14c9440d9aa70b6d09cdf0b8117995d181ced9c3d233ad7b62a907982add5'],
  ['llvm-openmp-23.1.8-1', '9e90ccb170a79918abc0d486cb5fbedf713835b4e18c020db1e4c3b572af9551'],
  ['libgomp-16.2.0-8', '6b0b0fd93348bdfcb2d297599751c9f196fe620d95bfb784f7b45d4168fc9a3b'],
  ['libgcc-16.2.0-8', '433e7e569d38ceae215c996aa60ed3c0a554c83e021799d942895ab2bf47f517'],
  ['libstdc++-16.2.0-8', '6da2ca3989e0f9c35ba9e7caad102a4d616d579985c68dd0f03169c950a524af'],
  ['libgfortran-16.2.0-8', '9e5918b54f970936e174e254a1cbc201ecd26ffd6e72514b9330c5c0d51a891a'],
  ['libquadmath-16.2.0-8', '7c924a69b43c38ef2f0fc82bf210934968738769a992643e392ed1b62ded13cf'],
  [
    'libwinpthread-14.0.0.r777.g38da246f8-2',
    '521ff237e112e56378d0a29457e88dabdccc1d8d1718d26cd813ab22e25ea875',
  ],
]

async function download(url, sha256, file, signal) {
  const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(90_000)]) })
  if (!response.ok) throw new Error(`Download returned HTTP ${response.status} for ${url}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (createHash('sha256').update(bytes).digest('hex') !== sha256) {
    throw new Error(`Checksum mismatch for ${url}`)
  }
  await writeFile(file, bytes)
}

async function checkSolvers(repo, signal, python, bin) {
  const env = bin ? { ...process.env, LAB_SOLVER_BIN: bin } : process.env
  const { stdout } = await exec(python, ['-I', '-B', 'services/solvers/dev_provider.py', '--setup'], {
    cwd: repo,
    env,
    signal,
    timeout: 180_000,
    windowsHide: true,
  })
  console.log(`[dev] Native Lab solvers ready (${stdout.trim()})`)
  return { LAB_DEV_PYTHON: python, LAB_SOLVER_BIN: env.LAB_SOLVER_BIN }
}

export async function prepareWindowsSolvers(repo, signal) {
  const state = fileURLToPath(new URL('.tools/dev-lab/', repo))
  const revision = createHash('sha256')
    .update(JSON.stringify([pythonSha256, windowsPackages]))
    .digest('hex')
    .slice(0, 12)
  const cache = join(state, `solvers-windows-x64-${revision}`)
  const python = join(cache, 'python', 'python.exe')
  const bin = join(cache, 'ucrt64', 'bin')
  if (
    await stat(python).catch((error) => {
      if (error.code !== 'ENOENT') throw error
    })
  ) {
    return checkSolvers(repo, signal, python, bin)
  }

  await mkdir(state, { recursive: true })
  const staging = await mkdtemp(join(state, 'solver-install-'))
  try {
    console.log('[dev] Downloading native Windows Z3 and msolve tools')
    const pythonDir = join(staging, 'python')
    const archives = join(staging, 'archives')
    await mkdir(pythonDir)
    await mkdir(archives)
    const pythonZip = join(archives, 'python.zip')
    const packages = windowsPackages.map(([name, sha256], index) => ({
      url: `${msys}${encodeURIComponent(name)}-any.pkg.tar.zst`,
      sha256,
      file: join(archives, `${index}.tar.zst`),
    }))
    const downloads = await Promise.allSettled([
      download(pythonUrl, pythonSha256, pythonZip, signal),
      ...packages.map(({ url, sha256, file }) => download(url, sha256, file, signal)),
    ])
    for (const result of downloads) {
      if (result.status === 'rejected') throw result.reason
    }
    const tarExe = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
    const tar = (file, directory, ...files) =>
      exec(tarExe, ['-xf', file, '-C', directory, ...files], { signal, windowsHide: true })
    await tar(pythonZip, pythonDir)
    for (const { file } of packages) {
      if (typeof zlib.createZstdDecompress === 'function') {
        const plainTar = file.slice(0, -4)
        await pipeline(
          createReadStream(file),
          zlib.createZstdDecompress(),
          createWriteStream(plainTar),
          { signal },
        )
        await tar(plainTar, staging, 'ucrt64/bin')
        await rm(plainTar)
      } else {
        await tar(file, staging, 'ucrt64/bin')
      }
    }
    for (const file of [pythonZip, ...packages.map(({ file }) => file)]) await rm(file)
    await rmdir(archives)
    for (let attempt = 0; ; attempt++) {
      try {
        await rename(staging, cache)
        break
      } catch (error) {
        // Another launcher can publish the cache while Windows scans the extracted binaries.
        if (await stat(python).catch(() => null)) break
        if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || attempt >= 20) throw error
        await delay(250, undefined, { signal })
      }
    }
    return await checkSolvers(repo, signal, python, bin)
  } finally {
    if (dirname(staging) === dirname(cache))
      await rm(staging, { recursive: true, force: true, maxRetries: 5 })
  }
}

export async function prepareSolvers(repo, signal) {
  try {
    if (process.platform === 'win32' && process.arch === 'x64' && !process.env.LAB_SOLVER_BIN) {
      return await prepareWindowsSolvers(repo, signal)
    }
    return await checkSolvers(repo, signal, process.platform === 'win32' ? 'python.exe' : 'python3')
  } catch (error) {
    signal.throwIfAborted()
    console.warn(`[dev] Native Lab solvers unavailable: ${error.stderr?.trim() || error.message}`)
    return null
  }
}
