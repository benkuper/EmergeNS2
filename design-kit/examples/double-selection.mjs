// Single-file command for the script editor. The only possible effect is a proposed edit.
export default ({ model, selectedIds }) => ({
  kind: "changes",
  baseRevision: model.revision,
  ops: model.species.filter(s => selectedIds.includes(s.id))
    .map(s => ({ op: "setInitial", speciesId: s.id, value: s.initial * 2 }))
});
