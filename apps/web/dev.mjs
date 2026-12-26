import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { startDevPostgres } from './dev-postgres.mjs'
import { prepareSolvers } from './dev-solvers.mjs'

const args = process.argv.slice(2)
const web = new URL('.', import.meta.url)
const repo = new URL('../../', web)
const labBind = '127.0.0.1:7300'
const labOrigin = `http://${labBind}`
const children = new Set()
const shutdown = new AbortController()
let localPostgres

function stop(code) {
  if (shutdown.signal.aborted) return
  process.exitCode = code
  shutdown.abort()
  for (const child of children) child.kill()
  try {
    localPostgres?.stop()
  } catch (error) {
    console.error(`[dev] Failed to stop local PostgreSQL: ${error.message}`)
    process.exitCode = 1
  }
}

process.on('SIGINT', () => stop(130))
process.on('SIGTERM', () => stop(143))

function launch(name, command, args, options, { foreground = false } = {}) {
  const child = spawn(command, args, { ...options, stdio: 'inherit' })
  children.add(child)
  child.once('error', (error) => {
    console.error(`[dev] ${name}: ${error.message}`)
    stop(1)
  })
  child.once('close', (code, signal) => {
    children.delete(child)
    if (shutdown.signal.aborted) return
    if (!foreground) console.error(`[dev] ${name} stopped (${signal ?? code})`)
    stop(foreground ? (code ?? 1) : code || 1)
  })
}

async function startLab() {
  const messages = execFileSync(
    'cargo',
    ['build', '--locked', '-p', 'api', '-p', 'runner', '--message-format=json-render-diagnostics'],
    { cwd: repo, encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'] },
  )
  const executables = new Map()
  for (const line of messages.trim().split(/\r?\n/)) {
    const message = JSON.parse(line)
    if (message.reason === 'compiler-artifact' && message.executable) {
      executables.set(message.target.name, message.executable)
    }
  }
  const api = executables.get('api')
  const runner = executables.get('runner')
  if (!api || !runner) throw new Error('Cargo did not report the Lab API and runner executables')

  const { DATABASE_URL } = process.env
  const configuredSocket =
    process.platform !== 'win32' &&
    process.env.LAB_NATIVE_SOLVERS === '1' &&
    process.env.LAB_SOLVER_SOCKET
  const devSolvers = !configuredSocket && (await prepareSolvers(repo, shutdown.signal))
  if (!DATABASE_URL) localPostgres = await startDevPostgres(repo, shutdown.signal)
  const env = {
    ...process.env,
    ...devSolvers,
    DATABASE_URL: DATABASE_URL || localPostgres.url,
    LAB_NATIVE_SOLVERS: configuredSocket || devSolvers ? '1' : '0',
    LAB_DEV_SOLVERS: devSolvers ? '1' : '0',
  }
  launch('Lab API', api, [], {
    cwd: repo,
    env: { ...env, LAB_BIND: labBind },
  })
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(1000)])
    const response = await fetch(`${labOrigin}/api/v1/capabilities`, { signal }).catch(() => null)
    if (response?.ok && !shutdown.signal.aborted) {
      launch('Lab runner', runner, [], { cwd: repo, env })
      return
    }
    await setTimeout(200, undefined, { signal: shutdown.signal })
  }
  throw new Error(`Lab API did not become ready at ${labOrigin}. Check the PostgreSQL connection.`)
}

async function startWorkbench() {
  const serverMode = args.includes('--server')
  if (serverMode) await startLab()
  const vite = createRequire(import.meta.url).resolve('vite/package.json')
  const viteArgs = args.filter((arg) => arg !== '--watch' && arg !== '--server')
  launch(
    'Vite',
    process.execPath,
    [join(dirname(vite), 'bin/vite.js'), 'dev', ...viteArgs],
    {
      cwd: web,
      env: {
        ...process.env,
        EMERGENS_WATCH_WASM: args.includes('--watch') ? '1' : '0',
        EMERGENS_DEV_LAB_ORIGIN: serverMode ? labOrigin : '',
      },
    },
    { foreground: true },
  )
}

try {
  const needsLinuxTools =
    process.platform === 'linux' &&
    !process.env.EMERGENS_LINUX_LAUNCH &&
    ['cargo', 'rustc', 'rustup'].some(
      (tool) => spawnSync(tool, ['--version'], { stdio: 'ignore', timeout: 5000 }).status !== 0,
    )
  if (needsLinuxTools) {
    launch('Linux launcher', 'bash', ['launch-linux.sh', ...args], { cwd: repo }, { foreground: true })
  } else {
    await startWorkbench()
  }
} catch (error) {
  if (!shutdown.signal.aborted) {
    console.error(`[dev] ${error.message}`)
    stop(1)
  }
}
