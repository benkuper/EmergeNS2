import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const args = process.argv.slice(2)
const vite = createRequire(import.meta.url).resolve('vite/package.json')
const server = spawn(
  process.execPath,
  [join(dirname(vite), 'bin/vite.js'), 'dev', ...args.filter((arg) => arg !== '--watch')],
  {
    cwd: new URL('.', import.meta.url),
    env: { ...process.env, EMERGENS_WATCH_WASM: args.includes('--watch') ? '1' : '0' },
    stdio: 'inherit',
  },
)

const stop = () => server.kill()
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
server.once('close', (code) => {
  process.removeListener('SIGINT', stop)
  process.removeListener('SIGTERM', stop)
  process.exitCode = code ?? 1
})
server.once('error', (error) => console.error(error.message))
