import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import type {AppContext} from '../server.js';
import type {ToolRegistry} from '../ai/ToolRegistry.js';
import type {NativeReadTools} from '../ai/NativeReadTools.js';
import {withFileLock} from '../repo/withFileLock.js';
import {object,contentHash,token} from '../revisions/RecordRevisionService.js';
import {FormDraftService,type CompiledDraft} from '../drafts/FormDraftService.js';
import {SequenceService} from '../sequences/SequenceService.js';
import {libraryPolicy,LIBRARY_SCHEMA,libraryRecord,inspectLibraryRecord,suppliedLibrarySource,resolveCurrentTargetSetPin} from '../sequences/SequenceLibrary.js';
import {conservationSnapshot} from '../sequences/ConservationWorkspace.js';
import {resolveSequenceProjects,sequenceProjectIds} from '../sequences/SequenceProjectScope.js';
import {fetchSequenceSource} from '../sequences/sequenceSources.js';
import {parseFasta} from '../sequences/sequenceEngine.js';
import {AgentTaskRuntime,AgentRuntimeError} from './AgentTaskRuntime.js';
import {interactionAdapter,verifyInteractionReferences} from './InteractionAdapters.js';
import {acceptedActiveTab} from './WorkspaceTaskEntry.js';
import {projectAgentTask} from './TaskProjection.js';
import {RetainedSequenceSearch} from './RetainedSequenceSearch.js';
import type {AgentTaskState,RuntimeTask,RuntimeAction,RuntimeCommand,ReviewReference,ConversationBinding} from './types.js';
import {inspectGenomicsHandoff} from '../sequences/GenomicsHandoff.js';
import {ComponentReadinessError,readContinuationSource} from './ComponentContinuation.js';
import type {AclSnapshot} from '../security/AuthorizationService.js';
const BASE='https://computable-lab.com/schema/computable-lab/';
type Scope={taskId:string;actionId:string;expectedRevision:number};
const tuple=(c:CompiledDraft):ReviewReference=>({draftId:c.draftId,revision:c.revision,reviewHash:c.reviewHash});
const residues=(value:unknown)=>String(value??'').replace(/\s/g,'').toUpperCase();

