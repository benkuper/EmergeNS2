/** JSON projections provided only with the corresponding read grant. */
export type ModelInput = {
  model: { revision: number; species: { id: string; initial: number }[] }
  selectedIds: string[]
}
export type ImportInput = ModelInput & { text: string }
export type ObserverInput = {
  item: { speciesId: string; level: number }
  series: { speciesId: string; t: number[]; y: number[] }
}
export type Changes = {
  kind: 'changes'
  baseRevision: number
  ops: { op: 'setInitial'; speciesId: string; value: number }[]
}
export type Download = { kind: 'download'; text: string; name?: string; mediaType?: string }
export type Metric = {
  kind: 'metric'
  label: string
  value: number | null
  unit?: string
  status?: string
}
export type Importer = (input: ImportInput) => Changes
export type Exporter = (input: ModelInput) => Download
export type Command = (input: ModelInput) => Changes
export type Observer = (input: ObserverInput) => Metric
