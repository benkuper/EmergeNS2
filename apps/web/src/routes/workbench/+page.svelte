<script lang="ts">
import {onMount} from 'svelte'
import {base} from '$app/paths'
import {Play,Undo2,Download,FolderOpen,PanelLeft,PanelRight,Network,Plus,Trash2,Pause,Square,FlaskConical} from '@lucide/svelte'
import {get,set} from 'idb-keyval'
import type {RunSpec,ResultManifest} from '@core/contracts/types'
import {example,Journal,apply,species,projection,estimate,type Proposal} from '@core/workbench'
import {guest} from '@core/extension-host'
import template from '../../../../../design-kit/examples/double-selection.mjs?raw'
import {builtin,invoke,download} from '$lib/tools'
import {discover,start,trial} from '$lib/provider'
import Plot from '$lib/Plot.svelte'
import './style.css'
let openInput:HTMLInputElement
let journal=new Journal()
let spec=$state.raw<RunSpec>(example)
let model=$derived(spec.model)
let selected=$state(['A']),tab=$state('Model'),left=$state(true),right=$state(true)
let message=$state(''),ready=$state(false),saved=$state(false)
let runs=$state.raw<ResultManifest[]>([]),index=$state(0),result=$derived(runs[index])
let job=$state.raw<ReturnType<typeof start>>(),progress=$state(0),paused=$state(false),busy=$state(false)
let script=$state(template),pending=$state.raw<Proposal>(),monitor=$state({speciesId:'B',level:5}),metric=$state('')
let lab=$state.raw<Awaited<ReturnType<typeof discover>>>(null),remote=$state(false),token=$state('')
let pack=$state.raw(builtin)
let canUndo=$state(false)
function fail(e:unknown){message=String(e)}
function load(p:any){
 if(p?.version!==1)throw Error('Unsupported project format')
 const next=new Journal(p.spec)
 if(p.monitor&&typeof p.monitor.speciesId==='string'&&Number.isFinite(p.monitor.level))monitor=p.monitor
 journal=next;spec=next.spec;selected=[spec.model.species[0].id];pending=undefined;runs=[];canUndo=false;metric='';tab='Model'
}
onMount(()=>{
 get('draft').then(p=>{if(p)load(p)}).catch(fail).finally(()=>ready=true)
 discover(base).then(value=>lab=value).catch(()=>message='Lab unavailable. Local execution is ready.')
 return ()=>job?.cancel()
})
const project=$derived({version:1,spec,monitor})
$effect(()=>{
 if(ready){saved=false;set('draft',$state.snapshot(project)).then(()=>saved=true).catch(fail)}
})
function edit(change:(draft:RunSpec)=>void){
 try{spec=journal.edit(change);canUndo=true;pending=undefined;message='';metric=''}
 catch(e){fail(e);spec=structuredClone(journal.spec)}
}
function undo(){spec=journal.undo();canUndo=!!journal.history.length;pending=undefined;metric='';message=''}
function addSpecies(){
 let i=model.species.length+1
 while(model.species.some(s=>s.id==='S'+i))i++
 edit(s=>s.model.species.push(species('S'+i)))
}
function addReaction(){
 let i=model.reactions.length+1
 while(model.reactions.some(r=>r.id==='r'+i))i++
 edit(s=>s.model.reactions.push({id:'r'+i,left:[model.species[0].id],right:model.species[1]?[model.species[1].id]:[],rate:.1,reverse:0}))
}
function side(value:string){return value.split('+').map(x=>x.trim()).filter(Boolean)}
async function run(){
 message='';progress=0;paused=false;busy=true;metric=''
 try{
 let out:ResultManifest
 if(remote&&lab)out=await trial(lab.apiBase,spec,token)
 else{job=start(spec,p=>progress=p);out=await job.result}
 runs=[out,...runs].slice(0,12);index=0;tab='Results';progress=1
 }catch(e){fail(e)}finally{busy=false;job=undefined}
}
async function tool(id:string,text?:string){
 pending=undefined;message='';metric=''
 const snapshot=spec,selection=selected.join(',')
 try{
 const out=id==='script'?await guest(script,{model:projection(model),selectedIds:[...selected]}):await invoke(pack,id,model,[...selected],$state.snapshot(monitor),result,text)
 if(spec!==snapshot||selection!==selected.join(','))throw Error('Selection changed. Try again.')
 if(id!=='script'&&out.kind==='download')download('starting.levels.tsv',out.text)
 else if(id!=='script'&&out.kind==='metric')metric=out.label+' · '+(out.value===null?'Not observed':out.value+' s')
 else{apply(structuredClone(model),out,['changes.propose']);pending=out}
 }catch(e){fail(e)}
}
function read(event:Event,handler:(contents:string)=>void){
 const input=event.currentTarget as HTMLInputElement,file=input.files?.[0];input.value=''
 if(!file)return
 if(file.size>4194304){message='File exceeds 4 MiB';return}
 file.text().then(handler).catch(fail)
}
</script>
<header>
 <a href="{base}/" class="brand"><Network size={24}/>EmergeNS</a><span class="divider"></span><strong>Reaction network</strong>
 <small>{saved?'Saved locally':'Local draft'}</small><div class="grow"></div>
 <button disabled={!canUndo} onclick={undo}><Undo2/>Undo</button>
 <button onclick={()=>openInput.click()}><FolderOpen/>Open</button>
 <input hidden type="file" accept=".json" bind:this={openInput} onchange={e=>read(e,t=>load(JSON.parse(t)))}/>
 <button onclick={()=>download('project.json',JSON.stringify(project,null,2))}><Download/>Save JSON</button>
