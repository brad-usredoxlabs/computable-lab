import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import type {AppContext} from '../server.js';
import {RecordRevisionService,object,recipeHash,contentHash,revisionRef,type RevisionRef} from '../revisions/RecordRevisionService.js';
import {readProtocolMethod,readRunProtocolView} from './RunProtocolView.js';
import {stageLocalMethod} from './LocalMethodSave.js';
import {effectiveLocalMethod} from './LocalMethod.js';
export interface LibraryRef {kind:'record';type:string;id:string;revisionRef:RevisionRef}
export interface ResourcePolicy {allowedKinds?:string[];roleField:string;bindingField:string;refField:string;value:'id'|'ref';paths:string[];definitionField?:string;definitionId?:string}
export interface LibraryPolicy {schema:string;localSchema:string;graphSchema:string;graphPrefix:string;eventPrefix:string;instancePrefix:string;physicalKinds:string[];provenanceFields:string[];forbiddenEventFields:string[];forbiddenRecipeFields:string[];resources:Record<string,ResourcePolicy>;parameterKeywords:string[];numericConstraints:string[];parameterPaths:string[];planningStates:Record<string,{field:string;allowed:string[]}>;graphRunPaths:string[];actualRunFields:string[]}
export const libraryPolicy=()=>parse(readFileSync(new URL('../../../config/drafting/protocol-library.yaml',import.meta.url),'utf8')) as LibraryPolicy;
export const pointerParts=(path:string)=>path.split('/').slice(1).map(key=>key.replace(/~1/g,'/').replace(/~0/g,'~'));
export function atPath(value:unknown,path:string):unknown {return pointerParts(path).reduce<unknown>((v,key)=>v&&typeof v==='object'?(v as Record<string,unknown>)[key]:undefined,value)}
export function putPath(value:Record<string,unknown>,path:string,next:unknown){const keys=pointerParts(path);let cursor=value;for(const key of keys.slice(0,-1)){if(['__proto__','constructor','prototype'].includes(key)||!cursor[key]||typeof cursor[key]!=='object')throw new Error('Invalid binding path: '+path);cursor=cursor[key] as Record<string,unknown>}const key=keys.at(-1)!;if(['__proto__','constructor','prototype'].includes(key)||!Object.hasOwn(cursor,key))throw new Error('Missing binding path: '+path);cursor[key]=next}
export function assertShape(ctx:AppContext,value:unknown,schema:string){const v=ctx.validator.validate(value,schema);if(!v.valid)throw new Error(JSON.stringify(v.errors))}
export async function readLibraryRecord(ctx:AppContext,actor:string,id:string){const r=await ctx.store.get(id);if(!r||!await ctx.authorizationService.canAccess(actor,'read',r))throw new Error('A method dependency is unavailable: '+id);return r}
export async function readLibraryPin(ctx:AppContext,actor:string,ref:LibraryRef,requireCurrent=false){
 const head=await readLibraryRecord(ctx,actor,ref.id),r=await new RecordRevisionService(ctx.store).read(ref.revisionRef,ref.id);
 if(!await ctx.authorizationService.canAccess(actor,'read',r))throw new Error('A pinned dependency is inaccessible: '+ref.id);
 if(requireCurrent&&recipeHash(head.payload)!==recipeHash(r.payload.snapshot))throw new Error('A method dependency changed. Review a new pin: '+ref.id);
 return {...head,payload:r.payload.snapshot};
}
function references(value:unknown):Record<string,unknown>[] {if(Array.isArray(value))return value.flatMap(references);if(!value||typeof value!=='object')return [];const v=object(value);if(v.kind==='record'&&typeof v.id==='string')return v.type==='record-revision'?[]:[v];return Object.values(v).flatMap(references)}
function assertNoActuals(value:unknown,config:LibraryPolicy){
 if(Array.isArray(value)){value.forEach(item=>assertNoActuals(item,config));return}if(!value||typeof value!=='object')return;
 for(const [key,child] of Object.entries(object(value))){if(config.forbiddenEventFields.includes(key))throw new Error('Actual execution facts cannot be published as planned instructions: '+key);assertNoActuals(child,config)}
}
export async function publishedRevision(ctx:AppContext,actor:string,id:string):Promise<RevisionRef>{
 const head=await readLibraryRecord(ctx,actor,id),pub=object(object(head.payload).publication),review=await readLibraryRecord(ctx,actor,String(pub.reviewId));
 const p=object(review.payload),result=object(object(p.compiled).result);
 if(p.status!=='accepted'||result.localProtocolId!==id||!object(result.localProtocolRevisionRef).id)throw new Error('The method publication is incomplete or not accepted. Retry its original review.');
 return result.localProtocolRevisionRef as RevisionRef;
}
export async function readPublishedMethod(ctx:AppContext,actor:string,id:string,pin:RevisionRef){
 const root=await readLibraryPin(ctx,actor,{kind:'record',type:'local-protocol',id,revisionRef:pin}),publication=object(object(root.payload).publication);
 assertShape(ctx,publication,libraryPolicy().schema+'#/$defs/publication');
 const review=object((await readLibraryRecord(ctx,actor,String(publication.reviewId))).payload),result=object(object(review.compiled).result);
 if(review.status!=='accepted'||review.revision!==publication.reviewRevision||result.localProtocolId!==id||object(result.localProtocolRevisionRef).id!==pin.id)throw new Error('The method publication is incomplete or not accepted.');
 const dependencies=publication.dependencies as LibraryRef[],graphs:Record<string,unknown>[]=[];
 for(const dependency of dependencies)await readLibraryPin(ctx,actor,dependency);
 const view=await readProtocolMethod(ctx,actor,id,pin),protocol=object(view.protocol.payload);
 if(contentHash(protocol)!==publication.effectiveHash)throw new Error('The published effective method no longer matches its closure.');
 for(const step of publication.steps as Array<{stepId:string;mode:string;graph?:LibraryRef}>){if(step.graph){const graph=await readLibraryPin(ctx,actor,step.graph);assertShape(ctx,graph.payload,libraryPolicy().graphSchema);graphs.push({stepId:step.stepId,...object(graph.payload)})}}
 return {methodId:id,revisionRef:pin,title:String(object(root.payload).title),publication:publication as any,protocol,graphs,localProtocol:root};
}
export async function listPublishedMethods(ctx:AppContext,actor:string){
 const result=[];for(const record of await ctx.store.list({kind:'local-protocol'})){if(!object(record.payload).publication||!await ctx.authorizationService.canAccess(actor,'read',record))continue;try{const pin=await publishedRevision(ctx,actor,record.recordId),view=await readPublishedMethod(ctx,actor,record.recordId,pin);result.push({methodId:view.methodId,revisionRef:pin,title:view.title,steps:view.publication.steps.length})}catch{/* Incomplete or inaccessible versions are not ready library entries. */}}
 return result;
}
export async function stageProtocolPublication(ctx:AppContext,actor:string,intent:Record<string,unknown>,now:()=>string){
 const config=libraryPolicy();assertShape(ctx,intent,config.schema+'#/$defs/publish');
 const run=await readLibraryRecord(ctx,actor,String(intent.runId));
 if(!intent.sourceRevisionRef){
  try{intent.sourceRevisionRef=(await readRunProtocolView(ctx,actor,run.recordId,String(intent.sourceId))).revisionRef}catch{/* A newly reviewed improvement can name its native source-run provenance. */}
  if(!intent.sourceRevisionRef){const source=await readLibraryRecord(ctx,actor,String(intent.sourceId));if(object(object(source.payload).method).origin&&object(object(object(source.payload).method).origin).id===run.recordId)intent.sourceRevisionRef=revisionRef((await new RecordRevisionService(ctx.store,now).capture(source,actor,'derivation')).recordId)}
  if(!intent.sourceRevisionRef)throw new Error('Choose a reviewed local method pinned to this run.');
 }
 const sourceRef:LibraryRef={kind:'record',type:'local-protocol',id:String(intent.sourceId),revisionRef:intent.sourceRevisionRef as RevisionRef};
 const local=await readLibraryPin(ctx,actor,sourceRef,true),lp=object(local.payload);if(lp.kind!=='local-protocol'||!lp.method)throw new Error('Save and review a local method before publishing it.');
 const view=await readProtocolMethod(ctx,actor,local.recordId,sourceRef.revisionRef);if(view.localMethod?.requiresReview)throw new Error('Resolve local-method compatibility and correspondence before publication.');
 const revisions=new RecordRevisionService(ctx.store,now),dependencies=new Map<string,LibraryRef>();
 const preserve=async(ref:Record<string,unknown>):Promise<LibraryRef>=>{
  const head=await readLibraryRecord(ctx,actor,String(ref.id)),kind=String(object(head.payload).kind);
  if(config.physicalKinds.includes(kind))throw new Error('Bind physical resources on the run, not in the reusable recipe: '+head.recordId);
  const pin=(ref.revisionRef??revisionRef((await revisions.capture(head,actor,'derivation')).recordId)) as RevisionRef,entry:LibraryRef={kind:'record',type:kind,id:head.recordId,revisionRef:pin};
  if(dependencies.has(entry.id)){if(dependencies.get(entry.id)!.revisionRef.id!==pin.id)throw new Error('Conflicting dependency pins: '+entry.id);return entry}
  const frozen=await readLibraryPin(ctx,actor,entry,true);dependencies.set(entry.id,entry);
  const body={...object(frozen.payload)};for(const key of config.provenanceFields)delete body[key];
  for(const child of references(body))await preserve(child);
  return entry;
 };
 const parent=object(lp.inherits_from),source=await readLibraryPin(ctx,actor,parent as unknown as LibraryRef,true);
 // Source-method and origin are provenance pins. Physical origin facts are not
 // traversed as reusable recipe dependencies.
 dependencies.set(sourceRef.id,sourceRef);await preserve(parent);
 const working=effectiveLocalMethod(object(source.payload),{...lp,overrides:{...object(lp.overrides),substitutions:[]}}).protocol;
 const baseline=effectiveLocalMethod(object(source.payload),{title:object(source.payload).title,branch_resolution:lp.branch_resolution,overrides:{}}).protocol;
 delete baseline.branch_axes;delete working.branch_axes;
 const roles=structuredClone(object(working.roles)),assignments=intent.roleAssignments as Array<{category:string;sourceId:string;roleId:string;description?:string}>;
 if(new Set(assignments.map(a=>a.category+'\0'+a.sourceId)).size!==assignments.length)throw new Error('A source resource has more than one role assignment.');
 for(const a of assignments){const field=config.resources[a.category]!.roleField,entries=(roles[field]??[]) as Record<string,unknown>[];if(!entries.some(entry=>entry.roleId===a.roleId))roles[field]=[...entries,{roleId:a.roleId,...(a.description?{description:a.description}:{})}]}
 working.roles=roles;working.title=intent.title;
 // Declared publication option (protocol-library.schema.yaml #/$defs/publish):
 // a step without a pinned realization graph auto-classifies as
 // documentation-only instead of blocking publication. The auto-classified
 // steps are listed in the review recordFields; the strict default is unchanged.
 const autoDoc=intent.defaultUnrealizedToDocumentationOnly===true,autoClassified:string[]=[];
 const executableStep=(step:Record<string,unknown>)=>step.realizationMode!=='documentation-only'&&(!autoDoc||Boolean(object(step.subGraphRef).id));
 const declaredBindings=intent.parameterBindings as Record<string,unknown>[]|undefined;
 if(declaredBindings){const keys=declaredBindings.map(b=>[b.stepId,b.eventId,b.path].join('\0'));if(new Set(keys).size!==keys.length)throw new Error('A scientific input has more than one parameter mapping.');if(declaredBindings.some(b=>!(working.steps as Record<string,unknown>[]).some(step=>step.stepId===b.stepId&&executableStep(step))))throw new Error('A parameter mapping names an unknown executable step.')}
 const manifest=[];let executable=0;const usedAssignments=new Set<string>();
 for(const step of working.steps as Record<string,unknown>[]){
  const stepId=String(step.stepId);if(step.realizationMode==='documentation-only'){if(object(step.subGraphRef).id)throw new Error('Documentation-only steps cannot contain a graph.');manifest.push({stepId,mode:'documentation-only'});continue}
  const ref=object(step.subGraphRef);
  if(autoDoc&&!ref.id){autoClassified.push(stepId);manifest.push({stepId,mode:'documentation-only'});continue}
  if(!ref.id||!object(ref.revisionRef).id||ref.type!=='event-graph')throw new Error('Each executable step needs a reviewed, pinned event graph: '+stepId);
  const original=await readLibraryPin(ctx,actor,ref as unknown as LibraryRef,true),gp=object(original.payload);assertShape(ctx,gp,config.graphSchema);
  const events=structuredClone(gp.events as Record<string,unknown>[]);if(!events.length)throw new Error('An executable step cannot publish an empty graph: '+stepId);assertNoActuals(events,config);
  for(const event of events){
   for(const [category,policy] of Object.entries(config.resources))for(const path of policy.paths){
    const pointer='/details/'+path.split('.').join('/'),value=atPath(event,pointer);if(value===undefined)continue;
    const sourceId=typeof value==='string'?value:String(object(value).id??'');
    if(typeof value==='string'&&value.startsWith('{{'))continue;
    const assigned=assignments.find(a=>a.category===category&&a.sourceId===sourceId);
    if(assigned){usedAssignments.add(category+'\0'+sourceId);putPath(event,pointer,`{{${category}.${assigned.roleId}}}`)}
    else if(policy.value==='id')throw new Error('Assign this run resource to a reusable role: '+sourceId);
    else if(typeof value==='string')putPath(event,pointer,await preserve({kind:'record',id:value}));
   }
   for(const ref of references(event))Object.assign(ref,await preserve(ref));
  }
  const parameterBindings=declaredBindings?declaredBindings.filter(binding=>binding.stepId===stepId):(object(gp.roleTemplate).parameterBindings??[]) as Record<string,unknown>[];
  for(const binding of parameterBindings){const event=events.find(e=>e.eventId===binding.eventId);if(!config.parameterPaths.some(path=>'/details/'+path.split('.').join('/')===binding.path)||!event||atPath(event,String(binding.path))===undefined)throw new Error('A parameter binding does not name a declared scientific input field.');if(!(working.parameters as Record<string,unknown>[]|undefined)?.some(p=>p.name===binding.parameter))throw new Error('Undeclared parameter: '+String(binding.parameter))}
  const graphId=config.graphPrefix+contentHash({actor,source:ref,events,parameterBindings}).slice(0,24),payload={kind:'event-graph',id:graphId,name:String(step.label??stepId),events,labwares:[],roleTemplate:{version:1,parameterBindings}};
  assertShape(ctx,payload,config.graphSchema);const prior=await ctx.store.get(graphId);if(prior&&contentHash(prior.payload)!==contentHash(payload))throw new Error('A reusable graph identity changed.');
  if(!prior){const saved=await ctx.store.create({envelope:{recordId:graphId,schemaId:config.graphSchema,payload}});if(!saved.success)throw new Error(saved.error)}
  const graph=(await ctx.store.get(graphId))!,graphRef:LibraryRef={kind:'record',type:'event-graph',id:graphId,revisionRef:revisionRef((await revisions.capture(graph,actor,'derivation')).recordId)};
  dependencies.set(graphId,graphRef);await preserve(ref);step.subGraphRef=graphRef;manifest.push({stepId,mode:'executable',graph:graphRef});executable++;
 }
 if(!executable)throw new Error('This method has no executable steps to publish for run planning.');
 if(assignments.some(a=>!usedAssignments.has(a.category+'\0'+a.sourceId)))throw new Error('A role assignment does not name a resource used by the reviewed graphs.');
 for(const key of config.forbiddenRecipeFields)if(Object.hasOwn(working,key))throw new Error('Remove run-specific recipe fields before publication: '+key);
 for(const ref of references(object(lp.overrides)))await preserve(ref);
 const originRef:LibraryRef={kind:'record',type:String(object(run.payload).kind),id:run.recordId,revisionRef:revisionRef((await revisions.capture(run,actor,'derivation')).recordId)};
 const request=String(intent.requestId),separator=request.lastIndexOf('-'),reviewId=request.slice(0,separator),reviewRevision=Number(request.slice(separator+1));
 const publication={version:1,reviewId,reviewRevision,sourceMethod:sourceRef,sourceRun:originRef,steps:manifest,dependencies:[...dependencies.values()].sort((a,b)=>a.id.localeCompare(b.id))};
 const result=await stageLocalMethod(ctx,actor,{sourceId:source.recordId,sourceRevision:parent.revisionRef as RevisionRef,source:baseline,working,review:{rationale:intent.rationale,substitutions:object(lp.overrides).substitutions??[],supersedesId:local.recordId},runId:run.recordId,...(lp.branch_resolution?{branchResolution:lp.branch_resolution as unknown[]}:{}),publication},now);
 return {...result,protocolMethodSaved:true,operation:intent.operation,procedureId:source.recordId,procedureRevisionRef:parent.revisionRef,runId:run.recordId,summary:'Publish '+String(intent.title)+' with '+manifest.length+' pinned steps.',publication:object((await ctx.store.get(result.localProtocolId))!.payload).publication,recordFields:[{label:'Research-use method',value:String(intent.title)},{label:'Step graphs and source dependencies',value:publication.dependencies.map(ref=>ref.id+' @ '+ref.revisionRef.id).join('\n')},{label:'Role assignments',value:assignments.map(a=>a.sourceId+' → '+a.roleId).join('\n')},{label:'Parameters and constraints',value:JSON.stringify(working.parameters??[])},...(autoDoc&&autoClassified.length?[{label:'Auto-classified documentation-only steps',value:autoClassified.join('\n')}]:[])]};
}

