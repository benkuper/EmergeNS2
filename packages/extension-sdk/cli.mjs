#!/usr/bin/env node
import { copyFileSync, mkdirSync, readFileSync, writeFileSync, lstatSync } from 'node:fs'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import { validManifest } from '../contracts/validate.js'
import { inspect } from './loader.js'
import { testCases } from './harness.mjs'

const [cmd, dir = 'extension', arg] = process.argv.slice(2)
const example = (name) => new URL('../../design-kit/examples/' + name, import.meta.url)
function read(path, limit = 4194304) {
  const info = lstatSync(path)
  if (!info.isFile() || info.size > limit) throw Error('Expected a bounded regular file at ' + path)
  return readFileSync(path)
}
function init() {
  if (arg && arg !== '--format') throw Error('Use init DIR [--format]')
  const manifest = JSON.parse(readFileSync(example('manifest.json')))
  let cases = JSON.parse(readFileSync(new URL('./cases.json', import.meta.url)))
  let code = readFileSync(example(manifest.entry), 'utf8')
  if (arg === '--format') {
    manifest.id = 'org.example.levels'
    manifest.contributions = manifest.contributions.filter((c) =>
      ['importer', 'exporter'].includes(c.kind),
    )
    cases = cases.filter((f) => manifest.contributions.some((c) => c.id === f.handler))
    code = code.split('export function scale(')[0].trimEnd() + '\n'
  }
  mkdirSync(dir)
  for (const c of manifest.contributions)
    if (c.kind === 'item') copyFileSync(example(c.schema), join(dir, c.schema))
  copyFileSync(new URL('./author.d.ts', import.meta.url), join(dir, 'author.d.ts'))
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
  writeFileSync(join(dir, 'cases.json'), JSON.stringify(cases, null, 2) + '\n')
  writeFileSync(join(dir, manifest.entry), code)
}
function build() {
  const raw = read(join(dir, 'manifest.json'), 262144)
  const manifest = JSON.parse(raw)
  // Validate all paths before resolving anything named by the author.
  if (!validManifest(manifest)) throw Error('Incompatible manifest or API')
  const files = { 'manifest.json': raw, [manifest.entry]: read(join(dir, manifest.entry), 262144) }
  for (const c of manifest.contributions) {
    if (c.kind === 'item') files[c.schema] = read(join(dir, c.schema), 262144)
  }
  if (Object.values(files).reduce((sum, f) => sum + f.length, 0) > 4194304)
    throw Error('Package exceeds 4 MiB')
  return zipSync(files, { mtime: new Date(2020, 0, 1) })
}
try {
  if (cmd === 'init') init()
  else if (['inspect', 'test', 'pack'].includes(cmd)) {
    const bytes = cmd === 'inspect' ? read(dir) : build()
    const p = await inspect(bytes)
    if (cmd === 'test') {
      const cases = JSON.parse(read(join(dir, 'cases.json'), 1048576))
      console.log(await testCases(p, cases), 'behavior checks passed')
    }
    if (cmd === 'pack') writeFileSync(arg ?? 'extension.zip', bytes)
    console.log(
      p.manifest.id,
      p.manifest.version,
      p.digest,
      p.manifest.contributions.map((c) => c.id),
    )
  } else throw Error('Use init DIR [--format], test DIR, pack DIR OUTPUT.zip or inspect FILE.zip')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
