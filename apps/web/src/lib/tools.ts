import type { Model, ResultManifest, Manifest } from '@core/contracts/types'
import { projection } from '@core/workbench'
import { guest } from '@core/extension-host'
import manifest from '../../../../design-kit/examples/manifest.json'
import code from '../../../../design-kit/examples/handlers.mjs?raw'
import schema from '../../../../design-kit/examples/threshold.schema.json'
export const builtin = { manifest: manifest as Manifest, code, schema }
export type Pack = typeof builtin
export async function invoke(
  pack: Pack,
  id: string,
  model: Model,
  selectedIds: string[],
  item: { speciesId: string; level: number },
  result?: ResultManifest,
  text?: string,
) {
  const c = pack.manifest.contributions.find((c) => c.id === id)
  if (!c) throw Error('Missing contribution')
  const input: Record<string, unknown> = {}
  if (c.permissions.includes('model.read'))
    Object.assign(input, { model: projection(model), selectedIds })
  if (c.permissions.includes('file.selected.read')) input.text = text
  if (c.permissions.includes('results.selection.read')) {
    const i = result?.spec.model.species.findIndex((s) => s.id === item.speciesId) ?? -1
    if (!result || i < 0 || !Number.isFinite(item.level) || item.level < 0)
      throw Error('Choose a matching run and a valid threshold')
    Object.assign(input, {
      item,
      series: { speciesId: item.speciesId, t: result.t, y: result.values[i] },
    })
  }
  const value = await guest(pack.code, input, id)
  if (value?.kind === 'changes' && c.permissions.includes('changes.propose')) return value
  if (
    value?.kind === 'download' &&
    c.permissions.includes('download.propose') &&
    typeof value.text === 'string'
  )
    return value
  if (
    c.kind === 'analysis' &&
    value?.kind === 'metric' &&
    typeof value.label === 'string' &&
    (value.value === null || Number.isFinite(value.value))
  )
    return value
  throw Error('Unsupported or unauthorized output')
}
export function download(name: string, data: string | Blob) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(
    typeof data === 'string' ? new Blob([data], { type: 'text/plain;charset=utf-8' }) : data,
  )
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10000)
}
