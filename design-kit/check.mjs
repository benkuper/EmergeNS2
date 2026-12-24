// Contract examples only. Node executes the included, trusted fixtures directly.
// Never load third-party code this way in an extension host.
import { readFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import * as api from './examples/handlers.mjs';
import double from './examples/double-selection.mjs';
const manifest = JSON.parse(readFileSync(new URL("./examples/manifest.json",import.meta.url)));
const model = {revision:7, species:[{id:"A",initial:2},{id:"B",initial:0.25}]};
const text = api.saveLevels({ model }).text;
const apply = (proposal, m=model, grants=["changes.propose"]) => {
  if (!grants.includes("changes.propose")) throw Error("No permission");
  if (proposal.kind !== "changes" || proposal.baseRevision !== m.revision) throw Error("Stale revision");
  const next=structuredClone(m), seen=new Set();
  for(const op of proposal.ops){
    const s=next.species.find(s=>s.id===op.speciesId);
    if(!s || seen.has(s.id) || op.op!=="setInitial" || !Number.isFinite(op.value) || op.value<0) throw Error("Invalid edit");
    seen.add(s.id);
    s.initial=op.value;
  }
  next.revision++;
  return next;
};
test("Each contribution has a unique ID and a handler or schema",()=>{
  assert.equal(new Set(manifest.contributions.map(x=>x.id)).size,manifest.contributions.length);
  for(const c of manifest.contributions) {
    if(c.itemType) assert.ok(manifest.contributions.some(x=>x.kind==="item" && x.id===c.itemType));
    if(c.kind==="item") {
    const schema=JSON.parse(readFileSync(new URL("./examples/"+c.schema,import.meta.url)));
    assert.equal(schema.properties.speciesId["x-reference"],"species");
  } else assert.equal(typeof api[c.id],"function");
  }
});
test("Levels export and import preserve the values",()=>{
  assert.deepEqual(apply(api.loadLevels({text,model})).species,model.species);
});
test("Malformed or ambiguous inputs fail",()=>{
  for(const row of ["Z\t1","A\t-1","A\tNaN","A\t2\t","A\t1e999","A\t1\nA\t2","A\t"]) assert.throws(()=>api.loadLevels({text:"speciesId\tinitial\n"+row,model}));
});
test("Standalone command and packaged command agree",()=>{
  const args={model,selectedIds:["B"]};
  assert.deepEqual(double(args),api.scale(args));
  assert.deepEqual(apply(double(args)).species.map(x=>x.initial),[2,0.5]);
});
test("Unapproved or stale proposals fail",()=>{
  const p=api.loadLevels({text,model});
  assert.throws(()=>apply(p,model,[]),/permission/);
  assert.throws(()=>apply(p,{...model,revision:8}),/Stale/);
});
test("Invalid edit cannot partly change a model",()=>{
  const p=api.loadLevels({text,model});p.ops[0].value=3;p.ops[1].value=Infinity;
  assert.throws(()=>apply(p),/Invalid/);assert.equal(model.species[0].initial,2);
});
test("First threshold sample and missing observation stay distinct",()=>{
  const item={speciesId:"A",level:1},series={speciesId:"A",t:[0,1,2],y:[0,1,2]};
  assert.equal(api.firstHit({item,series}).value,1);
  assert.equal(api.firstHit({item:{...item,level:3},series}).value,null);
  assert.throws(()=>api.firstHit({item:{...item,speciesId:"B"},series}),/Mismatched/);
});
