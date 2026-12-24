import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { zipSync, unzipSync } from 'fflate'
import assert from 'node:assert/strict'
import { deviceReview } from './device-review.mjs'

const pnpm = process.env.npm_execpath
assert(pnpm, 'Run pnpm package:preview from the repository root')
const node = process.execPath
const out = 'target/preview'
const site = 'apps/web/build'
const json = (exe, args) =>
  JSON.parse(execFileSync(exe, args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }))
function notices() {
  const rust = json('cargo', [
    'metadata',
    '--locked',
    '--format-version',
    '1',
    '--filter-platform',
    'wasm32-unknown-unknown',
  ])
  const used = new Set()
  function visit(id) {
    if (used.has(id)) return
    used.add(id)
    for (const dep of rust.resolve.nodes.find((n) => n.id === id).deps)
      if (dep.dep_kinds.some((k) => k.kind === null)) visit(dep.pkg)
  }
  visit(rust.packages.find((p) => p.name === 'web-bindings').id)
  const list = rust.packages
    .filter((p) => p.source && used.has(p.id))
    .map((p) => [p.name, p.version, p.license, dirname(p.manifest_path)])
  const licenses = (...flags) =>
    Object.values(json(node, [pnpm, 'licenses', 'list', ...flags, '--json'])).flat()
  const runtime = new Set(licenses('--prod').map((p) => p.name))
  for (const name of [
    'svelte',
    '@sveltejs/kit',
    'esm-env',
    'devalue',
    'clsx',
    '@sveltejs/acorn-typescript',
    'is-reference',
    'zimmerframe',
    'magic-string',
    '@jridgewell/sourcemap-codec',
    'runed',
    'cookie',
  ])
    runtime.add(name)
  for (const p of licenses())
    if (runtime.has(p.name)) {
      for (const dir of p.paths) {
        const { version } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
        list.push([p.name, version, p.license, dir])
      }
    }
  const lines = [
    'EmergeNS preview — third-party notices',
    'Includes build dependencies and optional modules. Some packages are not linked into every build.',
  ]
  const seen = new Set()
  for (const [name, version, license, dir] of list) {
    const label = name + ' ' + version + ' (' + license + ')'
    if (seen.has(label)) continue
    seen.add(label)
    const files = readdirSync(dir, { withFileTypes: true }).filter(
      (f) => f.isFile() && /^(licen[cs]es?|copying|notice)([-._].*)?$/i.test(f.name),
    )
    lines.push('----------------------------------', label)
    if (!files.length) {
      // These packages ship an MIT declaration in README and package.json
      // without a separate license file. Preserve the published attribution.
      if (['is-reference', 'locate-character'].includes(name) && license === 'MIT') {
        const { author, repository } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
        const standard = readFileSync('node_modules/fflate/LICENSE', 'utf8')
        assert(standard.includes('Permission is hereby granted'))
        lines.push(
          'Author ' + author,
          repository.url,
          'MIT License',
          standard.slice(standard.indexOf('Permission is hereby granted')),
        )
      } else console.warn('Check missing notice for', label)
    }
    for (const f of files) lines.push(readFileSync(join(dir, f.name), 'utf8'))
  }
  return Buffer.from(lines.join('\n\n'))
}
const checksums = []
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
function record(file) {
  const bytes = readFileSync(join(out, file))
  checksums.push(hash(bytes) + '  ' + file)
}
function archive(file, files) {
  const bytes = zipSync(files, { level: 6, mtime: new Date(2020, 0, 1) })
  const copy = unzipSync(bytes)
  assert.deepEqual(Object.keys(copy).sort(), Object.keys(files).sort())
  for (const [path, data] of Object.entries(files)) assert.equal(hash(copy[path]), hash(data), path)
  writeFileSync(join(out, file), bytes)
  record(file)
}
function contents(dir, base = dir) {
  const files = {}
  for (const item of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (!item.isFile()) continue
    const path = join(item.parentPath, item.name)
    files[relative(base, path).replaceAll('\\', '/')] = readFileSync(path)
  }
  return files
}
const z3 = process.argv.includes('--z3')
  ? Object.fromEntries(
      ['z3.mjs', 'z3.wasm', 'Z3-LICENSE.txt', 'Emscripten-LICENSE.txt', 'version.txt'].map((name) => [
        name,
        readFileSync(join('target/z3-wasm', name)),
      ]),
    )
  : undefined
let z3Path = ''
if (z3) {
  for (const [name, bytes] of Object.entries(z3)) assert(bytes.length, `Empty Z3 asset ${name}`)
  const version = z3['version.txt'].toString().trim()
  assert(/^\d+\.\d+\.\d+$/.test(version), 'Invalid Z3 version')
  const digest = hash(Buffer.concat([z3['z3.mjs'], z3['z3.wasm']])).slice(0, 16)
  z3Path = `solvers/z3-${version}-${digest}`
}
function buildSite(base) {
  execFileSync(node, [pnpm, '--dir', 'apps/web', 'build'], {
    stdio: 'inherit',
    env: { ...process.env, BASE_PATH: base, VITE_LOCAL_Z3_MODULE: z3Path && `${z3Path}/z3.mjs` },
  })
  // Add Z3 after the site build so the service worker does not download it during installation.
  if (z3) {
    for (const directory of [site, 'apps/web/.svelte-kit/output/client']) {
      const destination = join(directory, z3Path)
      mkdirSync(destination, { recursive: true })
      for (const [name, bytes] of Object.entries(z3)) writeFileSync(join(destination, name), bytes)
    }
  }
  const files = contents(site)
  for (const name of ['index.html', 'workbench/index.html', 'service-worker.js', 'deployment.json'])
    assert(files[name], name)
  assert(!files['service-worker.js'].includes('EMERGENS_WORKER_ASSETS'))
  assert.equal(JSON.parse(files['deployment.json']).apiBase ?? null, null)
  files['THIRD_PARTY.txt'] = notice
  return files
}
const notice = notices()
execFileSync(node, [pnpm, 'wasm'], { stdio: 'inherit' })
if (process.argv.includes('--site')) {
  buildSite(process.env.BASE_PATH ?? '')
  writeFileSync(join(site, 'THIRD_PARTY.txt'), notice)
  process.exit(0)
}

mkdirSync(out, { recursive: true })
for (const [base, filename] of [
  ['/EmergeNS2', 'emergens-subdirectory-preview.zip'],
  ['', 'emergens-web-preview.zip'],
]) {
  archive(filename, buildSite(base))
}
execFileSync(
  node,
  ['packages/extension-sdk/cli.mjs', 'pack', 'design-kit/examples', join(out, 'example.zip')],
  { stdio: 'inherit' },
)
record('example.zip')
archive('review.zip', {
  'device-review.html': deviceReview(),
  'THIRD_PARTY.txt': notice,
  ...contents('docs', '.'),
  ...contents('fixtures', '.'),
  ...Object.fromEntries(
    [
      'STATUS.md',
      'Backlog.csv',
      'README.md',
      'EmergeNS-Implementation-Plan.md',
      'scripts/reproduce-path.py',
    ].map((path) => [path, readFileSync(path)]),
  ),
})
writeFileSync(join(out, 'SHA256SUMS'), checksums.join('\n') + '\n')
console.log('Verified archives in ' + out)
