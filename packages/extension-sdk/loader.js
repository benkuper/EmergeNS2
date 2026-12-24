import { unzipSync, strFromU8 } from 'fflate'
import { validManifest } from '../contracts/validate.js'
export function unzip(bytes, limit = 4194304) {
  let size = 0
  const names = new Set()
  if (bytes.length > limit) throw Error('Compressed limit exceeded')
  const files = unzipSync(bytes, {
    filter: (f) => {
      if (
        !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*(\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*)*$/.test(f.name) ||
        f.name.includes('..') ||
        names.has(f.name) ||
        names.size >= 128 ||
        (size += f.originalSize) > limit
      )
        throw Error('Unsafe or oversized archive')
      names.add(f.name)
      return true
    },
  })
  if (Object.values(files).reduce((n, f) => n + f.length, 0) !== size)
    throw Error('Archive size mismatch')
  return files
}
export async function digest(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('')
}
const allowed = {
  command: ['model.read', 'changes.propose'],
  importer: ['file.selected.read', 'model.read', 'changes.propose'],
  exporter: ['model.read', 'download.propose'],
  analysis: ['results.selection.read'],
  item: [],
}
export async function inspect(bytes) {
  const files = unzip(bytes)
  const read = (name) => {
    if (!files[name]) throw Error('Missing ' + name)
    return strFromU8(files[name])
  }
  const manifest = JSON.parse(read('manifest.json'))
  if (!validManifest(manifest)) throw Error('Incompatible manifest or API')
  const ids = new Set(),
    items = manifest.contributions.filter((c) => c.kind === 'item')
  if (items.length > 1) throw Error('Preview supports one observer per package')
  let schema
  for (const c of manifest.contributions) {
    if (
      ids.has(c.id) ||
      c.id === 'script' ||
      c.permissions.some((p) => !allowed[c.kind].includes(p)) ||
      (c.itemType && c.itemType !== items[0]?.id)
    )
      throw Error('Duplicate ID, invalid grant or missing item')
    ids.add(c.id)
    if (c.kind === 'item') {
      schema = JSON.parse(read(c.schema))
      if (
        c.effect !== 'observer' ||
        schema.properties?.speciesId?.['x-reference'] !== 'species' ||
        schema.properties?.level?.type !== 'number' ||
        schema.properties.level.minimum !== 0 ||
        typeof schema.title !== 'string'
      )
        throw Error('Only threshold observer forms supported')
    }
  }
  const code = read(manifest.entry)
  if (code.length > 65536) throw Error('Module too large')
  return { manifest, code, schema, digest: await digest(bytes) }
}
