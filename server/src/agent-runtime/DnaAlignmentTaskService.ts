import {resolveWorkflow} from './WorkflowAdmission.js';
import {dnaOperationConsent} from "./DnaOperationConsent.js";
import {GENOMICS_HANDOFF_SCHEMA,inspectGenomicsHandoff} from '../sequences/GenomicsHandoff.js';
import {affectedDependencies} from '../sequences/ConservationWorkspace.js';
import {sequenceProjectIds} from '../sequences/SequenceProjectScope.js';
import {resolveSequenceProjects} from '../sequences/SequenceProjectScope.js';
import {alignmentEvidence,analysisLimits,analysisReadTools,inspectAlignmentWindow,mafftSemantics,validateAlignmentSelection} from '../sequences/SequenceAnalysisInspection.js';
import type {NativeReadTools} from '../ai/NativeReadTools.js';
import {RetainedSequenceSearch} from './RetainedSequenceSearch.js';
import {randomUUID,createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {parse} from 'yaml';
import type {AppContext} from '../server.js';
import {object,contentHash,token,RecordRevisionService} from '../revisions/RecordRevisionService.js';
import {withFileLock} from '../repo/withFileLock.js';
import {FormDraftService,DraftError,type CompiledDraft} from '../drafts/FormDraftService.js';
import {SequenceService} from '../sequences/SequenceService.js';
import {reopenAlignment} from '../sequences/AlignmentWorkspace.js';
import {ArtifactBlobStore} from '../ingestion/ArtifactBlobStore.js';
import {AgentTaskRuntime,AgentRuntimeError} from './AgentTaskRuntime.js';
import {interactionAdapter,verifyInteractionReferences} from './InteractionAdapters.js';
import {acceptedActiveTab} from './WorkspaceTaskEntry.js';
import {projectAgentTask} from './TaskProjection.js';
import {AiThreadStore} from '../ai-threads/AiThreadStore.js';
import type {AgentTaskState,RuntimeTask,RuntimeAction,RuntimeCommand,ReviewReference,ConversationBinding} from './types.js';
import {readContinuationSource,ComponentReadinessError} from './ComponentContinuation.js';
import type {AclSnapshot} from '../security/AuthorizationService.js';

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
  private consent(action:RuntimeAction,operation:string){return dnaOperationConsent(this.ctx,this.actor,action,operation)}
  private sequences(){return new SequenceService(this.ctx,this.actor)}
  private async native(action:RuntimeAction,id:string,taskId:string){
    if(!action.review)return null;
    const record=await this.sequences().read(action.review.draftId),draft=object(record.payload),input=object(draft.input),compiled=object(draft.compiled);
    if(draft.actor!==this.actor||draft.revision!==action.review.revision||compiled.reviewHash!==action.review.reviewHash||contentHash(input.taskOwner)!==contentHash({conversationId:id,taskId})||dnaTaskPolicy().nativeAdapters[String(object(input.intent).operation)]!==input.adapter)throw new AgentRuntimeError('The native DNA review changed.');
    return draft;
  }
  async start(raw:unknown){
    if(typeof object(raw).studyId==='string'){
      const input=this.validate<{taskOwner:{conversationId:string;taskId:string};studyId:string}>(raw,DnaAlignmentTaskService.compositionInputSchema),id=input.taskOwner.conversationId;
      return this.locked(id,async()=>{
        const state=await this.runtime.get(id),task=this.task(state,input.taskOwner.taskId),project=await this.sequences().read(input.studyId),spec=await interactionAdapter(this.ctx,dnaTaskPolicy().adapter);
        if(object(project.payload).kind!=='study')throw new AgentRuntimeError('Choose an authorized project.',403);
        if(object(task.context.editorContext).studyId&&object(task.context.editorContext).studyId!==input.studyId)throw new AgentRuntimeError('The DNA workspace belongs to another project.',403);
        const current=task.actions.find(a=>a.actionId===task.currentActionId);
        if(current?.adapterId===dnaTaskPolicy().adapter&&current.input.studyId===input.studyId)return projectAgentTask(this.ctx,state);
        return projectAgentTask(this.ctx,await this.runtime.openWorkspace(id,{taskId:task.taskId,expectedRevision:state.revision,actionId:'dna-workspace-'+contentHash([task.taskId,input.studyId]).slice(0,32),capabilityId:spec.capability,surfaceId:spec.surface,input:{studyId:input.studyId,projectRevision:token(project)}}));
      });
    }

    if(object(raw).binding)return this.startCollection(this.validate<Record<string,any>>(raw,DnaAlignmentTaskService.compositionInputSchema));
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
      state=await this.runtime.openWorkspace(id,{taskId:task.taskId,expectedRevision:state.revision,actionId,capabilityId:spec.capability,surfaceId:spec.surface,input:{studyId,projectRevision:token(project),entryReview:input.review},retainedWorkflow:resolveWorkflow(this.ctx,dnaTaskPolicy().adapter,{workingValues:{}})});
      return projectAgentTask(this.ctx,state);
    });
  }
  async inspectEntry(inputs:Record<string,unknown>,inspection?:{acl:AclSnapshot}){
    if(!this.ctx.validator.validate(inputs.collectionRef,'https://computable-lab.com/schema/computable-lab/datatypes/revision-ref.schema.yaml').valid)throw new ComponentReadinessError('incompatible','Choose an immutable sequence collection revision.','Select a reviewed collection.');
    const verified=await inspectGenomicsHandoff(this.ctx,this.actor,{handoffType:'library',collectionRef:inputs.collectionRef}),sources=[];
    for(const source of verified.sources){const record=await readContinuationSource(this.ctx,this.actor,source.ref.id,undefined,inspection?.acl);sources.push({recordId:record.recordId,revision:token(record)!})}
    return {sources};
  }
  async prepareTransitionEntry({inputs,source}:{inputs:Record<string,unknown>;source:RuntimeAction;task:RuntimeTask;conversationId:string}){
    await this.inspectEntry(inputs);
    const evidence=await alignmentEvidence(this.ctx,this.actor,{collectionRef:String(object(inputs.collectionRef).id)}),reader=this.sequences().forReading(),filing=await resolveSequenceProjects(reader,source.input,evidence.collection),record=await reader.read(evidence.collectionId),config=await import('../sequences/sequenceRuntime.js').then(m=>m.sequenceConfig('alignment'));
    return {input:{...filing,studyId:filing.studyId??'',collectionRef:inputs.collectionRef,componentEntry:true},workingValues:{collection:{recordId:object(record.payload).sourceRecordId,revisionRef:inputs.collectionRef},fields:{stage:'result',selection:evidence.members.map(m=>m.revisionId),label:evidence.collection.label,parameters:config.parameters,alignmentSelection:{}}}};
  }
  /** A saved selection binds three native references. Check their recorded
   * revisions and lineage without creating new revision records on a read. */
  static async verifySavedOutput(ctx:AppContext,actor:string,action:RuntimeAction,output:string,schema:string){
    if(output!=='alignmentHandoff'||schema!==GENOMICS_HANDOFF_SCHEMA+'#/$defs/alignment'||!action.boundResult)return;
    const {alignmentRun,alignmentArtifact,collectionRevision}=action.boundResult.references;
    if(!alignmentRun||!alignmentArtifact||!collectionRevision)return;
    await verifyInteractionReferences(ctx,actor,action.boundResult);
    const evidence=await alignmentEvidence(ctx,actor,{runId:alignmentRun.recordId});
    if(evidence.producing.artifactId!==alignmentArtifact.recordId||evidence.collectionId!==collectionRevision.recordId)return;
    return {recordId:alignmentRun.recordId,revision:alignmentRun.revision,recordKind:'analysis-run'};
  }
  /** Reuse authority for the declared alignmentHandoff output. The generic
   * handoff is verified natively (producing run, artifact and collection
   * revisions); a queued or failed engine run never satisfies a dependency
   * that needs a successful result. */
  async verifyReusableOutput(port:string,value:unknown,_receipt:ReviewReference,inspection?:{acl?:AclSnapshot}){
    if(port!=='alignmentHandoff')throw new ComponentReadinessError('incompatible','This output is not owned by Multiple Sequence Alignment.','Choose a declared saved output.');
    if(!this.ctx.validator.validate(value,'https://computable-lab.com/schema/computable-lab/sequence-analysis/genomics-handoff.schema.yaml#/$defs/alignment').valid)throw new ComponentReadinessError('incompatible','The alignment handoff does not satisfy its declared port.','Select the reviewed alignment handoff.');
    const handoff=object(value),run=await readContinuationSource(this.ctx,this.actor,String(object(handoff.runRef).id),undefined,inspection?.acl);
    // A runRef may pin the record-revision envelope; the lifecycle status lives
    // in the frozen snapshot for revision pins and in the payload otherwise.
    const envelope=object(run.payload),body=envelope.kind==='record-revision'?object(envelope.snapshot):envelope;
    if(body.status!=='succeeded')throw new ComponentReadinessError('incompatible','A queued or failed alignment run does not establish a successful result.','Run the alignment to a successful saved result before continuing.');
    const verified=await inspectGenomicsHandoff(this.ctx,this.actor,value),sources=[];
    for(const source of verified.sources){const record=await readContinuationSource(this.ctx,this.actor,source.ref.id,undefined,inspection?.acl);sources.push({recordId:record.recordId,revision:token(record)!})}
    return {sources};
  }
  private async startCollection(input:Record<string,any>){
    if(input.library){await inspectGenomicsHandoff(this.ctx,this.actor,input.library);if(input.collectionRef&&input.collectionRef.id!==input.library.collectionRef.id)throw new AgentRuntimeError('The Library port names a different collection.');input={...input,collectionRef:input.library.collectionRef};}
    const evidence=await alignmentEvidence(this.ctx,this.actor,{collectionRef:input.collectionRef.id,...(input.alignmentRef?{runId:input.alignmentRef.id}:{})});
    if(evidence.collectionId!==input.collectionRef.id)throw new AgentRuntimeError('The displayed alignment uses a different collection revision.');
    const filing=await resolveSequenceProjects(this.sequences().forReading(),input,evidence.collection),entry=await this.runtime.attach({binding:input.binding as ConversationBinding});
    return this.locked(entry.conversationId,async()=>{
      let state=await this.runtime.get(entry.conversationId);const prior=state.tasks.find(t=>t.requestId===input.requestId);
      if(prior){if(prior.taskId!==state.activeTaskId||contentHash(prior.context.entry)!==contentHash(input))throw new AgentRuntimeError('Reopen the original alignment review.');return projectAgentTask(this.ctx,state)}
      if(state.activeTaskId)throw new AgentRuntimeError('Finish the existing task before starting another alignment review.');
      state=await this.command(state.conversationId,{type:'start-task',requestId:input.requestId,prompt:'Review the pinned sequence collection and alignment',context:{originRoute:'/ingestion/dna'+(filing.studyId?'/'+filing.studyId:''),surface:'sequences',editorContext:{studyId:filing.studyId??'',labwares:[],availableVerbs:[],eventSummary:'Pinned alignment component'},entry:input}});
      const task=this.task(state),spec=await interactionAdapter(this.ctx,dnaTaskPolicy().adapter),config=await import('../sequences/sequenceRuntime.js').then(m=>m.sequenceConfig('alignment'));
      const source=await this.sequences().forReading().read(evidence.collectionId),endpoint=evidence.producing?await this.sequences().forReading().read(evidence.producing.endpointRevisionId):null;
      state=await this.command(state.conversationId,{type:'request-action',taskId:task.taskId,actionId:'alignment-'+contentHash([task.taskId,input]).slice(0,32),capabilityId:spec.capability,surfaceId:spec.surface,input:{...filing,studyId:filing.studyId??'',collectionRef:input.collectionRef,...(input.alignmentRef?{displayedAlignmentId:input.alignmentRef.id,displayedAlignmentRevision:evidence.displayedSources[0].revision}:{}),componentEntry:true}});
      const action=this.action(this.task(state));
      return projectAgentTask(this.ctx,await this.command(state.conversationId,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{collection:{recordId:object(source.payload).sourceRecordId,revisionRef:input.collectionRef},fields:{stage:'result',selection:evidence.members.map(m=>m.revisionId),label:evidence.collection.label,parameters:evidence.producing?.parameters??config.parameters,...(endpoint?{endpoint:object(endpoint.payload).sourceRecordId}:{}),alignmentSelection:{}}}}));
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
      if(fields.alignmentSelection&&Object.keys(object(fields.alignmentSelection)).length){const runId=String(action.input.displayedAlignmentId??'');if(!runId)throw new AgentRuntimeError('Select rows and columns from a displayed saved alignment.');validateAlignmentSelection((await alignmentEvidence(this.ctx,this.actor,{runId})).rows,fields.alignmentSelection);}
      const before=object(action.workingValues.fields),science=(f:Record<string,unknown>)=>Object.fromEntries(Object.entries(f).filter(([key])=>key!=='alignmentSelection')),presentationOnly=contentHash(science(before))===contentHash(science(fields))&&!values.source;
      if(action.review&&!presentationOnly)await new FormDraftService(this.ctx,this.actor).reject(action.review);
      const sourceRef=values.source?await this.storeSource(action,values.source):action.workingValues.sourceRef;
      return projectAgentTask(this.ctx,await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,...(presentationOnly&&action.review?{review:action.review}:{}),workingValues:{...action.workingValues,fields,...(sourceRef?{sourceRef}:{}),...(presentationOnly?{}:{nativeReview:null,reviewBaseline:null,pendingCompile:null}),saveError:null}}));
    });
  }
  async review(id:string){const state=await this.runtime.get(id);if(!state.activeTaskId)return null;const task=this.task(state),draft=await this.native(this.action(task),id,task.taskId);return draft&&['review','incomplete'].includes(String(draft.status))?draft.compiled:null}
  async compileReview(id:string,raw:unknown){
    const input=this.validate<Scope&{intent:Record<string,unknown>}>(raw,BASE+'native-creation-task.schema.yaml');
    return this.locked(id,async()=>{
      let state=await this.runtime.get(id);const task=this.task(state,input.taskId),action=this.action(task,input.actionId),intent={...input.intent};
      const adapter=dnaTaskPolicy().nativeAdapters[String(intent.operation)];
      if(!adapter)throw new AgentRuntimeError('Review a DNA import or collection here. MAFFT requires its explicit Run action.',422);
      if(intent.operation==='review_alignment_settings'&&object(intent.collectionRef).id!==object(object(action.workingValues.collection).revisionRef).id)throw new AgentRuntimeError('Keep this review’s pinned collection.');
      if(intent.operation==='use_saved_alignment'&&object(intent.alignmentRef).id!==action.input.displayedAlignmentId)throw new AgentRuntimeError('Use the alignment displayed in this review.');
      if(intent.operation==='import_sequences'&&intent.studyId===undefined)intent.studyId=action.input.studyId;
      if(intent.operation==='save_collection'){intent.searchRefs=action.workingValues.searches??[];intent.searchDecisions=object(action.workingValues.fields).searchDecisions??{};}
      if(intent.operation==='save_collection'&&object(intent.links).studyId===undefined)intent.links={...object(intent.links),studyId:action.input.studyId};
      if(['import_sequences','save_collection'].includes(String(intent.operation))&&contentHash(sequenceProjectIds(intent))!==contentHash(sequenceProjectIds(action.input)))throw new AgentRuntimeError('This review cannot change its destination to another project. Select source revisions independently.');
      const prior=await this.native(action,id,task.taskId),fingerprint=contentHash(intent),pending=object(action.workingValues.pendingCompile);
      if(state.revision!==input.expectedRevision){if(prior?.status==='review'&&pending.fingerprint===fingerprint)return {view:projectAgentTask(this.ctx,state),compiled:prior.compiled};throw new AgentRuntimeError('Another device changed this DNA review. Reload before reviewing.');}
      if(action.status!=='pending'||prior&&prior.status!=='review'||['running','queued','not-started','uncertain'].includes(String(object(action.workingValues.execution).phase)))throw new AgentRuntimeError('Finish the native save or MAFFT attempt before reviewing another proposal.');
      const sameAdapter=prior&&object(prior.input).adapter===adapter;
      const compiled=await new FormDraftService(this.ctx,this.actor).compile({adapter,intent,taskOwner:{conversationId:id,taskId:task.taskId},...(sameAdapter?{draftId:action.review!.draftId,revision:action.review!.revision}:{})},id+':'+action.actionId+':'+state.revision+':'+fingerprint);
      const fields=object(action.workingValues.fields),result=object(compiled.result),projection=intent.operation==='save_collection'?{stage:'review',selection:(intent.members as Array<{id:string}>).map(r=>r.id),label:intent.label}:intent.operation==='import_sequences'?{stage:'ingestion'}:intent.operation==='review_alignment_settings'&&compiled.canAccept?{parameters:intent.parameters,endpoint:result.endpointId}:{};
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
    const state=await this.runtime.get(id),completed=state.tasks.find(t=>t.taskId===input.taskId)?.actions.find(a=>a.actionId===input.actionId&&a.adapterId===dnaTaskPolicy().adapter&&a.status==='consumed');
    if(completed&&(input.review&&contentHash(input.review)===contentHash(completed.review)||input.input&&!input.input.newAttempt)){await verifyInteractionReferences(this.ctx,this.actor,completed.boundResult!);return projectAgentTask(this.ctx,state)}
    if(input.input){this.validate(input.input,dnaTaskPolicy().schema+'#/$defs/execution');return this.execute(id,input as Scope&{input:{newAttempt?:boolean}})}
    return this.locked(id,async()=>{let state=await this.runtime.get(id);const task=this.task(state,input.taskId),action=this.action(task,input.actionId);
      const receipt=(action.workingValues.receipts as Array<{review:ReviewReference}>|undefined)?.find(receipt=>contentHash(receipt.review)===contentHash(input.review));
      if(receipt)return projectAgentTask(this.ctx,state);
      if(contentHash(input.review)!==contentHash(action.review))throw new AgentRuntimeError('The DNA native review changed.');
      if(state.revision!==input.expectedRevision&&action.status!=='saving')throw new AgentRuntimeError('Another device changed the DNA review.');
      const native=await this.native(action,id,task.taskId);
      if(action.status==='pending'&&native)await this.consent(action,String(object(object(native.input).intent).operation));
      if(action.status==='pending')state=await this.command(id,{type:'begin-save',taskId:task.taskId,actionId:action.actionId});
      return this.advanceLocked(id,true);
    });
  }
  async advance(id:string,raw:unknown){this.validate(raw,BASE+'agent-task-runtime.schema.yaml#/$defs/materialAdvance');return this.locked(id,()=>this.advanceLocked(id,true))}
  private async advanceLocked(id:string,accept:boolean){
    let state=await this.runtime.get(id);if(!state.activeTaskId)return projectAgentTask(this.ctx,state);
    let task=this.task(state),action=this.action(task),draft=await this.native(action,id,task.taskId);
    if(draft&&action.status==='saving'&&accept&&draft.status!=='accepted'){
      try{await new FormDraftService(this.ctx,this.actor).accept(action.review!)}catch(error){if(error instanceof DraftError&&error.transaction?.status==='not-committed')await this.runtime.restoreUncommittedReview(id,task.taskId,action.actionId,action.review!,error.transaction,error.message);throw error}
      draft=await this.native(action,id,task.taskId);
    }
    if(draft?.status==='accepted'){
      if(action.status==='pending'){state=await this.command(id,{type:'begin-save',taskId:task.taskId,actionId:action.actionId});task=this.task(state);action=this.action(task)}
      const result=object(object(draft.compiled).result),intent=object(object(draft.input).intent),fields=object(action.workingValues.fields);
      if(intent.operation==='use_saved_alignment'){
        const evidence=await alignmentEvidence(this.ctx,this.actor,{runId:String(result.analysisRunId)});
        if(evidence.displayedSources[0].revision!==action.input.displayedAlignmentRevision)throw new AgentRuntimeError('The displayed alignment changed. Reopen its saved evidence.');
        return this.publishAlignment(id,String(result.analysisRunId),await reopenAlignment(this.ctx,this.actor,String(result.analysisRunId)),evidence.producing.artifactId);
      }
      if(intent.operation==='review_alignment_settings')return projectAgentTask(this.ctx,await this.command(id,{type:'continue-review',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,reviewedSettings:result,fields:{...fields,parameters:result.parameters,endpoint:result.endpointId},receipts:[...(action.workingValues.receipts as unknown[]??[]),{review:action.review,result,operation:intent.operation}],nativeReview:null,reviewBaseline:null,pendingCompile:null}}));
      const imported=intent.operation==='import_sequences',projection=imported?{stage:'review',selection:(result.sequences as Array<{recordId:string}>).map(row=>row.recordId)}:{stage:'result'};
      state=await this.command(id,{type:'continue-review',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,fields:{...fields,...projection},...(imported?{sourceRef:null}:{collection:{recordId:result.recordId,revisionRef:result.revisionRef},execution:null}),receipts:[...(action.workingValues.receipts as unknown[]??[]),{review:action.review,result,operation:intent.operation}],nativeReview:null,reviewBaseline:null,pendingCompile:null}});
    }
    return projectAgentTask(this.ctx,state);
  }
  async chatContext(id:string){
    const state=await this.runtime.get(id),task=this.task(state),action=this.action(task),fields=object(action.workingValues.fields),collection=object(action.workingValues.collection),collectionId=object(collection.revisionRef).id,displayed=action.input.displayedAlignmentId;
    const currentCollection=collectionId?await alignmentEvidence(this.ctx,this.actor,{collectionRef:String(collectionId)}):null,evidence=displayed?await alignmentEvidence(this.ctx,this.actor,{runId:String(displayed)}):currentCollection;
    if(displayed&&evidence?.displayedSources[0].revision!==action.input.displayedAlignmentRevision)throw new AgentRuntimeError('The displayed alignment changed. Reopen it before discussing its evidence.');
    const displayedSources=[...(evidence?.displayedSources??[])];for(const source of currentCollection?.displayedSources??[])if(!displayedSources.some(row=>row.recordId===source.recordId))displayedSources.push({...source,role:'working-'+source.role});const reader=this.sequences().forReading();
    const extra=new Set<string>([...(fields.selection as string[]??[]),...((action.workingValues.searches as Array<{id:string}>??[]).map(ref=>ref.id))]);
    for(const value of [fields.endpoint,object(action.workingValues.sourceRef).recordId,object(action.workingValues.execution).runId])if(typeof value==='string'&&value)extra.add(value);
    for(const ref of extra)if(!displayedSources.some(s=>s.recordId===ref)){const record=await reader.read(ref);displayedSources.push({role:'working-source',recordId:ref,revision:token(record)??contentHash(record.payload),artifacts:[]});}
    const snapshot={contextVersion:1,fields,displayedSources,evidenceLimits:[...analysisLimits,'Detailed alignment inspection is limited to 50,000 cells per call; request an explicit row/column range for larger alignments.'],proposalBasis:contentHash({task:task.taskId,action:action.actionId,fields,sourceRef:action.workingValues.sourceRef,review:action.review,execution:action.workingValues.execution}),studyId:action.input.studyId,projectIds:sequenceProjectIds(action.input),collection:collectionId?{...collection,members:currentCollection!.members}:null,review:action.review??null,execution:action.workingValues.execution??null,producing:evidence?.producing??null,engineContract:mafftSemantics,alignment:displayed?{recordId:displayed,rows:evidence!.rows.length,columns:String(evidence!.rows[0]?.aligned??'').length,selection:fields.alignmentSelection??{},readTool:'inspect_sequence_alignment'}:null};
    return {...snapshot,modelContext:{...snapshot,omissions:['alignment residues and coordinate maps','working source FASTA and retrieval responses'],detailRead:'inspect_sequence_alignment'}};
  }
  async chatReadTools(id:string,snapshot?:Record<string,any>):Promise<NativeReadTools>{
    return analysisReadTools('inspect_sequence_alignment',snapshot??await this.chatContext(id),()=>this.chatContext(id),async args=>{
      const state=await this.runtime.get(id),action=this.action(this.task(state)),fields=object(action.workingValues.fields),displayed=String(action.input.displayedAlignmentId??'');
      if(args.section==='working')return {fields,source:await this.source(id)};
      if(args.section==='searches')return this.searches().searchEvidence(id);
      if(args.section==='settings'){const current=await this.chatContext(id);return {working:fields,producing:current.producing,engineContract:mafftSemantics};}
      if(args.section==='sources')return (await this.chatContext(id)).displayedSources;
      if(args.section==='alignment'){if(!displayed)throw new AgentRuntimeError('No successful alignment is currently displayed. The selected collection has not been aligned in this review.');return inspectAlignmentWindow((await alignmentEvidence(this.ctx,this.actor,{runId:displayed})).rows,args,fields.alignmentSelection);}
      throw new AgentRuntimeError('Choose an alignment inspection section.',400);
    },['alignment','sources','settings','working','searches']);
  }
  async restoreRead(id:string){return this.locked(id,async()=>{
    let state=await this.runtime.get(id);if(state.activeTaskId)state=await this.searches().recoverSearch(id,state);if(!state.activeTaskId)return projectAgentTask(this.ctx,state);
    const task=this.task(state),action=this.action(task),draft=await this.native(action,id,task.taskId);
    if(draft?.status==='accepted')return this.advanceLocked(id,false);
    const execution=object(action.workingValues.execution);
    if(execution.runId){const run=await this.ctx.store.get(String(execution.runId));
      if(run){await this.sequences().read(run.recordId);const status=object(run.payload).status;
        if(status==='succeeded')return execution.needsDependencyReview?projectAgentTask(this.ctx,state):this.completeLocked(id,run.recordId);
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
        await this.consent(action,'execute-mafft');
        if(action.status!=='pending'||action.review)throw new AgentRuntimeError('Finish the current native DNA review before running MAFFT.');
        if(state.revision!==input.expectedRevision&&(!prior.request||input.input.newAttempt))throw new AgentRuntimeError('Another device changed this DNA review.');
        if(!collection.revisionRef)throw new AgentRuntimeError('Accept the immutable collection before running MAFFT.');
        if(prior.request&&!input.input.newAttempt)request=object(prior.request);
        else{
          if(prior.runId){const saved=await this.ctx.store.get(String(prior.runId));if(saved){await this.sequences().read(saved.recordId);if(object(saved.payload).status!=='failed')throw new AgentRuntimeError('Inspect the existing MAFFT attempt before starting another.');}else if(prior.phase!=='failed')throw new AgentRuntimeError('Retry the original MAFFT request before starting another.');}
          if(typeof fields.endpoint!=='string'||!fields.endpoint)throw new AgentRuntimeError('Choose a configured MAFFT endpoint.');
          const reopened=await reopenAlignment(this.ctx,this.actor,String(object(collection.revisionRef).id));
          const reviewed=object(action.workingValues.reviewedSettings),endpointRef=reviewed.endpointId===fields.endpoint&&contentHash(reviewed.parameters)===contentHash(fields.parameters)?object(reviewed.endpointRef):await this.sequences().pin({id:fields.endpoint},['sequence-endpoint']);
          const {sequenceConfig}=await import('../sequences/sequenceRuntime.js'),config=await sequenceConfig('alignment');
          request={operation:'run_mafft',requestId:randomUUID(),label:reopened.collection.label+' alignment',projectIds:sequenceProjectIds(action.input),endpointRef,inputs:{queries:collection.revisionRef},parameters:fields.parameters??config.parameters};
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
      return this.locked(id,()=>this.completeLocked(id,this.sequences().executionId(request),true));
    });
  }
  private async completeLocked(id:string,runId:string,writeDependencies=false){
    let state=await this.runtime.get(id);if(!state.activeTaskId)return projectAgentTask(this.ctx,state);
    let task=this.task(state),action=this.action(task);const execution=object(action.workingValues.execution),collection=object(action.workingValues.collection);
    if(execution.runId!==runId||this.sequences().executionId(object(execution.request))!==runId)throw new AgentRuntimeError('This alignment is not the saved execution request.');
    const run=await this.sequences().read(runId),payload=object(run.payload);
    if(payload.status!=='succeeded'||object(object(payload.inputs).queries).id!==object(collection.revisionRef).id)throw new AgentRuntimeError('MAFFT has not completed against this saved collection.');
    const reopened=await reopenAlignment(this.ctx,this.actor,runId),artifactName=dnaTaskPolicy().completion.artifact;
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
    if(action.input.supersedesAlignmentRef){
      const previous=object(action.input.supersedesAlignmentRef),reviewId='SREV-'+contentHash([previous,runId]).slice(0,24);let review=await this.ctx.store.get(reviewId);
      if(!review&&!writeDependencies){state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,execution:{...execution,phase:'succeeded',runExists:true,needsDependencyReview:true}}});return projectAgentTask(this.ctx,state)}
      if(!review){const old=await alignmentEvidence(this.ctx,this.actor,{runId:String(previous.id)}),oldRun=await this.sequences().forReading().read(String(previous.id)),roots=new Set<string>([String(previous.id),String(object(oldRun.payload).sourceRecordId),String(old.producing.artifactId)]),affected=await affectedDependencies(this.sequences(),this.ctx,roots);review=await this.sequences().save({kind:'scientific-dependency-review',id:reviewId,upstreamFrom:previous,upstreamToId:runId,status:'needs-review',affected},'https://computable-lab.com/schema/computable-lab/sequence-analysis/scientific-dependency-review.schema.yaml');}
      await this.sequences().forReading().read(review.recordId);
      if(contentHash(object(review.payload).upstreamFrom)!==contentHash(previous)||object(review.payload).upstreamToId!==runId)throw new AgentRuntimeError('The alignment dependency receipt disagrees with this revision.');
      state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,dependencyReview:{recordId:review.recordId,revision:token(review)},execution:{...execution,phase:'succeeded',runExists:true,needsDependencyReview:false}}});
    }
    return this.publishAlignment(id,runId,reopened,artifact.recordId,true);
  }
  private async publishAlignment(id:string,runId:string,reopened:Awaited<ReturnType<typeof reopenAlignment>>,artifactId:string,executed=false){
    let state=await this.runtime.get(id),task=this.task(state),action=this.action(task);const execution=object(action.workingValues.execution);
    const run=await this.sequences().forReading().read(runId);
    if(executed&&action.status==='pending'&&execution.phase!=='succeeded')state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,...(action.review?{review:action.review}:{}),workingValues:{...action.workingValues,execution:{...execution,phase:'succeeded',runExists:true}}});
    if(action.status!=='result-ready')state=await this.command(id,{type:'record-result',taskId:task.taskId,actionId:action.actionId,result:{kind:'selection',records:[{recordId:runId,revision:token(run)!}]}});
    task=this.task(state);action=this.action(task);if(!action.boundResult)throw new AgentRuntimeError('The alignment has no verified typed result.');
    await verifyInteractionReferences(this.ctx,this.actor,action.boundResult);
    const url=`/ingestion/dna${action.input.studyId?'/'+encodeURIComponent(String(action.input.studyId)):''}?${new URLSearchParams({alignment:runId,agentConversation:id,agentTask:task.taskId,agentInspect:action.actionId,...(object(action.workingValues.dependencyReview).recordId?{dependencyReview:String(object(action.workingValues.dependencyReview).recordId)}:{})})}`;
    const summary=`Aligned ${reopened.members.length} pinned sequences with MAFFT. [Open the saved alignment](${url}).`;
    const delivery=action.continuation??{deliveryId:'dna-result-'+action.actionId,prompt:task.prompt,result:{success:true,notes:[summary]},nativeSelection:{studyId:action.input.studyId,alignmentRunId:runId,collection:reopened.collection,alignmentArtifactId:artifactId,url}};
    if(!action.continuation)await this.runtime.recordContinuation(id,task.taskId,action.actionId,delivery);
    await new AiThreadStore({rootDir:this.root}).append(this.actor,state.binding.endpoint,{idempotencyKey:String(delivery.deliveryId),message:{role:'assistant',content:summary,metadata:{agentTaskDelivery:delivery.deliveryId,nativeSelection:delivery.nativeSelection}}},state.binding.scope,state.binding.threadId);
    return projectAgentTask(this.ctx,await this.runtime.finishNativeTask(id,task.taskId,action.actionId,summary));
  }
  async revise(id:string,raw:unknown){
    const input=this.validate<Scope&{collectionRef?:{id:string}}>(raw,dnaTaskPolicy().schema+'#/$defs/revise');
    return this.locked(id,async()=>{
      const state=await this.runtime.get(id),task=state.tasks.find(t=>t.taskId===input.taskId),action=task?.actions.find(a=>a.actionId===input.actionId&&a.adapterId===dnaTaskPolicy().adapter&&a.status==='consumed');
      if(state.revision!==input.expectedRevision)throw new AgentRuntimeError('The alignment task changed before revision. Reload its current state.');
      if(!task||!action?.boundResult)throw new AgentRuntimeError('Choose the completed native alignment to revise.');await verifyInteractionReferences(this.ctx,this.actor,action.boundResult);
      const runId=String(object(action.continuation?.nativeSelection).alignmentRunId),prior=await alignmentEvidence(this.ctx,this.actor,{runId}),collectionRef=input.collectionRef??{kind:'record',type:'record-revision',id:prior.collectionId};await alignmentEvidence(this.ctx,this.actor,{collectionRef:collectionRef.id});
      const collection=await this.sequences().forReading().read(collectionRef.id),supersedesAlignmentRef=await this.sequences().pin({id:runId},['analysis-run']),spec=await interactionAdapter(this.ctx,dnaTaskPolicy().adapter);
      return projectAgentTask(this.ctx,await this.runtime.reviseNativeTask(id,task.taskId,action.actionId,input.expectedRevision,{type:'request-action',taskId:task.taskId,actionId:'alignment-revision-'+contentHash(input).slice(0,32),capabilityId:spec.capability,surfaceId:spec.surface,input:{...action.input,collectionRef,displayedAlignmentId:runId,displayedAlignmentRevision:prior.displayedSources[0].revision,supersedesAlignmentRef,revisesActionId:action.actionId}},{fields:{...object(action.workingValues.fields),alignmentSelection:{}},collection:{recordId:object(collection.payload).sourceRecordId,revisionRef:collectionRef},execution:null,attemptHistory:[...(action.workingValues.attemptHistory as unknown[]??[]),action.workingValues.execution]}));
    });
  }
  async select(){throw new AgentRuntimeError('Use the reviewed project collection and explicit MAFFT action.',422)}
  async dependency(){throw new AgentRuntimeError('Import missing DNA on this surface before reviewing the collection.',422)}
}
