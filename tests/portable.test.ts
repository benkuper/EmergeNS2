import { test, expect } from 'vitest'
import { generate, fromBarrier } from '../packages/workbench/generate'
import { archive, restore, csv } from '../packages/workbench/storage'
import { digest, inspect, unzip } from '../packages/extension-sdk/loader.js'
import { zipSync, strToU8 } from 'fflate'
test('canonical generator and barrier', async () => {
  const hash = () => digest(strToU8(JSON.stringify(generate('123', 10, 0.3))))
  expect(await hash()).toBe(await hash())
  expect(fromBarrier(0, 300)).toBe(1)
  expect(() => fromBarrier(-1, 300)).toThrow()
})
test('archive samples, selected CSV, corruption and traversal', async () => {
  const spec = generate('42', 2, 0.3),
    p = { version: 1, spec, lock: null }
  const r = {
    spec,
    provider: 'browser',
    engine: '1',
    termination: 'horizon',
    t: [0, 1],
    values: [
      [10, 8],
      [0, 2],
    ],
  }
  const bytes = new Uint8Array(await (await archive(p, [r], null)).arrayBuffer())
  expect(await restore(bytes)).toEqual({ project: p, runs: [r] })
  expect(await csv(r, ['S2']).text()).toBe(
    'provider,revision,time_s,S2_uM\nbrowser,1,0,0\nbrowser,1,1,2\n',
  )
  const files = unzip(bytes)
  const partial = { ...files }
  delete partial['runs/0/manifest.json']
  await expect(restore(zipSync(partial))).rejects.toThrow(/archive entries/)
  await expect(restore(zipSync({ ...files, 'extra.json': strToU8('{}') }))).rejects.toThrow(
    /archive entries/,
  )
  await expect(archive(p, Array(13).fill(r), null)).rejects.toThrow(/12 runs/)
  await expect(archive(p, [{ ...r, values: [[10], [0, 2]] }], null)).rejects.toThrow(/dimensions/)
  files['runs/0/samples.bin'][0] ^= 1
  await expect(restore(zipSync(files))).rejects.toThrow()
  expect(() => unzip(zipSync({ '../bad': new Uint8Array() }))).toThrow()
  await expect(inspect(zipSync({ 'manifest.json': strToU8('{"apiMajor":2}') }))).rejects.toThrow()
})
