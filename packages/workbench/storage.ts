import { zipSync, strToU8, strFromU8 } from 'fflate'
import { digest, unzip } from '../extension-sdk/loader.js'
import { validResult } from '../contracts/validate.js'
import type { ResultManifest } from '../contracts/types'
import { validate } from './index'
const json = (v: unknown) => strToU8(JSON.stringify(v))
const limit = 64 * 1024 * 1024
export async function archive(project: unknown, runs: ResultManifest[], lock: unknown) {
  const files: Record<string, Uint8Array> = {
    'project.json': json(project),
    'extensions.lock.json': json(lock),
  }
  if (runs.length > 12) throw Error('Archive supports up to 12 runs')
  let size = 0
  for (const [i, r] of runs.entries()) {
    const path = 'runs/' + i + '/'
    if (
      !validResult(r) ||
      r.values.length !== r.spec.model.species.length ||
      r.values.some((col) => col.length !== r.t.length) ||
      r.t.some((x, i) => i > 0 && x <= r.t[i - 1])
    )
      throw Error('Invalid run dimensions or samples')
    const length = (1 + r.values.length) * r.t.length * 8
    size += length
    if (size > limit - 4194304) throw Error('Archive exceeds 64 MiB')
    const bytes = new Uint8Array(length)
    const view = new DataView(bytes.buffer)
    ;[r.t, ...r.values].forEach((col, j) =>
      col.forEach((v, k) => view.setFloat64((j * r.t.length + k) * 8, v, true)),
    )
    const { t, values, ...meta } = r
    files[path + 'samples.bin'] = bytes
    files[path + 'manifest.json'] = json({
      ...meta,
      shape: [values.length + 1, t.length],
      type: 'f64le',
      units: ['s', 'µM'],
    })
  }
  files['checksums.json'] = json(
    Object.fromEntries(
      await Promise.all(Object.entries(files).map(async ([k, v]) => [k, await digest(v)])),
    ),
  )
  if (Object.values(files).reduce((n, f) => n + f.length, 0) > limit) throw Error('Archive too large')
  const bytes = zipSync(files, { level: 1 })
  if (bytes.length > limit) throw Error('Compressed archive exceeds 64 MiB')
  return new Blob([new Uint8Array(bytes)])
}
export async function restore(bytes: Uint8Array) {
  const f = unzip(bytes, limit)
  const read = (k: string) => JSON.parse(strFromU8(f[k]))
  const sums = read('checksums.json')
  const expected = new Set(['project.json', 'extensions.lock.json'])
  for (let i = 0; i < 12 && f['runs/' + i + '/manifest.json']; i++) {
    expected.add('runs/' + i + '/manifest.json')
    expected.add('runs/' + i + '/samples.bin')
  }
  if (
    !sums ||
    Object.keys(f).length !== expected.size + 1 ||
    Object.keys(sums).length !== expected.size ||
    [...expected].some((k) => !Object.hasOwn(f, k) || !Object.hasOwn(sums, k))
  )
    throw Error('Missing, extra or non-contiguous archive entries')
  for (const k of Object.keys(f))
    if (k !== 'checksums.json' && (await digest(f[k])) !== sums[k]) throw Error('Corrupt archive: ' + k)
  const project = read('project.json'),
    runs: ResultManifest[] = []
  if (JSON.stringify(project.lock) !== JSON.stringify(read('extensions.lock.json')))
    throw Error('Lock mismatch')
  for (let i = 0; i < 12; i++) {
    const path = 'runs/' + i + '/'
    if (!f[path + 'manifest.json']) break
    const { shape, type, units, ...meta } = read(path + 'manifest.json')
    const [cols, n] = shape,
      bytes = f[path + 'samples.bin']
    validate(meta.spec)
    if (
      type !== 'f64le' ||
      units.join() !== 's,µM' ||
      cols !== meta.spec.model.species.length + 1 ||
      !Number.isInteger(n) ||
      n < 1 ||
      n > 10000 ||
      cols * n * 8 !== bytes.length
    )
      throw Error('Invalid dimensions')
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const [t, ...values] = Array.from({ length: cols }, (_, i) =>
      Array.from({ length: n }, (_, j) => view.getFloat64((i * n + j) * 8, true)),
    )
    const result = { ...meta, t, values }
    if (!validResult(result) || t.some((x, i) => i > 0 && x <= t[i - 1])) throw Error('Invalid result')
    runs.push(result)
  }
  return { project, runs }
}
export function csv(r: ResultManifest, selected: string[]) {
  const ids = r.spec.model.species.map((s) => s.id)
  const columns = ids.flatMap((id, i) => (selected.includes(id) ? [i] : []))
  if (!columns.length) throw Error('Select at least one recorded species')
  const parts = ['provider,revision,time_s,' + columns.map((i) => ids[i] + '_uM').join(',') + '\n']
  if (!/^[a-zA-Z0-9_-]+$/.test(r.provider)) throw Error('Invalid provider')
  for (let i = 0; i < r.t.length; i += 512) {
    parts.push(
      r.t
        .slice(i, i + 512)
        .map(
          (t, j) =>
            [r.provider, r.spec.model.revision, t, ...columns.map((k) => r.values[k][i + j])].join(',') +
            '\n',
        )
        .join(''),
    )
  }
  return new Blob(parts, { type: 'text/csv' })
}