/** Authorized native surface context: source candidates, reusable inputs and
 * the run's current concrete deck. Reads create no revisions or drafts. */
export async function protocolLibraryContext(ctx:AppContext,actor:string,runId:string,protocolId?:string,sourceRevisionId?:string){
 const run=await readLibraryRecord(ctx,actor,runId),rp=object(run.payload),id=rp.methodEventGraphId;
 const graph=typeof id==='string'?await readLibraryRecord(ctx,actor,id):null;
 let source:Record<string,unknown>|undefined;
 if(protocolId){
  let view:Awaited<ReturnType<typeof readRunProtocolView>>;try{view=await readRunProtocolView(ctx,actor,runId,protocolId)}catch(error){if(!sourceRevisionId)throw error;const pin={kind:'record' as const,type:'record-revision' as const,id:sourceRevisionId},method=await readProtocolMethod(ctx,actor,protocolId,pin);if(object(object(object(method.localProtocol?.payload).method).origin).id!==runId)throw new Error('The reviewed improvement belongs to another run.');view={...method,runId,protocolId,revisionRef:pin,readOnly:true,bindings:{}}}const local=view.localProtocol;
  if(local){
   const protocol=object(view.protocol.payload),inputs:Record<string,unknown>[]=[],parameterTargets:Record<string,unknown>[]=[],parameterBindings:Record<string,unknown>[]=[];
   for(const step of protocol.steps as Record<string,unknown>[]){const ref=object(step.subGraphRef);if(ref.type!=='event-graph'||!object(ref.revisionRef).id)continue;const stored=await readLibraryPin(ctx,actor,ref as unknown as LibraryRef);for(const event of (object(stored.payload).events??[]) as Record<string,unknown>[])for(const [category,policy] of Object.entries(libraryPolicy().resources))for(const path of policy.paths){const value=atPath(event,'/details/'+path.split('.').join('/'));if(value===undefined||typeof value==='string'&&value.startsWith('{{'))continue;const sourceId=typeof value==='string'?value:String(object(value).id??'');if(sourceId&&!inputs.some(input=>input.category===category&&input.sourceId===sourceId))inputs.push({category,sourceId,required:policy.value==='id'})}}
   for(const step of protocol.steps as Record<string,unknown>[]){const ref=object(step.subGraphRef);if(ref.type!=='event-graph'||!object(ref.revisionRef).id)continue;const g=await readLibraryPin(ctx,actor,ref as unknown as LibraryRef);parameterBindings.push(...((object(object(g.payload).roleTemplate).parameterBindings??[]) as Record<string,unknown>[]));for(const event of object(g.payload).events as Record<string,unknown>[])for(const path of libraryPolicy().parameterPaths){const pointer='/details/'+path.split('.').join('/'),value=atPath(event,pointer);if(value!==undefined)parameterTargets.push({stepId:step.stepId,eventId:event.eventId,path:pointer,value})}}
   source={sourceId:local.recordId,...(view.revisionRef?{sourceRevisionRef:view.revisionRef}:{}),title:String(object(local.payload).title),roles:protocol.roles??{},parameters:protocol.parameters??[],steps:protocol.steps,inputs,parameterTargets,parameterBindings};
  }
 }
 return {runId,resources:Object.entries(libraryPolicy().resources).map(([category,p])=>({category,roleField:p.roleField,field:p.definitionId??p.refField,definitionField:p.definitionField??null})),methods:await listPublishedMethods(ctx,actor),...(source?{source}:{}),...(graph?{graph:{id:graph.recordId,events:object(graph.payload).events,labwares:object(graph.payload).labwares,equipments:object(graph.payload).equipments??{}}}:{})};
}
