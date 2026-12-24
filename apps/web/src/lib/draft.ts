import { get, set } from 'idb-keyval'
import type { ResultManifest } from '@core/contracts/types'
import { archive, restore } from '@core/workbench/storage'
import { estimate } from '@core/workbench'
import { digest } from '@core/extension-sdk/loader.js'

// Chunk references are only created by this origin. Imported projects never supply file names.
type Ref = { key: string; hash: string }
const known = new WeakMap<ResultManifest, Ref>()
const folder = 'emergens-runs-v1'
async function directory() {
  if (!navigator.storage?.getDirectory) return
  try {
    const root = await navigator.storage.getDirectory()
    return await root.getDirectoryHandle(folder, { create: true })
  } catch {
    return
  }
}
async function locked<T>(task: () => Promise<T>) {
  if (navigator.locks) return navigator.locks.request('emergens-draft', task)
  return task()
}
async function collect(dir: FileSystemDirectoryHandle, refs: (Ref | ResultManifest)[]) {
  const keep = new Set(refs.map((x) => ('key' in x ? x.key : '')))
  const iterable = dir as FileSystemDirectoryHandle & { keys(): AsyncIterable<string> }
  if (!iterable.keys) return
  for await (const key of iterable.keys())
    if (/^[a-f0-9-]{36}\.chunk$/.test(key) && !keep.has(key)) await dir.removeEntry(key)
}
export async function recover() {
  return locked(async () => {
    const draft = await get('draft')
    if (!draft) return
    const dir = await directory()
    const refs: (Ref | ResultManifest)[] = draft.runs ?? []
    const runs: ResultManifest[] = []
    for (const ref of refs) {
      if (!('key' in ref)) {
        runs.push(ref)
        continue
      }
      if (!dir || !/^[a-f0-9-]{36}\.chunk$/.test(ref.key))
        throw Error('Local results unavailable. Open an archive to recover.')
      const handle = await dir.getFileHandle(ref.key)
      const bytes = new Uint8Array(await (await handle.getFile()).arrayBuffer())
      if ((await digest(bytes)) !== ref.hash) throw Error('Corrupt stored result')
      const [r] = (await restore(bytes)).runs
      runs.push(r)
      known.set(r, ref)
    }
    if (dir && navigator.locks) await collect(dir, refs).catch(() => {})
    return { ...draft, runs }
  })
}
// Serialize same-tab writes even without Web Locks. An earlier save must
// never signal "saved" while a newer snapshot is still being written.
let lastWrite = Promise.resolve()
export async function persist(project: object, runs: ResultManifest[]) {
  const write = () => commitDraft(project, runs)
  let current = lastWrite.then(write, write)
  lastWrite = current
  for (;;) {
    await current
    if (current === lastWrite) return
    current = lastWrite
  }
}
function commitDraft(project: object, runs: ResultManifest[]) {
  return locked(async () => {
    const dir = await directory(),
      refs: (Ref | ResultManifest)[] = []
    // Keep new chunks private until their IndexedDB references commit.
    const created: string[] = []
    const pending = new Map<ResultManifest, Ref>()
    let inline = 0
    try {
      for (const r of runs) {
        const size = estimate(r.spec).bytes + (r.events?.length ?? 0) * 32
        if (size < 524288 || !dir) {
          inline += size
          if (inline > 32_000_000) throw Error('Local result limit reached. Download an archive.')
          refs.push(r)
          continue
        }
        const cached = pending.get(r) ?? known.get(r)
        if (cached && (await dir.getFileHandle(cached.key).catch(() => null))) {
          refs.push(cached)
          continue
        }
        const bytes = new Uint8Array(await (await archive({ lock: null }, [r], null)).arrayBuffer())
        const ref = { key: crypto.randomUUID() + '.chunk', hash: await digest(bytes) }
        const handle = await dir.getFileHandle(ref.key, { create: true })
        created.push(ref.key)
        const stream = await handle.createWritable()
        try {
          await stream.write(bytes)
          await stream.close()
        } catch (error) {
          await stream.abort().catch(() => {})
          throw error
        }
        pending.set(r, ref)
        refs.push(ref)
      }
      await set('draft', { ...project, runs: refs })
    } catch (error) {
      if (dir) for (const key of created) await dir.removeEntry(key).catch(() => {})
      if (error instanceof DOMException && error.name === 'QuotaExceededError')
        throw Error('Browser storage is full. Download an archive before closing this tab.')
      throw error
    }
    for (const [run, ref] of pending) known.set(run, ref)
    if (dir && navigator.locks) await collect(dir, refs).catch(() => {})
  })
}
export async function checkSpace(bytes: number) {
  const info = await navigator.storage?.estimate?.()
  if (info?.quota && info.usage !== undefined && info.quota - info.usage < bytes * 2)
    throw Error('Low browser storage. Increase steps per sample or export and clear results.')
}