/** Curation metadata surrounds the existing native sequence/draft writers. No engine lives here. */
export class SequenceLibraryTaskService {
 static readonly compositionInputSchema=BASE+'workflow/sequence-library-task.schema.yaml';
 readonly runtime:AgentTaskRuntime;
 constructor(private readonly ctx:AppContext,private readonly root:string,private readonly actor:string){this.runtime=new AgentTaskRuntime(ctx,root,actor)}
 private reader(){return new SequenceService(this.ctx,this.actor).forReading()}
 private validate<T>(raw:unknown,schema:string):T{const checked=this.ctx.validator.validate(raw,schema);if(!checked.valid)throw new AgentRuntimeError(checked.errors.map(e=>e.path+' '+e.message).join('; '),400);return raw as T}
 private async locked<T>(id:string,work:()=>Promise<T>){await this.runtime.get(id);return withFileLock(join(this.root,'_tasks',this.actor,id+'.flow.lock'),work)}
 private async command(id:string,command:RuntimeCommand){const s=await this.runtime.get(id);return(await this.runtime.command(id,{commandId:randomUUID(),expectedRevision:s.revision,command})).state}
 private current(state:AgentTaskState,scope?:{taskId:string;actionId:string}){
  const task=state.tasks.find(t=>t.taskId===(scope?.taskId??state.activeTaskId)),action=task?.actions.find(a=>a.actionId===(scope?.actionId??task.currentActionId));
  if(!task||task.taskId!==state.activeTaskId||!action||task.currentActionId!==action.actionId||action.adapterId!=='sequence-library')throw new AgentRuntimeError('The original Sequence Library task changed.');
  return {task,action};
 }
 private async native(id:string,task:RuntimeTask,action:RuntimeAction){
  if(!action.review)return null;
  const draft=object((await this.reader().read(action.review.draftId)).payload),input=object(draft.input);
  if(draft.actor!==this.actor||input.adapter!==libraryPolicy().nativeAdapter||contentHash(input.taskOwner)!==contentHash({conversationId:id,taskId:task.taskId})||draft.revision!==action.review.revision||object(draft.compiled).reviewHash!==action.review.reviewHash)throw new AgentRuntimeError('The native library review changed.');
  return draft;
 }
 /** Resolve the exact target-set revision behind a start pin and verify actor access.
  * Refuses a stale, unreadable or wrong-kind pin with a visible 409/422. */
 private async targetSetPin(raw:Record<string,unknown>){
  const pin=object(raw.targetSet);
  if(!pin.id)return undefined;
  await resolveCurrentTargetSetPin(this.ctx,this.actor,pin);
  return pin;
 }
 async start(raw:unknown){
  const input=this.validate<{binding?:ConversationBinding;requestId?:string;projectIds?:string[];collectionRef?:{id:string};targetSet?:{id:string;revisionRef:{id:string};contentHash:string};taskOwner?:{conversationId:string;taskId:string};review?:ReviewReference}>(raw,SequenceLibraryTaskService.compositionInputSchema);
  const targetSet=await this.targetSetPin(raw as Record<string,unknown>);
  let state:AgentTaskState,projectIds=input.projectIds??[],entryReview:ReviewReference|undefined;
  if(input.taskOwner){
   state=await this.runtime.get(input.taskOwner.conversationId);
   if(state.activeTaskId!==input.taskOwner.taskId)throw new AgentRuntimeError('The original workspace task changed.');
   if(input.review){
    const draft=object((await this.reader().read(input.review.draftId)).payload),origin=object(draft.input),spec=await interactionAdapter(this.ctx,'sequence-library');
    const tab=acceptedActiveTab(object(object(draft.compiled).result),spec.discovery!.workspaceEntry!,spec.surface);
    if(draft.actor!==this.actor||draft.status!=='accepted'||draft.revision!==input.review.revision||object(draft.compiled).reviewHash!==input.review.reviewHash||origin.adapter!=='workstate'||contentHash(origin.taskOwner)!==contentHash(input.taskOwner)||!tab)throw new AgentRuntimeError('Accept the original library workspace review.');
    projectIds=typeof tab.studyId==='string'?[tab.studyId]:[];entryReview=input.review;
   }
  }else{
   await resolveSequenceProjects(this.reader(),{projectIds});
   state=await this.runtime.attach({binding:input.binding});
   const prior=state.tasks.find(t=>t.requestId===input.requestId);
   if(prior){if(prior.taskId!==state.activeTaskId||contentHash(prior.context.entry)!==contentHash(raw))throw new AgentRuntimeError('This library entry was already used. Reopen its original task.');return this.restoreRead(state.conversationId)}
   if(state.activeTaskId)throw new AgentRuntimeError('Finish the existing task before starting another library curation.');
   state=await this.command(state.conversationId,{type:'start-task',requestId:input.requestId!,prompt:'Curate sequences and a reviewed collection',context:{originRoute:'/sequences/library',surface:'sequences',editorContext:{studyId:projectIds[0]??'',labwares:[],availableVerbs:[],eventSummary:'Standalone Sequence Library'},entry:raw}});
  }
  await resolveSequenceProjects(this.reader(),{projectIds});
  const id=state.conversationId;
  return this.locked(id,async()=>{
   state=await this.runtime.get(id);const task=state.tasks.find(t=>t.taskId===state.activeTaskId);
   if(!task||(input.taskOwner&&task.taskId!==input.taskOwner.taskId))throw new AgentRuntimeError('The original workspace task changed.');
   const existing=task.actions.find(a=>a.adapterId==='sequence-library'&&contentHash(a.input.entryReview)===contentHash(entryReview));
   if(existing){if(existing.actionId!==task.currentActionId)throw new AgentRuntimeError('This library curation already finished.');return projectAgentTask(this.ctx,state)}
   if(task.currentActionId)throw new AgentRuntimeError('Finish the current interaction before opening the library.');
   let fields:Record<string,unknown>={label:'Sequence collection',selection:[],importText:'',alphabet:'iupac_dna',searchDecisions:{}};
   let base:Record<string,unknown>|undefined;
   if(input.collectionRef){const record=await inspectLibraryRecord(this.ctx,this.actor,input.collectionRef.id);if(record.payload.kind!=='sequence-collection')throw new AgentRuntimeError('Choose a sequence collection.');fields={...fields,label:record.payload.label,selection:record.members.map(m=>m.ref.id)};base={ref:input.collectionRef,revision:record.revision};}
   const spec=await interactionAdapter(this.ctx,'sequence-library');
   state=await this.command(id,{type:'request-action',taskId:task.taskId,actionId:'library-'+contentHash([task.taskId,raw]).slice(0,32),capabilityId:spec.capability,surfaceId:spec.surface,input:{projectIds,...(projectIds[0]?{studyId:projectIds[0]}:{}),...(entryReview?{entryReview}:{}),...(targetSet?{targetSet}:{}),...(base?{base}:{}),initialFields:fields}});
   const owned=this.current(state);state=await this.command(id,{type:'update-action',taskId:owned.task.taskId,actionId:owned.action.actionId,workingValues:{fields}});
   return projectAgentTask(this.ctx,state);
  });
 }
 get(id:string){return this.restoreRead(id)}
 async verifyReusableOutput(port:string,value:unknown,receipt:ReviewReference,inspection?:{acl:AclSnapshot}){
  if(port!=='collectionRevision')throw new ComponentReadinessError('incompatible','Choose a reviewed sequence collection.','Save a collection revision.');
  const ref=object(value),record=await readContinuationSource(this.ctx,this.actor,String(ref.id),undefined,inspection?.acl),draft=await readContinuationSource(this.ctx,this.actor,receipt.draftId,undefined,inspection?.acl),result=object(object(object(draft.payload).compiled).result);
  if(contentHash(result.revisionRef)!==contentHash(value)||object(record.payload).sourceRecordId!==result.recordId)throw new ComponentReadinessError('incompatible','The collection revision does not belong to this receipt.','Select the reviewed collection.');
  const inspected=await inspectGenomicsHandoff(this.ctx,this.actor,{handoffType:'library',collectionRef:value}),sources=[];
  for(const item of inspected.sources){const saved=await readContinuationSource(this.ctx,this.actor,item.ref.id,undefined,inspection?.acl);sources.push({recordId:saved.recordId,revision:token(saved)!})}
  return {sources};
 }
 async inspectEntry(_inputs:Record<string,unknown>,inspection?:{acl:AclSnapshot;action?:RuntimeAction}){
  const sources=[];
  for(const id of sequenceProjectIds(inspection?.action?.input??{})){const record=await readContinuationSource(this.ctx,this.actor,id,undefined,inspection?.acl);sources.push({recordId:id,revision:token(record)!})}
  for(const id of object(inspection?.action?.workingValues.fields).selection as string[]??[]){const record=await readContinuationSource(this.ctx,this.actor,id,undefined,inspection?.acl);sources.push({recordId:id,revision:token(record)!})}
  return {sources};
 }
 searches(){return new RetainedSequenceSearch(this.ctx,this.root,this.actor,'sequence-library')}
 async update(id:string,raw:unknown){
  const input=this.validate<Scope&{expectedActionRevision?:number;workingValues:Record<string,unknown>}>(raw,BASE+'workflow/agent-task-runtime.schema.yaml#/$defs/materialUpdate');
  return this.locked(id,async()=>{
   const state=await this.runtime.get(id),{task,action}=this.current(state,input),native=await this.native(id,task,action);
   if(action.status!=='pending'||native&&native.status!=='review'||(input.expectedActionRevision!==undefined?input.expectedActionRevision!==action.revision:state.revision!==input.expectedRevision))throw new AgentRuntimeError('The library review changed. Reload before editing.');
   const incoming=object(input.workingValues.fields),fields={...object(action.workingValues.fields)};
   if(Object.keys(incoming).some(key=>!libraryPolicy().editableFields.includes(key)))throw new AgentRuntimeError('An undeclared library field was supplied.',400);
   Object.assign(fields,structuredClone(incoming));
   for(const key of ['label','importText','sourceName','accessions','inspectedRef'])if(fields[key]!==undefined&&typeof fields[key]!=='string')throw new AgentRuntimeError('Supply text for '+key+'.',400);
   if(!['iupac_dna','iupac_rna','protein'].includes(String(fields.alphabet)))throw new AgentRuntimeError('Choose a declared sequence alphabet.',400);
   if(fields.importOmissions!==undefined&&(!Array.isArray(fields.importOmissions)||fields.importOmissions.some(v=>!Number.isInteger(v)||Number(v)<0)))throw new AgentRuntimeError('Choose valid supplied row indices.',400);
   if(fields.searchDecisions!==undefined&&(!fields.searchDecisions||typeof fields.searchDecisions!=='object'||Array.isArray(fields.searchDecisions)))throw new AgentRuntimeError('Supply search decisions by retained search.',400);
   if(Buffer.byteLength(JSON.stringify(fields))>libraryPolicy().maxSourceBytes)throw new AgentRuntimeError('The supplied input exceeds the declared library limit.',422);
   if(fields.selection!==undefined&&(!Array.isArray(fields.selection)||fields.selection.some(v=>typeof v!=='string')||new Set(fields.selection as string[]).size!==(fields.selection as string[]).length))throw new AgentRuntimeError('Select distinct saved sequence references.',400);
   for(const ref of fields.selection as string[]??[])if((await libraryRecord(this.ctx,this.actor,ref)).payload.kind!=='sequence')throw new AgentRuntimeError('Select sequence records for collection membership.');
   if(fields.inspectedRef)await inspectLibraryRecord(this.ctx,this.actor,String(fields.inspectedRef));
   const presentationOnly=Object.keys(incoming).every(key=>key==='inspectedRef');
   if(action.review&&!presentationOnly)await new FormDraftService(this.ctx,this.actor).reject(action.review);
   return projectAgentTask(this.ctx,await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,fields,...(presentationOnly?{}:{nativeReview:null,reviewBaseline:null,pendingCompile:null})}}));
  });
 }
 async compileReview(id:string,raw:unknown){
  const input=this.validate<Scope&{intent:Record<string,unknown>}>(raw,BASE+'workflow/native-creation-task.schema.yaml');
  return this.locked(id,async()=>{
   const state=await this.runtime.get(id),{task,action}=this.current(state,input);
   if(action.status!=='pending'||state.revision!==input.expectedRevision)throw new AgentRuntimeError('The library proposal belongs to an older review.');
   const prior=await this.native(id,task,action);if(prior&&prior.status!=='review')throw new AgentRuntimeError('Finish the previous native save first.');
   this.validate(input.intent,LIBRARY_SCHEMA);
   const intent=structuredClone(input.intent),fields=object(action.workingValues.fields),filing=sequenceProjectIds(action.input);
   if(['import_sequences','save_collection'].includes(String(intent.operation))){
    if(intent.projectIds===undefined)intent.projectIds=filing;
    if(contentHash(sequenceProjectIds(intent))!==contentHash(filing))throw new AgentRuntimeError('Choose a new curation entry to change destination projects.');
   }
   if(intent.operation==='import_sequences'){
    const supplied=typeof fields.importText==='string'&&fields.importText.trim()?parseFasta(fields.importText):[];
    const fetched=action.workingValues.fetched as Array<Record<string,unknown>>??[];
    for(const row of intent.sequences as Array<Record<string,unknown>>??[]){
     const fromFetch=fetched.some(saved=>saved.label===row.label&&saved.alphabet===row.alphabet&&saved.topology===row.topology&&residues(saved.residues)===residues(row.residues)&&contentHash(saved.source)===contentHash(row.source));
     const fromInput=supplied.some(saved=>saved.label===row.label&&residues(saved.residues)===residues(row.residues))&&row.alphabet===fields.alphabet&&!row.source;
     if(!fromFetch&&!fromInput)throw new AgentRuntimeError('Import only the supplied or retained retrieved sequence rows.');
     if(fromInput)row.source=suppliedLibrarySource(String(fields.importText),String(fields.sourceName??''),String(row.label));
    }
   }
   if(intent.operation==='import_sequences'){delete intent.suppliedInput;if(fields.importText)intent.suppliedInput={text:fields.importText,name:fields.sourceName??'pasted input'};}
   if(intent.operation==='save_collection'){
    // A target-set curation pins its collection to the exact reviewed set
    // revision; a stale pin or a mismatching target-set/search ref blocks save.
    const pin=object(object(action.input).targetSet);
    if(typeof pin.id==='string'){
     await resolveCurrentTargetSetPin(this.ctx,this.actor,pin);
     if(intent.targetSetRef!==undefined&&contentHash(intent.targetSetRef)!==contentHash(object(pin).revisionRef))throw new AgentRuntimeError('The collection must pin this curation\u2019s exact target-set revision.',422);
     intent.targetSetRef=object(pin).revisionRef;
    }
    const base=object(action.workingValues.collection).revisionRef??object(object(action.input.base).ref);
    if(intent.supersedes&&(!base||object(intent.supersedes).id!==object(base).id))throw new AgentRuntimeError('A revision must supersede the collection opened by this curation.');
    if(base&&object(base).id&&intent.supersedes===undefined){const original=await libraryRecord(this.ctx,this.actor,String(object(base).id));if(object(action.input.base).revision&&object(original.record.payload).kind!=='record-revision'&&original.revision!==object(action.input.base).revision)throw new AgentRuntimeError('The source collection changed. Reopen its current version.');intent.supersedes=base;}
    const searchRefs=action.workingValues.searches as Array<{id:string}>??[];
    if(intent.searchRefs===undefined&&searchRefs.length){intent.searchRefs=searchRefs;intent.searchDecisions=fields.searchDecisions??{};}
    if((intent.searchRefs as Array<{id:string}>??[]).some(ref=>!searchRefs.some(saved=>saved.id===ref.id)))throw new AgentRuntimeError('Use searches retained by this curation.');
    // Defense in depth: every retained search named by this save must have been
    // scoped to this curation's exact target-set revision.
    const targetPin=object(object(action.input).targetSet);
    if(typeof targetPin.id==='string')for(const ref of intent.searchRefs as Array<{id:string}>??[]){
     const snapshot=(await conservationSnapshot(this.reader(),this.ctx,ref.id)).payload;
     if(contentHash(snapshot.targetSetRef??null)!==contentHash(object(targetPin).revisionRef))throw new AgentRuntimeError('Use searches retained against this curation\u2019s target-set revision.',422);
    }
   }
   if(intent.operation==='finish-sequence-library'&&contentHash(intent.collectionRef)!==contentHash(object(action.workingValues.collection).revisionRef))throw new AgentRuntimeError('Finish with this curation’s accepted collection revision.');
   const compiled=await new FormDraftService(this.ctx,this.actor).compile({adapter:'sequence-library',intent,taskOwner:{conversationId:id,taskId:task.taskId},...(prior?{draftId:action.review!.draftId,revision:action.review!.revision}:{})},id+':'+action.actionId+':'+state.revision+':'+contentHash(intent));
   const projected=intent.operation==='save_collection'?{...fields,label:intent.label,selection:(intent.members as Array<{id:string}>).map(ref=>ref.id)}:fields;
   const next=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,fields:projected,reviewBaseline:action.workingValues.reviewBaseline??{fields},nativeReview:tuple(compiled)},review:tuple(compiled)});
   return {view:projectAgentTask(this.ctx,next),compiled};
  });
 }
 async review(id:string){const state=await this.runtime.get(id),{task,action}=this.current(state);const native=await this.native(id,task,action);return native?{...object(native.compiled),draftId:native.id,revision:native.revision}:null}
 async reject(id:string,raw:unknown){
  const input=this.validate<Scope>(raw,BASE+'workflow/agent-task-runtime.schema.yaml#/$defs/materialUpdate');
  return this.locked(id,async()=>{const state=await this.runtime.get(id),{task,action}=this.current(state,input),native=await this.native(id,task,action);if(state.revision!==input.expectedRevision||action.status!=='pending'||native&&native.status!=='review')throw new AgentRuntimeError('The library review changed or save is incomplete.');if(action.review)await new FormDraftService(this.ctx,this.actor).reject(action.review);return projectAgentTask(this.ctx,await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,...object(action.workingValues.reviewBaseline),fields:{...object(object(action.workingValues.reviewBaseline).fields),...(object(action.workingValues.fields).inspectedRef?{inspectedRef:object(action.workingValues.fields).inspectedRef}:{})},nativeReview:null,reviewBaseline:null}}));});
 }
 async save(id:string,raw:unknown){
  const input=this.validate<Scope&{review:ReviewReference}>(raw,BASE+'workflow/agent-task-runtime.schema.yaml#/$defs/materialSave');
  return this.locked(id,async()=>{let state=await this.runtime.get(id);const previousTask=state.tasks.find(t=>t.taskId===input.taskId),previousAction=previousTask?.actions.find(a=>a.actionId===input.actionId);
   if(previousAction?.adapterId==='sequence-library'&&(previousAction.workingValues.receipts as Array<{review:ReviewReference}>??[]).some(r=>contentHash(r.review)===contentHash(input.review))){if(previousAction.boundResult)await verifyInteractionReferences(this.ctx,this.actor,previousAction.boundResult);return projectAgentTask(this.ctx,state)}
   const {task,action}=this.current(state,input);
   if((action.workingValues.receipts as Array<{review:ReviewReference}>??[]).some(r=>contentHash(r.review)===contentHash(input.review)))return projectAgentTask(this.ctx,state);
   if(contentHash(action.review)!==contentHash(input.review)||state.revision!==input.expectedRevision&&action.status!=='saving')throw new AgentRuntimeError('The native library save changed.');
   await this.native(id,task,action);if(action.status==='pending')state=await this.command(id,{type:'begin-save',taskId:task.taskId,actionId:action.actionId});
   return this.advanceLocked(id,true);
  });
 }
 async advance(id:string,raw:unknown){const input=this.validate<{taskId:string}>(raw,BASE+'workflow/agent-task-runtime.schema.yaml#/$defs/materialAdvance');return this.locked(id,async()=>{const state=await this.runtime.get(id);if(state.activeTaskId&&state.activeTaskId!==input.taskId)throw new AgentRuntimeError('The original library task changed.');return this.advanceLocked(id,true)})}
 private async advanceLocked(id:string,accept:boolean){
  let state=await this.runtime.get(id);if(!state.activeTaskId)return projectAgentTask(this.ctx,state);
  let {task,action}=this.current(state),native=await this.native(id,task,action);
  if(native&&action.status==='saving'&&accept&&native.status!=='accepted'){await new FormDraftService(this.ctx,this.actor).accept(action.review!);native=await this.native(id,task,action);}
  if(native?.status==='accepted'){
   if(action.status==='pending'){state=await this.command(id,{type:'begin-save',taskId:task.taskId,actionId:action.actionId});({task,action}=this.current(state));}
   const result=object(object(native.compiled).result),operation=object(object(native.input).intent).operation,fields=object(action.workingValues.fields);
   const additions=operation==='import_sequences'?{fields:{...fields,selection:[...new Set([...(fields.selection as string[]??[]),...(result.sequences as Array<{recordId:string}>).map(row=>row.recordId)])],importText:'',importOmissions:[]},fetched:[]}:
    operation==='save_collection'?{collection:{recordId:result.recordId,revisionRef:result.revisionRef},fields:{...fields,label:object(object(native.input).intent).label,selection:object(object(native.input).intent).members instanceof Array?(object(object(native.input).intent).members as Array<{id:string}>).map(r=>r.id):fields.selection}}:{};
   state=await this.command(id,{type:'continue-review',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,...additions,lastAccepted:{result,operation,review:action.review},receipts:[...(action.workingValues.receipts as unknown[]??[]),{result,operation,review:action.review}],nativeReview:null,reviewBaseline:null}});
   if(operation==='finish-sequence-library'){
    const record=await this.reader().read(String(object(result.revisionRef).id));
    state=await this.command(id,{type:'record-result',taskId:task.taskId,actionId:action.actionId,result:{kind:'selection',records:[{recordId:record.recordId,revision:token(record)!}]}});
    const finished=this.current(state);await verifyInteractionReferences(this.ctx,this.actor,finished.action.boundResult!);
    await this.runtime.recordContinuation(id,task.taskId,action.actionId,{deliveryId:'library-result-'+action.actionId,prompt:task.prompt,result:{success:true,notes:['Saved the reviewed sequence collection. Alignment remains a separate action.']},nativeSelection:{collectionRevisionId:record.recordId,url:'/sequences/library?'+new URLSearchParams({collection:record.recordId,...(sequenceProjectIds(action.input)[0]?{project:sequenceProjectIds(action.input)[0]!}:{})})}});
    state=await this.runtime.finishNativeTask(id,task.taskId,action.actionId,'Saved the reviewed sequence collection.');
   }
  }
  return projectAgentTask(this.ctx,state);
 }
 async restoreRead(id:string){return this.locked(id,async()=>{let state=await this.runtime.get(id);if(!state.activeTaskId)return projectAgentTask(this.ctx,state);state=await this.searches().recoverSearch(id,state);const {task,action}=this.current(state),native=await this.native(id,task,action);if(native?.status==='accepted')return this.advanceLocked(id,false);return projectAgentTask(this.ctx,state);})}
 async fetch(id:string,raw:unknown,registry:ToolRegistry){
  const input=object(raw);if(typeof input.accession!=='string'||!input.accession.trim()||input.accession.length>100)throw new AgentRuntimeError('Supply a GenBank accession.',400);
  return this.locked(id,async()=>{const state=await this.runtime.get(id),{task,action}=this.current(state,input as unknown as Scope);if(state.revision!==input.expectedRevision||action.status!=='pending'||action.review)throw new AgentRuntimeError('Finish the current review before retrieving another source.');
   const result=await fetchSequenceSource(registry,'ncbi',String(input.accession),'nucleotide');
   if(Buffer.byteLength(JSON.stringify(result))>libraryPolicy().maxSourceBytes)throw new AgentRuntimeError('Retrieved source exceeds the declared library limit.');
   const rows=result.sequences??[];
   if(Buffer.byteLength(JSON.stringify([...(action.workingValues.fetched as unknown[]??[]),...rows]))>libraryPolicy().maxSourceBytes)throw new AgentRuntimeError('The retained retrieval batch exceeds the declared library limit.');
   for(const row of rows){const actual=String(row.label).match(/(?:^|\|)([A-Za-z_]+\d+\.\d+)(?:\||\s|$)/)?.[1];if(!actual)throw new AgentRuntimeError('The source did not identify an accession version. Retrieve a versioned accession explicitly.',502);if(/\.\d+$/.test(String(input.accession))&&actual.toUpperCase()!==String(input.accession).toUpperCase())throw new AgentRuntimeError('The provider returned a different accession version.',502);row.source.accession=actual;}
   return projectAgentTask(this.ctx,await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,fetched:[...(action.workingValues.fetched as unknown[]??[]),...rows]}}));
  });
 }
 async chatContext(id:string){
  const state=await this.runtime.get(id),{action}=this.current(state),fields=object(action.workingValues.fields),refs=new Set<string>([...(fields.selection as string[]??[]),...((action.workingValues.searches as Array<{id:string}>??[]).map(ref=>ref.id))]);
  for(const ref of [fields.inspectedRef,object(object(action.input.base).ref).id,object(object(action.workingValues.collection).revisionRef).id])if(typeof ref==='string'&&ref)refs.add(ref);
  const displayedSources=[],records=[];
  for(const id of refs){const row=await libraryRecord(this.ctx,this.actor,id);displayedSources.push({role:String(row.payload.kind),recordId:id,revision:row.revision,artifacts:[]});records.push({recordId:id,label:row.payload.label??row.payload.query,kind:row.payload.kind,alphabet:row.payload.alphabet,length:typeof row.payload.residues==='string'?row.payload.residues.length:undefined,members:row.payload.members,source:row.payload.source});}
  const proposalBasis=contentHash({fields,review:action.review??null,fetched:action.workingValues.fetched??[],searches:action.workingValues.searches??[]});
  const evidenceLimits=[...libraryPolicy().evidenceLimits,'Full supplied input and retrieved bases are available with inspect_sequence_library section working; full selected records and retained searches are available through the same tool.'];
  const semanticFields={...fields};delete semanticFields.importText;
  const sourceSummary=(value:unknown)=>typeof value==='string'?value:Object.fromEntries(Object.entries(object(value)).filter(([key])=>key!=='text'));
  const snapshot={contextVersion:1,fields,displayedSources,evidenceLimits,proposalBasis,projectIds:sequenceProjectIds(action.input),collection:action.workingValues.collection??null,records,review:action.review??null};
  return {...snapshot,modelContext:{...snapshot,fields:semanticFields,records:records.map(row=>({...row,source:sourceSummary(row.source)})),suppliedInput:{characters:String(fields.importText??'').length,readTool:libraryPolicy().readTool},retrieved:(action.workingValues.fetched as Array<Record<string,unknown>>??[]).map(row=>({label:row.label,alphabet:row.alphabet,length:String(row.residues).length,source:sourceSummary(row.source)})),omissions:['fields.importText','retrieved.residues','source.text']}};
 }
 async chatReadTools(id:string,snapshot?:Record<string,unknown>):Promise<NativeReadTools>{
  const selected=snapshot??await this.chatContext(id),pins=selected.displayedSources as Array<{recordId:string;revision:string}>,basis=selected.proposalBasis,name=libraryPolicy().readTool;
  const verifyCurrent=async()=>{const now=await this.chatContext(id);if(now.proposalBasis!==basis||contentHash(now.displayedSources)!==contentHash(pins))throw new AgentRuntimeError('The library evidence changed. Review its current sources.');};
  return {definitions:[{type:'function',function:{name,description:'Read full current library working input or selected source evidence without saving or retrieving new data.',parameters:{type:'object',additionalProperties:false,required:['section'],properties:{section:{type:'string',enum:['working','record','searches']},recordId:{type:'string'}}}}}],verifyCurrent,execute:async(tool,args)=>{
   if(tool!==name)throw new AgentRuntimeError('Undeclared library inspection tool.',400);await verifyCurrent();
   if(args.section==='record'){if(typeof args.recordId!=='string'||!pins.some(p=>p.recordId===args.recordId))throw new AgentRuntimeError('Inspect only the current selected sources.',403);return libraryRecord(this.ctx,this.actor,args.recordId);}
   if(args.section==='searches')return this.searches().searchEvidence(id);
   if(args.section==='working'){const state=await this.runtime.get(id),{action}=this.current(state);return {fields:action.workingValues.fields,fetched:action.workingValues.fetched??[]};}
   throw new AgentRuntimeError('Choose a declared inspection section.',400);
  }};
 }
 async select(id:string,raw:unknown){const input=object(raw);return this.update(id,{...input,workingValues:{fields:{inspectedRef:input.recordId}}})}
 async dependency(){throw new AgentRuntimeError('Select authorized sequences from the library catalogue.',422)}
}
