// Proposed EmergeNS extension API v1. These handlers are pure functions.
// The host supplies only approved inputs. It validates every returned proposal.
const change = (id, value) => ({ op: "setInitial", speciesId: id, value });

export function loadLevels({ text, model }) {
  const [header, ...rows] = text.replace(/(?:\r?\n)+$/, "").split(/\r?\n/);
  if (header !== "speciesId\tinitial") throw Error("Expected speciesId and initial columns");
  if (!rows.length) throw Error("No values supplied");
  const valid = new Set(model.species.map(s => s.id));
  const seen = new Set();
  const ops = rows.map((row, i) => {
    const [id, raw, extra] = row.split("\t");
    if (extra !== undefined || !valid.has(id) || seen.has(id)) throw Error("Invalid or duplicate ID at row " + (i + 2));
    if (!raw || !/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw) || !Number.isFinite(Number(raw))) throw Error("Invalid initial value at row " + (i + 2));
    seen.add(id);
    return change(id, Number(raw));
  });
  return { kind:"changes", baseRevision:model.revision, ops };
}

export function saveLevels({ model }) {
  return { kind:"download", name:"starting.levels.tsv", mediaType:"text/tab-separated-values",
    text:["speciesId\tinitial", ...model.species.map(s => s.id + "\t" + s.initial)].join("\n") + "\n" };
}

export function scale({ model, selectedIds }) {
  const ids = new Set(selectedIds);
  return { kind:"changes", baseRevision:model.revision,
    ops:model.species.filter(s => ids.has(s.id)).map(s => change(s.id, 2 * s.initial)) };
}

export function firstHit({ item, series }) {
  if (item.speciesId !== series.speciesId || series.t.length !== series.y.length) throw Error("Mismatched series");
  const i = series.y.findIndex(y => y >= item.level);
  return { kind:"metric", label:"First recorded time at or above threshold",
    value:i < 0 ? null : series.t[i], unit:"s", status:i < 0 ? "notObserved" : "observed" };
}
