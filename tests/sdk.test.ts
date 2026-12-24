import { test, expect } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { inspect, unzip } from '../packages/extension-sdk/loader.js'
import { execute } from '../packages/extension-host/interpreter'

function cli(...args: string[]) {
  const cmd = spawnSync(process.execPath, ['packages/extension-sdk/cli.mjs', ...args], {
    timeout: 15000,
    encoding: 'utf8',
  })
  if (cmd.status !== 0) throw Error(cmd.stderr || String(cmd.error))
  return cmd.stdout
}

test('build a new levels format and open its reproducible package', async ({ onTestFinished }) => {
  const root = mkdtempSync(join(tmpdir(), 'emergens-sdk-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, 'sample')
  cli('init', dir, '--format')
  const manifest = join(dir, 'manifest.json')
  const descr = JSON.parse(readFileSync(manifest, 'utf8'))
  descr.id = 'lab.example.levels'
  descr.entry = 'table.mjs'
  for (const c of descr.contributions) c.fileSuffix = '.levels.csv'
  writeFileSync(manifest, JSON.stringify(descr))
  const entry = join(dir, descr.entry)
  renameSync(join(dir, 'handlers.mjs'), entry)
  for (const file of [entry, join(dir, 'cases.json')]) {
    const data = readFileSync(file, 'utf8')
      .replaceAll('\\t', ',')
      .replaceAll('.tsv', '.csv')
      .replaceAll('text/tab-separated-values', 'text/csv')
    writeFileSync(file, data)
  }
  expect(cli('test', dir)).toContain('2 behavior checks passed')
  const zip = join(root, 'format.zip')
  const report = cli('pack', dir, zip)
  const bytes = readFileSync(zip)
  expect(cli('inspect', zip)).toEqual(report)
  expect(cli('pack', dir, zip)).toEqual(report)
  expect(Object.keys(unzip(bytes)).sort()).toEqual(['manifest.json', 'table.mjs'])
  const p = await inspect(bytes)
  const model = { revision: 4, species: [{ id: 'P', initial: 1.75 }] }
  const out = await execute(p.code, { model }, 'saveLevels')
  expect(out.text).toBe('speciesId,initial\nP,1.75\n')
  const proposal = await execute(p.code, { model, text: out.text }, 'loadLevels')
  expect(proposal.ops[0].value).toBe(1.75)
  descr.entry = '../table.mjs'
  writeFileSync(manifest, JSON.stringify(descr))
  expect(() => cli('pack', dir, zip)).toThrow(/manifest/)
}, 20000)

test('check every contribution inside QuickJS with projected grants', ({ onTestFinished }) => {
  const root = mkdtempSync(join(tmpdir(), 'emergens-sdk-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, 'full')
  cli('init', dir)
  expect(cli('test', dir)).toContain('4 behavior checks passed')
  const entry = join(dir, 'handlers.mjs')
  const code = readFileSync(entry, 'utf8')
  writeFileSync(entry, code.replace('2 * s.initial', '3 * s.initial'))
  expect(() => cli('test', dir)).toThrow(/scale/)
  writeFileSync(entry, 'export function saveLevels() { while (true) {} }')
  expect(() => cli('test', dir)).toThrow(/saveLevels/)
  writeFileSync(entry, code)
  const path = join(dir, 'manifest.json')
  const m = JSON.parse(readFileSync(path, 'utf8'))
  m.contributions.find((c: { id: string }) => c.id === 'saveLevels').permissions = ['model.read']
  writeFileSync(path, JSON.stringify(m))
  expect(() => cli('test', dir)).toThrow(/unauthorized/)
}, 30000)
