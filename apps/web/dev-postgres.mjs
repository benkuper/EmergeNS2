import { execFileSync, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const version = '17.12.0-beta.19'
const host = '127.0.0.1'
const port = 55432
const user = 'emergens'

export async function loadPostgresBinaries(state) {
  const platform = process.platform === 'win32' ? 'windows' : process.platform
  const packageName = `@embedded-postgres/${platform}-${process.arch}`
  const tools = join(state, `postgres-${version}`)
  const manifest = join(tools, 'package.json')
  if (!existsSync(join(tools, 'node_modules', packageName, 'package.json'))) {
    const pnpm = process.env.npm_execpath
    if (!pnpm) throw new Error('Start the local Lab with pnpm dev --server')
    mkdirSync(tools, { recursive: true })
    // Give pnpm its own project so the install stays inside the tool directory.
    if (!existsSync(manifest)) writeFileSync(manifest, '{"private":true}\n', { flag: 'wx' })
    console.log('[dev] Installing local PostgreSQL')
    execFileSync(
      process.execPath,
      [
        pnpm,
        '--ignore-workspace',
        'add',
        '--save-exact',
        `--allow-build=${packageName}`,
        `${packageName}@${version}`,
      ],
      { cwd: tools, stdio: 'inherit' },
    )
  }
  return import(pathToFileURL(createRequire(manifest).resolve(packageName)).href)
}

export async function startDevPostgres(repo, signal) {
  const state = fileURLToPath(new URL('.tools/dev-lab/', repo))
  const { initdb, pg_ctl: pgCtl } = await loadPostgresBinaries(state)
  signal.throwIfAborted()
  const cluster = join(state, 'cluster')
  const data = join(cluster, 'data')
  const options = { stdio: 'inherit', windowsHide: true }

  if (!existsSync(cluster)) {
    const staging = mkdtempSync(join(state, 'init-'))
    try {
      const passwordFile = join(staging, 'password')
      writeFileSync(passwordFile, `${randomBytes(32).toString('hex')}\n`, { mode: 0o600 })
      execFileSync(
        initdb,
        [
          '-D',
          join(staging, 'data'),
          '-U',
          user,
          '-A',
          'scram-sha-256',
          '--pwfile',
          passwordFile,
          '--no-locale',
          '-E',
          'UTF8',
          '--no-instructions',
        ],
        options,
      )
      renameSync(staging, cluster)
    } finally {
      rmSync(staging, { recursive: true, force: true })
    }
  }

  const control = (...args) => execFileSync(pgCtl, ['-D', data, ...args], options)
  const isRunning = () => spawnSync(pgCtl, ['-D', data, 'status'], { stdio: 'ignore' }).status === 0
  if (isRunning()) throw new Error('The local Lab database is already running')
  const password = readFileSync(join(cluster, 'password'), 'utf8').trim()
  const log = join(state, 'postgres.log')
  try {
    control('start', '-w', '-t', '15', '-l', log, '-o', `-h ${host} -p ${port}`)
  } catch (error) {
    throw new Error(`Local PostgreSQL could not start. See ${log}.`, { cause: error })
  }
  return {
    url: `postgres://${user}:${password}@${host}:${port}/postgres`,
    stop() {
      if (isRunning()) control('stop', '-m', 'fast', '-w', '-t', '15')
    },
  }
}
