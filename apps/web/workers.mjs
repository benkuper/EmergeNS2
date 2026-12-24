import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
// Vite worker entry points and their Wasm assets are omitted from Kit's build list.
const dir = '_app/immutable/workers'
const paths = readdirSync('build/' + dir, { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile())
  .map((f) => f.parentPath.replaceAll('\\', '/').slice('build'.length) + '/' + f.name)
const file = 'build/service-worker.js',
  sw = readFileSync(file, 'utf8')
if (!sw.includes('EMERGENS_WORKER_ASSETS')) throw Error('Missing worker cache marker')
for (const target of [file, '.svelte-kit/output/client/service-worker.js'])
  writeFileSync(target, sw.replace('EMERGENS_WORKER_ASSETS', paths.join('|')))