</header>
<div class="bar">
 <button aria-label="Toggle navigator" onclick={()=>left=!left}><PanelLeft/></button>
 {#each ['Model','Results','Extensions'] as t}<button class={{active:tab===t}} onclick={()=>tab=t}>{t}</button>{/each}
 <div class="grow"></div>
 {#if busy}<progress value={progress}></progress>{/if}
 {#if lab}<select bind:value={remote} aria-label="Run location"><option value={false}>Local only</option><option value={true}>Lab server</option></select>{:else}<span class="location">Local only</span>{/if}
 {#if job}
 <button onclick={()=>{paused=!paused;job?.pause(paused)}}><Pause/>{paused?'Resume':'Pause'}</button>
 <button onclick={()=>job?.cancel()}><Square/>Stop</button>
 {:else}<button class="primary" disabled={!ready||busy} onclick={run}><Play/>{remote?'Submit approved inputs':'Run'}</button>{/if}
 <button aria-label="Toggle inspector" onclick={()=>right=!right}><PanelRight/></button>
</div>
{#if remote&&lab}
<section><strong>Review before submission · retention {lab.retention} hours</strong><pre>{JSON.stringify(spec,null,2)}</pre><label>Lab token <input type="password" bind:value={token}/></label></section>
{/if}
{#if message}<div role="alert">{message}<button onclick={()=>message=''}>Dismiss</button></div>{/if}
<main>
{#if left}
<aside>
 <h3>Network</h3>
 <h4>Species · {model.species.length}</h4>
 {#each model.species as s}
 <label class="row"><input type="checkbox" value={s.id} bind:group={selected} onchange={()=>pending=undefined}/><b>{s.id}</b>{s.name}</label>
 {/each}
 <h4>Reactions · {model.reactions.length}</h4>
 {#each model.reactions as r}<button class="row" onclick={()=>tab='Model'}>{r.left.join(' + ')||'∅'} {r.reverse?'⇌':'→'} {r.right.join(' + ')||'∅'}</button>{/each}
 <hr/><h4>Runs · {runs.length}</h4>
 {#each runs as r,i}<button class={{row:true,active:tab==='Results'&&index===i}} onclick={()=>{tab='Results';index=i;metric=''}}>Rev {r.spec.model.revision} · {r.provider} · {r.spec.duration} s</button>{:else}<small>Run the model to record a trace.</small>{/each}
</aside>
{/if}
<article>
{#if tab==='Model'}
 <div class="title"><h1>Model editor</h1><small>Revision {model.revision}</small></div>
 <section>
 <div class="title"><h2>Species</h2><button onclick={addSpecies}><Plus/>Species</button></div>
 <div class="scroll"><table><thead><tr><th>ID</th><th>Name</th><th>Initial · µM</th><th>Fixed</th><th></th></tr></thead><tbody>
 {#each model.species as s,i}
 <tr><td><b>{s.id}</b></td><td><input aria-label={'Name '+s.id} value={s.name} onchange={e=>edit(d=>d.model.species[i].name=e.currentTarget.value)}/></td>
 <td><input aria-label={'Initial '+s.id} type="number" step="any" value={s.initial} onchange={e=>edit(d=>d.model.species[i].initial=e.currentTarget.valueAsNumber)}/></td>
 <td><input aria-label={'Fixed '+s.id} type="checkbox" checked={s.fixed} onchange={e=>edit(d=>d.model.species[i].fixed=e.currentTarget.checked)}/></td>
 <td><button aria-label={'Remove '+s.id} onclick={()=>edit(d=>d.model.species.splice(i,1))}><Trash2/></button></td></tr>
 {/each}</tbody></table></div>
 </section>
 <section><div class="title"><h2>Reactions</h2><button onclick={addReaction}><Plus/>Reaction</button></div>
 <div class="scroll"><table><thead><tr><th>ID</th><th>Reactants</th><th>Products</th><th>Forward</th><th>Reverse</th><th></th></tr></thead><tbody>
 {#each model.reactions as r,i}
 <tr><td><b>{r.id}</b></td>
 {#each ['left','right'] as k}
 <td><input aria-label={k+' '+r.id} value={(k==='left'?r.left:r.right).join(' + ')} onchange={e=>edit(d=>d.model.reactions[i][k as 'left'|'right']=side(e.currentTarget.value))}/></td>
 {/each}
 {#each ['rate','reverse'] as k}<td><input aria-label={k+' '+r.id} type="number" step="any" value={r[k as 'rate'|'reverse']} onchange={e=>edit(d=>d.model.reactions[i][k as 'rate'|'reverse']=e.currentTarget.valueAsNumber)}/></td>{/each}
 <td><button aria-label={'Remove '+r.id} onclick={()=>edit(d=>d.model.reactions.splice(i,1))}><Trash2/></button></td></tr>
 {/each}</tbody></table></div>
 <p>Use species IDs separated by +. Repeat an ID for each molecule. A blank side represents the environment.</p></section>
{:else if tab==='Results'}
 <h1>Concentrations</h1>
 {#if result}
 <section><h2>{result.provider} · revision {result.spec.model.revision}</h2><Plot {result}/></section>
 <section><h2>Recorded samples</h2><div class="scroll"><table><thead><tr><th>Time · s</th>{#each result.spec.model.species as s}<th>{s.name} · µM</th>{/each}</tr></thead><tbody>
 {#each result.t.slice(0,100) as t,i}<tr><td>{+t.toPrecision(6)}</td>{#each result.values as col}<td>{+col[i].toPrecision(6)}</td>{/each}</tr>{/each}
 </tbody></table></div><small>Showing {Math.min(100,result.t.length)} of {result.t.length} samples</small></section>
 {:else}<section>Run a simulation to view its trajectory.</section>{/if}
{:else}
 <h1>Extensions</h1>
 <section><h2>Selection command</h2><p>Share species IDs, starting values and selected IDs with this isolated script. Review changes before applying.</p>
 <textarea aria-label="Script" bind:value={script}></textarea><button class="primary" onclick={()=>tool('script')}>Preview edits</button>
 </section>
 {#if pending}<section><h2>Proposed starting levels</h2>
 {#each pending.ops as op}<p>{op.speciesId} · {model.species.find(s=>s.id===op.speciesId)?.initial} → {op.value} µM</p>{/each}
 <button class="primary" onclick={()=>edit(d=>apply(d.model,pending!,['changes.propose']))}>Apply changes</button><button onclick={()=>pending=undefined}>Discard</button>
 </section>{/if}
 <section><h2>{pack.manifest.id} · {pack.manifest.version}</h2>
 <div class="actions">{#each pack.manifest.contributions as c}
 {#if c.kind==='importer'}<label>{c.title}<input type="file" accept=".tsv" onchange={e=>read(e,t=>tool(c.id,t))}/></label>
 {:else if c.kind==='item'}<div><h3>{pack.schema.title}</h3>
 <label>Species<select bind:value={monitor.speciesId}>{#each model.species as s}<option value={s.id}>{s.name}</option>{/each}</select></label>
 <label>Threshold · µM<input aria-label="Threshold" type="number" min={pack.schema.properties.level.minimum} bind:value={monitor.level}/></label></div>
 {:else}<button onclick={()=>tool(c.id)}>{c.title}</button>{/if}
 {/each}</div>{#if metric}<p>{metric}</p>{/if}
 </section>
{/if}
</article>
{#if right}
<aside class="right"><h3><FlaskConical/>Simulation</h3>
 <h4>Method</h4><strong>Euler · fixed step</strong>
 {#each [['duration','Duration · s'],['step','Step · s'],['every','Steps per sample']] as field}
 <label class="field">{field[1]}<input aria-label={field[1]} type="number" step="any" value={spec[field[0] as 'step']} onchange={e=>edit(d=>d[field[0] as 'step']=e.currentTarget.valueAsNumber)}/></label>
 {/each}
 <hr/><h4>Output estimate</h4><p>{estimate(spec).steps.toLocaleString()} steps<br/>{estimate(spec).samples.toLocaleString()} samples<br/>{(estimate(spec).bytes/1024).toFixed(1)} KiB of values</p>
</aside>
{/if}
</main>
