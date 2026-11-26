import {sequenceProjectIds} from '../sequences/SequenceProjectScope.js';
import {RetainedSequenceSearch} from './RetainedSequenceSearch.js';
import {randomUUID,createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {parse} from 'yaml';
import type {AppContext} from '../server.js';
import {object,contentHash,token,RecordRevisionService} from '../revisions/RecordRevisionService.js';
import {withFileLock} from '../repo/withFileLock.js';
import {FormDraftService,type CompiledDraft} from '../drafts/FormDraftService.js';
import {SequenceService} from '../sequences/SequenceService.js';
import {reopenAlignment} from '../sequences/AlignmentWorkspace.js';
import {ArtifactBlobStore} from '../ingestion/ArtifactBlobStore.js';
import {AgentTaskRuntime,AgentRuntimeError} from './AgentTaskRuntime.js';
import {interactionAdapter,verifyInteractionReferences} from './InteractionAdapters.js';
import {acceptedActiveTab} from './WorkspaceTaskEntry.js';
import {projectAgentTask} from './TaskProjection.js';
import {AiThreadStore} from '../ai-threads/AiThreadStore.js';
import type {AgentTaskState,RuntimeTask,RuntimeAction,RuntimeCommand,ReviewReference} from './types.js';

const BASE='https://computable-lab.com/schema/computable-lab/workflow/';
export const dnaTaskPolicy=()=>parse(readFileSync(new URL('../../../config/sequence-analysis/alignment-task.yaml',import.meta.url),'utf8')) as {
  adapter:string;schema:string;sourcePrefix:string;editableFields:string[];nativeAdapters:Record<string,string>;completion:{artifact:string;resultType:string};
};
type Scope={taskId:string;actionId:string;expectedRevision:number};
const reviewRef=(compiled:CompiledDraft):ReviewReference=>({draftId:compiled.draftId,revision:compiled.revision,reviewHash:compiled.reviewHash});

/** Controller metadata surrounds the existing two native reviews and sequence
 * executor. No loading, polling or restoration can accept a draft or run MAFFT. */
export class DnaAlignmentTaskService {
  static readonly compositionInputSchema=BASE+'dna-alignment-task.schema.yaml';
  readonly runtime:AgentTaskRuntime;
  constructor(private readonly ctx:AppContext,private readonly root:string,private readonly actor:string){this.runtime=new AgentTaskRuntime(ctx,root,actor)}
  private validate<T>(value:unknown,schema:string):T{
    const checked=this.ctx.validator.validate(value,schema);
    if(!checked.valid)throw new AgentRuntimeError('Invalid DNA interaction request: '+checked.errors.map(e=>e.path+' '+e.message).join('; '),400);
    return value as T;
  }
  private async locked<T>(id:string,work:()=>Promise<T>){await this.runtime.get(id);return withFileLock(join(this.root,'_tasks',this.actor,id+'.flow.lock'),work)}
  private async command(id:string,command:RuntimeCommand){const state=await this.runtime.get(id);return(await this.runtime.command(id,{commandId:randomUUID(),expectedRevision:state.revision,command})).state}
  private task(state:AgentTaskState,id=state.activeTaskId){const task=state.tasks.find(t=>t.taskId===id);if(!task||state.activeTaskId!==id)throw new AgentRuntimeError('The original DNA task changed.');return task}
  private action(task:RuntimeTask,id=task.currentActionId){const action=task.actions.find(a=>a.actionId===id);if(!action||task.currentActionId!==id||action.adapterId!==dnaTaskPolicy().adapter)throw new AgentRuntimeError('The DNA interaction changed.');return action}
  private sequences(){return new SequenceService(this.ctx,this.actor)}
  private async native(action:RuntimeAction,id:string,taskId:string){
    if(!action.review)return null;
    const record=await this.sequences().read(action.review.draftId),draft=object(record.payload),input=object(draft.input),compiled=object(draft.compiled);
    if(draft.actor!==this.actor||draft.revision!==action.review.revision||compiled.reviewHash!==action.review.reviewHash||contentHash(input.taskOwner)!==contentHash({conversationId:id,taskId})||dnaTaskPolicy().nativeAdapters[String(object(input.intent).operation)]!==input.adapter)throw new AgentRuntimeError('The native DNA review changed.');
    return draft;
  }
  async start(raw:unknown){
    const input=this.validate<{taskOwner:{conversationId:string;taskId:string};review:ReviewReference}>(raw,DnaAlignmentTaskService.compositionInputSchema),id=input.taskOwner.conversationId;
    return this.locked(id,async()=>{
      let state=await this.runtime.get(id);const task=this.task(state,input.taskOwner.taskId),draft=object((await this.sequences().read(input.review.draftId)).payload),compiled=object(draft.compiled),origin=object(draft.input),spec=await interactionAdapter(this.ctx,dnaTaskPolicy().adapter),entry=spec.discovery!.workspaceEntry!,tab=acceptedActiveTab(object(compiled.result),entry,spec.surface),studyId=tab?.[entry.scopeField];
      if(draft.actor!==this.actor||draft.status!=='accepted'||draft.revision!==input.review.revision||compiled.reviewHash!==input.review.reviewHash||origin.adapter!==entry.reviewAdapter||contentHash(origin.taskOwner)!==contentHash(input.taskOwner)||typeof studyId!=='string')throw new AgentRuntimeError('Accept the original workspace review before opening DNA ingestion.');
      const original=object(task.context.editorContext).studyId;
      if(original&&original!==studyId)throw new AgentRuntimeError('The DNA review belongs to another project.');
      const project=await this.sequences().read(studyId);
      if(object(project.payload).kind!=='study')throw new AgentRuntimeError('Choose a saved project for DNA ingestion.');
      const pins=(task.turns?.at(-1)??task.chatTurn)?.sources??[];
      if(pins.some(pin=>pin.recordId===studyId&&pin.revision!==token(project)))throw new AgentRuntimeError('The original project changed. Review the workspace request again.');
      const actionId='dna-'+contentHash([task.taskId,input.review]).slice(0,32),previous=task.actions.find(a=>a.actionId===actionId);
      if(previous){if(task.currentActionId!==actionId)throw new AgentRuntimeError('This DNA interaction already finished.');return projectAgentTask(this.ctx,state)}
      if(task.currentActionId)throw new AgentRuntimeError('Finish the current interaction before opening DNA ingestion.');
      state=await this.command(id,{type:'request-action',taskId:task.taskId,actionId,capabilityId:spec.capability,surfaceId:spec.surface,input:{studyId,projectRevision:token(project),entryReview:input.review}});
      return projectAgentTask(this.ctx,state);
    });
  }
  searches(){return new RetainedSequenceSearch(this.ctx,this.root,this.actor,dnaTaskPolicy().adapter)}
  get(id:string){return this.restoreRead(id)}
  async source(id:string){
    const state=await this.runtime.get(id),action=this.action(this.task(state)),ref=object(action.workingValues.sourceRef);
    if(!ref.recordId)return {fasta:'',sourceRows:[]};
    const record=await this.sequences().read(String(ref.recordId)),p=object(record.payload);
    if(p.kind!=='data-reference'||token(record)!==ref.revision||p.contentHash!==ref.sha256)throw new AgentRuntimeError('The saved DNA input changed.');
    const stream=await this.ctx.storageService.getProvider(String(p.storageDeviceId)).read(String(p.path)),chunks:Buffer[]=[];
    for await(const chunk of stream as AsyncIterable<Buffer>)chunks.push(Buffer.from(chunk));
    const bytes=Buffer.concat(chunks);
    if(bytes.length!==p.sizeBytes||createHash('sha256').update(bytes).digest('hex')!==ref.sha256)throw new AgentRuntimeError('The saved DNA input checksum changed.');
    return JSON.parse(bytes.toString('utf8')) as {fasta:string;sourceRows:unknown[]};
  }
  private async storeSource(action:RuntimeAction,source:unknown){
    const data=object(source);
    if(typeof data.fasta!=='string'||!Array.isArray(data.sourceRows))throw new AgentRuntimeError('Invalid DNA source fields.',400);
    const bytes=Buffer.from(JSON.stringify({fasta:data.fasta,sourceRows:data.sourceRows})),sha256=createHash('sha256').update(bytes).digest('hex');
    if(object(action.workingValues.sourceRef).sha256===sha256)return action.workingValues.sourceRef;
    const artifactId='DNA-'+contentHash([this.actor,action.actionId,sha256]).slice(0,32);
    const blobs=new ArtifactBlobStore(this.ctx.storageService,dnaTaskPolicy().sourcePrefix,async input=>{
      const record=await this.sequences().save({kind:'data-reference',id:'DREF-'+artifactId,title:'Working DNA source',storageDeviceId:input.deviceId,path:input.path,contentHash:input.contentHash,sizeBytes:input.sizeBytes,dataKind:'binary',format:'json'},'https://computable-lab.com/schema/computable-lab/data-reference.schema.yaml');
      return {drefId:record.recordId};
    });
    const stored=await blobs.save({artifactId,fileName:'source.json',contentBase64:bytes.toString('base64')}),record=await this.sequences().read(stored.drefId);
    return {recordId:record.recordId,revision:token(record),sha256};
  }
  async update(id:string,raw:unknown){
    const input=this.validate<Scope&{expectedActionRevision?:number;workingValues:Record<string,unknown>}>(raw,BASE+'agent-task-runtime.schema.yaml#/$defs/materialUpdate');
    return this.locked(id,async()=>{
      const state=await this.runtime.get(id),task=this.task(state,input.taskId),action=this.action(task,input.actionId);
      if(action.status!=='pending'||(input.expectedActionRevision!==undefined?input.expectedActionRevision!==(action.revision??0):input.expectedRevision!==state.revision))throw new AgentRuntimeError('Another device changed this DNA review. Reload before editing.');
      const draft=await this.native(action,id,task.taskId);
      if(draft&&draft.status!=='review'||['running','queued','not-started','uncertain'].includes(String(object(action.workingValues.execution).phase)))throw new AgentRuntimeError('Inspect the pending native save or MAFFT attempt before editing.');
      const values=input.workingValues,fields=object(values.fields);
      for(const key of Object.keys(fields))if(!dnaTaskPolicy().editableFields.includes(key))throw new AgentRuntimeError('This DNA field is not editable: '+key,400);
      const sourceRef=values.source?await this.storeSource(action,values.source):action.workingValues.sourceRef;
      return projectAgentTask(this.ctx,await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,fields,...(sourceRef?{sourceRef}:{}),nativeReview:null,saveError:null}}));
    });
  }
  async review(id:string){const state=await this.runtime.get(id);if(!state.activeTaskId)return null;const task=this.task(state),draft=await this.native(this.action(task),id,task.taskId);return draft&&['review','incomplete'].includes(String(draft.status))?draft.compiled:null}
  async compileReview(id:string,raw:unknown){
    const input=this.validate<Scope&{intent:Record<string,unknown>}>(raw,BASE+'native-creation-task.schema.yaml');
    return this.locked(id,async()=>{
      let state=await this.runtime.get(id);const task=this.task(state,input.taskId),action=this.action(task,input.actionId),intent={...input.intent};
      const adapter=dnaTaskPolicy().nativeAdapters[String(intent.operation)];
      if(!adapter)throw new AgentRuntimeError('Review a DNA import or collection here. MAFFT requires its explicit Run action.',422);
      if(intent.operation==='import_sequences'&&intent.studyId===undefined)intent.studyId=action.input.studyId;
      if(intent.operation==='save_collection'){intent.searchRefs=action.workingValues.searches??[];intent.searchDecisions=object(action.workingValues.fields).searchDecisions??{};}
      if(intent.operation==='save_collection'&&object(intent.links).studyId===undefined)intent.links={...object(intent.links),studyId:action.input.studyId};
      if(contentHash(sequenceProjectIds(intent))!==contentHash(sequenceProjectIds(action.input)))throw new AgentRuntimeError('This review cannot change its destination to another project. Select source revisions independently.');
      const prior=await this.native(action,id,task.taskId),fingerprint=contentHash(intent),pending=object(action.workingValues.pendingCompile);
      if(state.revision!==input.expectedRevision){if(prior?.status==='review'&&pending.fingerprint===fingerprint)return {view:projectAgentTask(this.ctx,state),compiled:prior.compiled};throw new AgentRuntimeError('Another device changed this DNA review. Reload before reviewing.');}
      if(action.status!=='pending'||prior&&prior.status!=='review'||['running','queued','not-started','uncertain'].includes(String(object(action.workingValues.execution).phase)))throw new AgentRuntimeError('Finish the native save or MAFFT attempt before reviewing another proposal.');
      const sameAdapter=prior&&object(prior.input).adapter===adapter;
      const compiled=await new FormDraftService(this.ctx,this.actor).compile({adapter,intent,taskOwner:{conversationId:id,taskId:task.taskId},...(sameAdapter?{draftId:action.review!.draftId,revision:action.review!.revision}:{})},id+':'+action.actionId+':'+state.revision+':'+fingerprint);
      const fields=object(action.workingValues.fields),projection=intent.operation==='save_collection'?{stage:'review',selection:(intent.members as Array<{id:string}>).map(r=>r.id),label:intent.label}:{stage:'ingestion'};
      state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,fields:{...fields,...projection},reviewBaseline:action.workingValues.reviewBaseline??{fields,sourceRef:action.workingValues.sourceRef??null},pendingCompile:{fingerprint},nativeReview:reviewRef(compiled)},review:reviewRef(compiled)});
      return {view:projectAgentTask(this.ctx,state),compiled};
    });
  }
  async reject(id:string,raw:unknown){
    const input=this.validate<Scope>(raw,BASE+'agent-task-runtime.schema.yaml#/$defs/materialUpdate');
    return this.locked(id,async()=>{const state=await this.runtime.get(id),task=this.task(state,input.taskId),action=this.action(task,input.actionId),draft=await this.native(action,id,task.taskId);
      if(state.revision!==input.expectedRevision||action.status!=='pending'||draft&&draft.status!=='review')throw new AgentRuntimeError('This DNA review changed or its save is incomplete.');
      if(action.review)await new FormDraftService(this.ctx,this.actor).reject(action.review);
      return projectAgentTask(this.ctx,await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,...object(action.workingValues.reviewBaseline),nativeReview:null,reviewBaseline:null,pendingCompile:null}}));
    });
  }
  async save(id:string,raw:unknown){
    const input=this.validate<Scope&{review?:ReviewReference;input?:Record<string,unknown>}>(raw,dnaTaskPolicy().schema+'#/$defs/save');
    if(input.input){this.validate(input.input,dnaTaskPolicy().schema+'#/$defs/execution');return this.execute(id,input as Scope&{input:{newAttempt?:boolean}})}
    return this.locked(id,async()=>{let state=await this.runtime.get(id);const task=this.task(state,input.taskId),action=this.action(task,input.actionId);
      const receipt=(action.workingValues.receipts as Array<{review:ReviewReference}>|undefined)?.find(receipt=>contentHash(receipt.review)===contentHash(input.review));
      if(receipt)return projectAgentTask(this.ctx,state);
      if(contentHash(input.review)!==contentHash(action.review))throw new AgentRuntimeError('The DNA native review changed.');
      if(state.revision!==input.expectedRevision&&action.status!=='saving')throw new AgentRuntimeError('Another device changed the DNA review.');
      await this.native(action,id,task.taskId);
      if(action.status==='pending')state=await this.command(id,{type:'begin-save',taskId:task.taskId,actionId:action.actionId});
      return this.advanceLocked(id,true);
    });
  }
  async advance(id:string,raw:unknown){this.validate(raw,BASE+'agent-task-runtime.schema.yaml#/$defs/materialAdvance');return this.locked(id,()=>this.advanceLocked(id,true))}
  private async advanceLocked(id:string,accept:boolean){
    let state=await this.runtime.get(id);if(!state.activeTaskId)return projectAgentTask(this.ctx,state);
    let task=this.task(state),action=this.action(task),draft=await this.native(action,id,task.taskId);
    if(draft&&action.status==='saving'&&accept&&draft.status!=='accepted'){await new FormDraftService(this.ctx,this.actor).accept(action.review!);draft=await this.native(action,id,task.taskId)}
    if(draft?.status==='accepted'){
      if(action.status==='pending'){state=await this.command(id,{type:'begin-save',taskId:task.taskId,actionId:action.actionId});task=this.task(state);action=this.action(task)}
      const result=object(object(draft.compiled).result),intent=object(object(draft.input).intent),fields=object(action.workingValues.fields);
      const imported=intent.operation==='import_sequences',projection=imported?{stage:'review',selection:(result.sequences as Array<{recordId:string}>).map(row=>row.recordId)}:{stage:'result'};
      state=await this.command(id,{type:'continue-review',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,fields:{...fields,...projection},...(imported?{sourceRef:null}:{collection:{recordId:result.recordId,revisionRef:result.revisionRef},execution:null}),receipts:[...(action.workingValues.receipts as unknown[]??[]),{review:action.review,result,operation:intent.operation}],nativeReview:null,reviewBaseline:null,pendingCompile:null}});
    }
    return projectAgentTask(this.ctx,state);
  }
  async chatContext(id:string){const state=await this.runtime.get(id),task=this.task(state),action=this.action(task);return {studyId:action.input.studyId,fields:action.workingValues.fields??{},collection:action.workingValues.collection??null,review:action.review??null,execution:action.workingValues.execution??null}}
  async restoreRead(id:string){return this.locked(id,async()=>{
    let state=await this.runtime.get(id);if(state.activeTaskId)state=await this.searches().recoverSearch(id,state);if(!state.activeTaskId)return projectAgentTask(this.ctx,state);
    const task=this.task(state),action=this.action(task),draft=await this.native(action,id,task.taskId);
    if(draft?.status==='accepted')return this.advanceLocked(id,false);
    const execution=object(action.workingValues.execution);
    if(execution.runId){const run=await this.ctx.store.get(String(execution.runId));
      if(run){await this.sequences().read(run.recordId);const status=object(run.payload).status;
        if(status==='succeeded')return this.completeLocked(id,run.recordId);
        const phase=status==='failed'?'failed':status==='queued'?'queued':'uncertain';
        if(execution.phase!==phase||execution.runExists!==true)state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,execution:{...execution,phase,runExists:true}}});
      }else if(!['failed','not-started'].includes(String(execution.phase)))state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,execution:{...execution,phase:'not-started',runExists:false}}});
    }
    return projectAgentTask(this.ctx,state);
  })}
  private async execute(id:string,input:Scope&{input:{newAttempt?:boolean}}){
    await this.runtime.get(id);
    return withFileLock(join(this.root,'_tasks',this.actor,id+'.dna-execution.lock'),async()=>{
      let request:Record<string,unknown>={};
      await this.locked(id,async()=>{
        const state=await this.runtime.get(id),task=this.task(state,input.taskId),action=this.action(task,input.actionId),prior=object(action.workingValues.execution),collection=object(action.workingValues.collection),fields=object(action.workingValues.fields);
        if(action.status!=='pending'||action.review)throw new AgentRuntimeError('Finish the current native DNA review before running MAFFT.');
        if(state.revision!==input.expectedRevision&&(!prior.request||input.input.newAttempt))throw new AgentRuntimeError('Another device changed this DNA review.');
        if(!collection.revisionRef)throw new AgentRuntimeError('Accept the immutable collection before running MAFFT.');
        if(prior.request&&!input.input.newAttempt)request=object(prior.request);
        else{
          if(prior.runId){const saved=await this.ctx.store.get(String(prior.runId));if(saved){await this.sequences().read(saved.recordId);if(object(saved.payload).status!=='failed')throw new AgentRuntimeError('Inspect the existing MAFFT attempt before starting another.');}else if(prior.phase!=='failed')throw new AgentRuntimeError('Retry the original MAFFT request before starting another.');}
          if(typeof fields.endpoint!=='string'||!fields.endpoint)throw new AgentRuntimeError('Choose a configured MAFFT endpoint.');
          const reopened=await reopenAlignment(this.ctx,this.actor,String(object(collection.revisionRef).id));
          if(reopened.studyId!==action.input.studyId)throw new AgentRuntimeError('The saved collection belongs to another project.');
          const endpointRef=await this.sequences().pin({id:fields.endpoint},['sequence-endpoint']);
          const {sequenceConfig}=await import('../sequences/sequenceRuntime.js'),config=await sequenceConfig('alignment');
          request={operation:'run_mafft',requestId:randomUUID(),label:reopened.collection.label+' alignment',endpointRef,inputs:{queries:collection.revisionRef},parameters:fields.parameters??config.parameters};
          this.sequences().validate(request);
        }
        const runId=this.sequences().executionId(request);
        const existing=await this.ctx.store.get(runId);
        if(existing&&!['queued','succeeded'].includes(String(object(existing.payload).status)))throw new AgentRuntimeError('This MAFFT attempt is '+object(existing.payload).status+'. Inspect it; a confirmed failure requires an explicit new attempt.');
        await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,execution:{request,runId,phase:'running',runExists:Boolean(existing)},...(input.input.newAttempt?{attemptHistory:[...(action.workingValues.attemptHistory as unknown[]??[]),prior]}:{})}});
      });
      try{await this.sequences().apply(request)}catch(error){
        await this.locked(id,async()=>{const state=await this.runtime.get(id);if(!state.activeTaskId)return;const task=this.task(state),action=this.action(task),execution=object(action.workingValues.execution),run=await this.ctx.store.get(String(execution.runId));
          if(object(run?.payload).status==='succeeded'){await this.completeLocked(id,String(execution.runId));return}
          await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,execution:{...execution,phase:!run||object(run.payload).status==='failed'?'failed':'uncertain',runExists:Boolean(run),error:(error as Error).message}}});
        });throw error;
      }
      return this.locked(id,()=>this.completeLocked(id,this.sequences().executionId(request)));
    });
  }
  private async completeLocked(id:string,runId:string){
    let state=await this.runtime.get(id);if(!state.activeTaskId)return projectAgentTask(this.ctx,state);
    let task=this.task(state),action=this.action(task);const execution=object(action.workingValues.execution),collection=object(action.workingValues.collection);
    if(execution.runId!==runId||this.sequences().executionId(object(execution.request))!==runId)throw new AgentRuntimeError('This alignment is not the saved execution request.');
    const run=await this.sequences().read(runId),payload=object(run.payload);
    if(payload.status!=='succeeded'||object(object(payload.inputs).queries).id!==object(collection.revisionRef).id)throw new AgentRuntimeError('MAFFT has not completed against this saved collection.');
    const reopened=await reopenAlignment(this.ctx,this.actor,runId),artifactName=dnaTaskPolicy().completion.artifact;
    if(reopened.studyId!==action.input.studyId)throw new AgentRuntimeError('The alignment belongs to another project.');
    const artifactRef=object(object(object(payload.outputManifest).artifactRefs)[artifactName]),artifact=await this.sequences().read(String(artifactRef.artifactRecordId));
    if(object(object(artifact.payload).runRef).id!==runId)throw new AgentRuntimeError('The alignment artifact belongs to another run.');
    const rows=reopened.manifest?.artifacts?.find((entry:Record<string,unknown>)=>entry.name===artifactName)?.value;
    if(!Array.isArray(rows)||rows.length!==reopened.members.length||new Set(rows.map(row=>row.revisionId)).size!==rows.length)throw new AgentRuntimeError('The saved alignment does not contain the exact pinned members.');
    const revisions=new RecordRevisionService(this.ctx.store),width=String(rows[0]?.aligned??'').length;
    for(const member of reopened.members){
      const row=rows.find(row=>row.revisionId===member.revisionId),source=object((await revisions.read({id:member.revisionId})).payload.snapshot),aligned=String(row?.aligned??'');
      if(!row||row.sequenceId!==member.recordId||!width||aligned.length!==width||aligned.replace(/-/g,'').toUpperCase()!==String(source.residues).toUpperCase()||!Array.isArray(row.coordinateMap)||row.coordinateMap.length!==width)throw new AgentRuntimeError('Alignment residues or coordinate maps disagree with the pinned source.');
      let coordinate=0;for(let i=0;i<width;i++){const expected=aligned[i]==='-'?null:++coordinate;if(row.coordinateMap[i]!==expected)throw new AgentRuntimeError('Alignment coordinate map disagrees with the pinned source.');}
    }
    const method=object((await revisions.read(object(payload.frozenRevisionRef) as {id:string})).payload.snapshot),sequenceMethod=object(method.sequenceMethod),endpointRef=object(sequenceMethod.endpointRevisionRef),request=object(execution.request);
    const endpoint=object((await revisions.read(endpointRef as {id:string})).payload.snapshot);
    if(sequenceMethod.operation!=='mafft'||endpoint.engine!=='mafft'||endpointRef.id!==object(request.endpointRef).id||contentHash(payload.parameters)!==contentHash(request.parameters)||!endpoint.version||!endpoint.executableSha256)throw new AgentRuntimeError('The saved alignment engine or parameters disagree with the pinned execution.');
    if(action.status==='pending'&&execution.phase!=='succeeded')state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,...(action.review?{review:action.review}:{}),workingValues:{...action.workingValues,execution:{...execution,phase:'succeeded',runExists:true}}});
    if(action.status!=='result-ready')state=await this.command(id,{type:'record-result',taskId:task.taskId,actionId:action.actionId,result:{kind:'selection',records:[{recordId:runId,revision:token(run)!}]}});
    task=this.task(state);action=this.action(task);if(!action.boundResult)throw new AgentRuntimeError('The alignment has no verified typed result.');
    await verifyInteractionReferences(this.ctx,this.actor,action.boundResult);
    const url=`/ingestion/dna/${encodeURIComponent(String(action.input.studyId))}?${new URLSearchParams({alignment:runId,agentConversation:id,agentTask:task.taskId,agentInspect:action.actionId})}`;
    const summary=`Aligned ${reopened.members.length} pinned sequences with MAFFT. [Open the saved alignment](${url}).`;
    const delivery=action.continuation??{deliveryId:'dna-result-'+action.actionId,prompt:task.prompt,result:{success:true,notes:[summary]},nativeSelection:{studyId:action.input.studyId,alignmentRunId:runId,collection:reopened.collection,alignmentArtifactId:artifact.recordId,url}};
    if(!action.continuation)await this.runtime.recordContinuation(id,task.taskId,action.actionId,delivery);
    await new AiThreadStore({rootDir:this.root}).append(this.actor,state.binding.endpoint,{idempotencyKey:String(delivery.deliveryId),message:{role:'assistant',content:summary,metadata:{agentTaskDelivery:delivery.deliveryId,nativeSelection:delivery.nativeSelection}}},state.binding.scope,state.binding.threadId);
    return projectAgentTask(this.ctx,await this.runtime.finishNativeTask(id,task.taskId,action.actionId,summary));
  }
  async select(){throw new AgentRuntimeError('Use the reviewed project collection and explicit MAFFT action.',422)}
  async dependency(){throw new AgentRuntimeError('Import missing DNA on this surface before reviewing the collection.',422)}
}
