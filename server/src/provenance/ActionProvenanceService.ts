import type {Origin,CapturedRequest} from './types.js';
export type {CapturedRequest} from './types.js';
import type {Citation,ResolvedCitationReference} from '../retrieval/types.js';
import type {ComposableGraphResult,ComposableQueryError,QueryCapture,ComposableGraphQuery,BindingProof} from '../graph-query/composableTypes.js';
import {explainQuery} from '../graph-query/QueryExplanation.js';
import type {QuestionCapture} from '../graph-query/questionTypes.js';
import {workingHistory,type WorkingHistoryRequest} from './WorkingHistory.js';
import {sourceToolPolicy} from '../retrieval/SourceTools.js';
import {textHash} from '../retrieval/PassageAdapters.js';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import type {AppContext} from '../server.js';
import type {RecordEnvelope} from '../store/types.js';
import type {TransactionRequest,TransactionResult} from '../transactions/contract.js';
import {durabilitySatisfied,transactionId} from '../transactions/contract.js';
import {recordDecision} from '../transactions/recordOperation.js';
import {contentHash,object,RecordRevisionService} from '../revisions/RecordRevisionService.js';
import {DurableActionJournal} from './DurableActionJournal.js';
import {currentAction,currentUserDecision,nativeActionLinkage,actionOutcomeUnknown,withAction,withoutAction,type ActionContext,type SourcePin} from './ActionContext.js';

const BASE='https://computable-lab.com/schema/computable-lab/';
type Ctx=Pick<AppContext,'store'|'validator'|'authorizationService'>&Partial<Pick<AppContext,'sourceReads'|'sourceRetrieval'>>;
export interface CaptureInput {key:string;origin:Origin;text?:string;intent?:{operation:string;values:Record<string,unknown>};binding?:string;relation?:'supersedes'|'clarifies'|'continues'}
type Audit={kind:'audit-event';recordId:string;actor:string;action:string;subjectType:'action';subjectId:string;occurredAt:string;data:Record<string,unknown>};
interface ActionState {plans?:QuestionCapture[];queries?:QueryCapture[];retrievals?:ResolvedCitationReference[];actor:string;id:string;requestIds:string[];operation:{component:string;id:string};parentActionId?:string;events:Audit[];deferred:Record<string,Audit[]>;published:string[];transactions:Record<string,{request:TransactionRequest;events:Audit[];included:Array<{actionId:string;eventIds:string[]}>;state:'prepared'|'committed'|'not-committed'|'outcome-unknown';commit?:string}>}
interface Binding {actor:string;requestIds:string[];actionIds?:string[]}
interface Policy {
  version:1;journal:{enabled:boolean;entryPoints:string[];interactionOperations:string[];maxCaptureBytes:number;structuredValues?:{maxInlineBytes:number;overflow:"sha256-of-redacted-values"};maxEventsPerAction:number;recoveryIntervalMs:number;maxRecoveryActors:number;nativeLinkageSchemas:string[];scientificOperations:Record<string,string[]>;privateOperations?:Record<string,string[]>;nativeResultBindings:Array<{path:string;namespace:string}>;nativeInputBindings:Array<{adapter:string;field:string;kind:string}>};
  admission:{captureEnabled:boolean;mode:string};budgets:{maxJournalBatchEntries:number};
  redaction:{pathCase:'sensitive'|'insensitive';rules:Array<{id:string;paths?:string[];pattern?:string;flags?:string;sensitiveCaptureGroup?:number;replacement:string;reason:string}>};
}
export interface NativeOperation {component:string;operation:string;key:string;values:Record<string,unknown>;binding?:string;sourceBinding?:string;origin?:'direct-ui'|'api'|'import'|'background'}

/** Required, actor-private capture; canonical writes only under qualified admission.
 * All file and publication errors propagate. No promotion, UI or model call lives here. */
export class ActionProvenanceService {
  readonly journal:DurableActionJournal;
  readonly policy:Policy;
  constructor(readonly ctx:Ctx,root:string,raw:unknown=parse(readFileSync(new URL('../../../config/agent/provenance-retrieval.yaml',import.meta.url),'utf8'))) {
    if(!ctx.validator.validate(raw,BASE+'workflow/provenance-retrieval-policy.schema.yaml').valid)throw new Error('The provenance policy is invalid.');
    this.policy=raw as Policy;this.journal=new DurableActionJournal(root,ctx.validator);
  }
  private privateOperation(operation:{component:string;id:string}){return this.policy.journal.privateOperations?.[operation.component]?.includes(operation.id)===true;}
  admits(entry:string) {return this.policy.journal.enabled&&this.policy.journal.entryPoints.includes(entry);}
  redactHistoricalText(value:string){return this.redactText(value);}
  history(actor:string,query:WorkingHistoryRequest){return workingHistory(this,actor,query);}
  private validate(value:unknown,schema:string) {if(!this.ctx.validator.validate(value,schema).valid)throw new Error('Invalid action provenance: '+schema);}
  private redactText(text:string) {
    let value=text;const redactions:NonNullable<NonNullable<CapturedRequest['content']>['redactions']>=[];
    // Work from source spans, merging overlaps, then emit captured-text offsets.
    const spans:Array<{start:number;end:number;marker:string;ruleId:string;reason:string}>=[];
    for(const rule of this.policy.redaction.rules)if(rule.pattern){
      const pattern=new RegExp(rule.pattern,rule.flags);let match:RegExpExecArray|null;
      while((match=pattern.exec(text))){const secret=match[rule.sensitiveCaptureGroup??0];if(secret){const start=match.index+match[0].lastIndexOf(secret);spans.push({start,end:start+secret.length,marker:rule.replacement,ruleId:rule.id,reason:rule.reason});}if(!pattern.global)break;}
    }
    spans.sort((a,b)=>a.start-b.start);let cursor=0;value='';
    for(const span of spans){if(span.start<cursor)continue;value+=text.slice(cursor,span.start);const start=value.length;value+=span.marker;redactions.push({start,end:value.length,replacement:span.marker,ruleId:span.ruleId,reason:span.reason,offsetUnit:'utf16-code-units'});cursor=span.end;}
    value+=text.slice(cursor);
    return {mode:redactions.length?'redacted' as const:'verbatim' as const,value,hashAlgorithm:'sha256' as const,contentHash:createHash('sha256').update(value).digest('hex'),...(redactions.length?{redactions}:{})};
  }
  private safe(value:unknown,path:string[]=[]):unknown {
    const normalize=(part:string)=>this.policy.redaction.pathCase==='insensitive'?part.toLowerCase():part;
    for(const rule of this.policy.redaction.rules)for(const candidate of rule.paths??[]){const parts=candidate.split('.'),offset=path.length-parts.length;if(offset>=0&&parts.every((part,i)=>part==='*'||normalize(part)===normalize(path[i+offset]!)))return rule.replacement;}
    if(typeof value==='string')return this.redactText(value).value;
    if(Array.isArray(value))return value.map((item,index)=>this.safe(item,[...path,String(index)]));
    if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,this.safe(item,[...path,key])]));
    return value;
  }
  async readRequest(actor:string,id:string) {
    const request=await this.journal.read<CapturedRequest>(actor,'requests',id,'request');
    if(!request||request.actor.id!==actor)throw new Error('The captured request is unavailable for this actor.');
    return request;
  }
  private pin(request:CapturedRequest):SourcePin {
    const hash=contentHash(request),revision='REV-'+contentHash({source:request.id,hash,purpose:'derivation',version:undefined}).slice(0,32).toUpperCase();
    return {kind:'record',type:'action-request',id:request.id,revisionRef:{kind:'record',type:'record-revision',id:revision},contentHash:hash};
  }
  private async binding(actor:string,key?:string) {
    if(!key)return [];
    const stored=await this.journal.read<Binding>(actor,'bindings',contentHash(key),'binding');
    if(stored&&stored.actor!==actor)throw new Error('The source binding belongs to another actor.');
    return stored?.requestIds??[];
  }
  async bindCurrent(key:string) {
    const current=currentAction();if(!current)return;
    const requestIds=[...new Set([...(await this.binding(current.actor,key)),...current.requestIds])];
    await this.journal.change<Binding,void>(current.actor,'bindings',contentHash(key),'binding',async before=>({value:{actor:current.actor,requestIds:[...new Set([...(before?.requestIds??[]),...requestIds])],actionIds:[...new Set([...(before?.actionIds??[]),current.actionId])]},result:undefined}));
  }
  async bindResult(result:Record<string,unknown>) {
    for(const declaration of this.policy.journal.nativeResultBindings){let value:unknown=result;for(const part of declaration.path.split('.'))value=object(value)[part];if(typeof value==='string'&&value)await this.bindCurrent(declaration.namespace+'/'+value);}
  }
  private async capture(actor:string,input:CaptureInput) {
    this.journal.directory(actor,'requests');
    const safeOrigin=this.safe(input.origin) as Origin,content=input.text===undefined?undefined:this.redactText(input.text),intent=input.intent?this.safe(input.intent) as CapturedRequest['intent']:undefined;
    const identity={actor,origin:safeOrigin,key:input.key},id='ARQ-'+contentHash(identity).slice(0,32).toUpperCase();
    const sourceHash=contentHash({identity,content,intent});
    if(Buffer.byteLength(JSON.stringify({identity,content,intent}))>this.policy.journal.maxCaptureBytes)throw new Error('The submitted request exceeds the configured provenance capture budget.');
    const parents=await this.binding(actor,input.binding),refs=await Promise.all(parents.map(async parent=>this.pin(await this.readRequest(actor,parent))));
    const request=await this.journal.change<CapturedRequest,CapturedRequest>(actor,'requests',id,'request',async previous=>{
      if(previous){if(previous.capture.sourceHash!==sourceHash)throw new Error('This captured request identity belongs to different input.');return {value:previous,result:previous};}
      const now=new Date().toISOString();
      const value:CapturedRequest={kind:'action-request',id,schemaVersion:1,title:content?'Captured request':'Direct '+intent?.operation,actor:{id:actor,authority:'resolved-user'},origin:safeOrigin,observedAt:now,capturedAt:now,...(content?{content}:{}),...(intent?{intent}:{}),relations:refs.map(requestRef=>({relation:input.relation??'continues',requestRef})),attachments:[],capture:{mode:'live',policyVersion:1,sourceHash}};
      if(Buffer.byteLength(JSON.stringify(value))>this.policy.journal.maxCaptureBytes)throw new Error('The captured request and its links exceed the configured provenance budget.');
      return {value,result:value};
    });
    // Retry with the ancestry frozen at capture, even after the conversation acquired new bindings.
    return {request,parents:request.relations.map(link=>link.requestRef.id)};
  }
  async recordRetrieved(citations:Citation[]) {
    const frame=currentAction();if(!frame?.rememberRetrievals)return;
    const refs:ResolvedCitationReference[]=citations.map(citation=>{
      this.validate(citation,BASE+'query/source-retrieval.schema.yaml#/$defs/citation');
      return {citationId:citation.id,locator:citation.locator,excerptHash:textHash(citation.excerpt),meaning:citation.meaning,sourceState:citation.sourceState,usage:'retrieved-context'};
    });
    await frame.rememberRetrievals(refs);
  }
  /** Query interpretations and versioned proofs remain actor-private. This is a
   * read outcome, never a scientific decision or a canonical input snapshot. */
  async recordQuery(input:unknown,result:ComposableGraphResult|ComposableQueryError,consulted?:BindingProof[]){
    const frame=currentAction();if(!frame)throw new Error('Query capture requires its resolved action.');
    const value:QueryCapture={id:contentHash({query:input,result:result.queryVersion===2&&'queryId' in result?result.queryId:result}),query:object(this.safe(input)),interpretation:'error' in result?'':explainQuery(input as ComposableGraphQuery),proofs:consulted??('error' in result?[]:result.proofs),outcome:'error' in result?{state:'error',rowCount:0,error:result.error}:{state:result.coverage.state,rowCount:result.rows.length},resultHash:contentHash(result),observedAt:new Date().toISOString()};
    const captured=this.safe(value) as QueryCapture;
    if(Buffer.byteLength(JSON.stringify(captured))>sourceToolPolicy.queryHistory.maxEntryBytes)throw Object.assign(new Error('The private query capture budget is exhausted. Narrow the query.'),{status:422});
    this.validate(captured,BASE+'query/composable-query-service.schema.yaml#/$defs/capture');
    const state=await this.journal.read<ActionState>(frame.actor,'actions',frame.actionId,'action');if(!state)throw new Error('Query action unavailable.');
    const retain=(current:ActionState)=>{
      const queries=current.queries??[];if(queries.length>=sourceToolPolicy.queryHistory.maxEntriesPerAction)throw Object.assign(new Error('The private query history budget is exhausted.'),{status:422});
      current.queries=[...queries,captured];
    };
    await this.changeAction(frame,state.operation,state.parentActionId,async(current,refs)=>{
      retain(current);
      const event=this.event(current,'error' in result?'failed':'succeeded',captured.id,'error' in result?{failure:{code:result.error.code,message:result.error.message,retryable:false}}:{execution:{kind:'read-result',resultHash:captured.resultHash}},refs);current.events.push(event);
    });
    // The conversation's existing action can show its query history without
    // publishing the child read action or enumerating private journals.
    for(const parentId of new Set(frame.ancestors))await this.journal.change<ActionState,void>(frame.actor,'actions',parentId,'action',async parent=>{
      if(!parent||parent.actor!==frame.actor)throw new Error('The parent query history is unavailable.');retain(parent);return {value:parent,result:undefined};
    });
  }

  /** Actor-private planning provenance for a compiled chat-objective journey:
   * the durable plan identity, the planner model identity when present (never
   * invented), the planning-input and candidate-route hashes and the compiled
   * step list. Journal-only capture; never a scientific receipt or a second
   * plan writer. A replay of the same plan revision keeps its first capture. */
  async recordJourneyCompilation(input:{actor:string;planId:string;revision:number;plannerModel?:string;origin:{requestId:string;routeId:string;messageId:string};steps:Array<{id:string;component:string;title:string;status:string}>;prompt:string;edges:unknown}){
    const value={actor:input.actor,planId:input.planId,revision:input.revision,...(input.plannerModel?{plannerModel:input.plannerModel}:{}),inputHash:contentHash({prompt:input.prompt,messageId:input.origin.messageId,routeId:input.origin.routeId}),candidateHash:contentHash({routeId:input.origin.routeId,edges:input.edges}),origin:input.origin,steps:input.steps,recordedAt:new Date().toISOString()};
    const captured=this.safe(value) as Record<string,unknown>;
    if(Buffer.byteLength(JSON.stringify(captured))>this.policy.journal.maxCaptureBytes)throw new Error('The journey compilation capture exceeds the configured provenance budget.');
    this.validate(captured,BASE+'workflow/action-journal.schema.yaml#/$defs/journeyCompilation');
    const id='JPC-'+contentHash({actor:input.actor,planId:input.planId,revision:input.revision}).slice(0,32).toUpperCase();
    await this.journal.change<Record<string,unknown>,string>(input.actor,'journey-plans',id,'journeyCompilation',async current=>{
      if(current&&current.planId===input.planId&&current.revision===input.revision&&current.inputHash===captured.inputHash&&current.candidateHash===captured.candidateHash)return {value:current,result:id};
      return {value:captured,result:id};
    });
    return id;
  }

  async recordPlan(outcome:QuestionCapture){
    const frame=currentAction();if(!frame)throw new Error('Question capture requires its resolved action.');
    const value={...outcome};if('result' in value)delete value.result;
    const captured=this.safe(value) as QuestionCapture;
    if(Buffer.byteLength(JSON.stringify(captured))>sourceToolPolicy.queryHistory.maxEntryBytes)throw Object.assign(new Error('The question history budget is exhausted.'),{status:422});
    this.validate(captured,BASE+'query/natural-language-query.schema.yaml#/$defs/result');
    await this.journal.change<ActionState,void>(frame.actor,'actions',frame.actionId,'action',async state=>{
      if(!state||state.actor!==frame.actor)throw new Error('The question action is unavailable.');
      const plans=state.plans??[];if(plans.length>=sourceToolPolicy.queryHistory.maxEntriesPerAction)throw Object.assign(new Error('The question history budget is exhausted.'),{status:422});state.plans=[...plans,captured];return {value:state,result:undefined};
    });
  }

  private async boundRetrievals(actor:string,key?:string):Promise<ResolvedCitationReference[]> {
    if(!key)return [];
    const binding=await this.journal.read<Binding>(actor,'bindings',contentHash(key),'binding');
    if(binding&&binding.actor!==actor)throw new Error('The source binding belongs to another actor.');
    const refs=new Map<string,ResolvedCitationReference>();
    for(const id of (binding?.actionIds??[]).slice(-this.policy.budgets.maxJournalBatchEntries)){
      const state=await this.journal.read<ActionState>(actor,'actions',id,'action');
      for(const ref of state?.retrievals??[])refs.set(contentHash(ref),ref);
    }
    if(refs.size>sourceToolPolicy.maxCitationsPerAction)throw new Error('The source context exceeds the action citation budget.');
    return [...refs.values()];
  }
  private event(state:ActionState,phase:string,key:string,data:Record<string,unknown>,refs:SourcePin[]):Audit {
    const recordId='EVT-'+contentHash([state.id,phase,key]).slice(0,32).toUpperCase();
    const prior=state.events.find(event=>event.recordId===recordId);if(prior)return prior;
    const event:Audit={kind:'audit-event',recordId,actor:state.actor,action:'provenance_'+phase,subjectType:'action',subjectId:state.id,occurredAt:new Date().toISOString(),data:{schemaVersion:1,requestRefs:refs,operation:state.operation,inputs:[],outputs:[],...(state.retrievals?.length?{retrievals:state.retrievals}:{}),...(state.parentActionId?{parentActionId:state.parentActionId}:{}),...data}};
    this.validate(event,BASE+'audit-event.schema.yaml');return event;
  }
  private async changeAction<T>(frame:Pick<ActionContext,'actor'|'actionId'|'requestIds'>,operation:{component:string;id:string},parent:string|undefined,work:(state:ActionState,refs:SourcePin[])=>Promise<T>) {
    const refs=await Promise.all(frame.requestIds.map(async id=>this.pin(await this.readRequest(frame.actor,id))));
    return this.journal.change<ActionState,T>(frame.actor,'actions',frame.actionId,'action',async before=>{
      const state=before??{actor:frame.actor,id:frame.actionId,requestIds:frame.requestIds,operation,...(parent?{parentActionId:parent}:{}),events:[],deferred:{},published:[],transactions:{}};
      if(state.actor!==frame.actor||contentHash(state.requestIds)!==contentHash(frame.requestIds)||contentHash(state.operation)!==contentHash(operation))throw new Error('The action identity belongs to different input or actor.');
      // The marker is durable before the state; a crash cannot hide a pending action.
      if(!this.privateOperation(operation))await this.journal.markPending(frame.actor,frame.actionId);
      const result=await work(state,refs);
      if(state.events.length+Object.values(state.deferred).reduce((sum,events)=>sum+events.length,0)>this.policy.journal.maxEventsPerAction)throw new Error('The action exceeds its provenance event budget.');
      return {value:state,result};
    });
  }
  private async enter<T>(actor:string,requestIds:string[],operation:{component:string;id:string},key:string,work:()=>Promise<T>,parent=currentAction(),inherited:ResolvedCitationReference[]=[]) {
    if(parent&&parent.actor!==actor)throw new Error('A provenance operation cannot change actor.');
    const actionId='ACT-'+contentHash([actor,operation,key,parent?.actionId]).slice(0,32).toUpperCase(),requests=await Promise.all(requestIds.map(id=>this.readRequest(actor,id)));
    let retrievals=[...new Map([...(parent?.retrievals?.()??[]),...inherited].map(ref=>[contentHash(ref),ref])).values()];
    const frame:ActionContext={actor,actionId,retrievals:()=>retrievals,rememberRetrievals:async(refs)=>{
      await this.changeAction(frame,operation,parent?.actionId,async(state,pins)=>{
        const combined=[...new Map([...(state.retrievals??retrievals),...refs].map(ref=>[contentHash(ref),ref])).values()];
        if(combined.length>sourceToolPolicy.maxCitationsPerAction)throw new Error('The action citation budget is exhausted.');
        state.retrievals=combined;retrievals=combined;
        const event=this.event(state,'sources_retrieved',contentHash(refs),{retrievals:refs},pins);if(!state.events.some(e=>e.recordId===event.recordId))state.events.push(event);
      });
    },requestIds,ancestors:parent?[...parent.ancestors,parent.actionId]:[],linkage:()=>this.policy.admission.captureEnabled?{schemaVersion:1,requestRefs:requests.map(request=>this.pin(request)),actionIds:[actionId]}:undefined,stage:request=>this.stage(frame,request),settle:(request,outcome)=>this.settle(frame,request,outcome)};
    await this.changeAction(frame,operation,parent?.actionId,async(state,refs)=>{if(retrievals.length)state.retrievals=retrievals;const event=this.event(state,'requested','request',{},refs);if(!state.events.some(item=>item.recordId===event.recordId))state.events.push(event);});
    return withAction(frame,async()=>{
      try {return await work();}catch(error){
        const transaction=object(object(error).transaction),uncertain=Boolean(actionOutcomeUnknown(error))||['committed','outcome-unknown'].includes(String(transaction.status));
        await this.changeAction(frame,operation,parent?.actionId,async(state,refs)=>{
          const phase=uncertain?'outcome_unknown':'failed',data=uncertain?{recovery:{state:'pending-reconciliation',operationId:actionOutcomeUnknown(error)??object(transaction.request).operationId??key}}:{failure:{code:'NATIVE_ACTION_FAILED',message:this.redactText(error instanceof Error?error.message:'Native action failed.').value,retryable:false}};
          const event=this.event(state,phase,'outcome',data,refs);if(!state.events.some(item=>item.recordId===event.recordId))state.events.push(event);
        });throw error;
      }
    });
  }
  async withRequest<T>(actor:string,input:CaptureInput,work:()=>Promise<T>) {
    if(!this.policy.journal.enabled)return work();
    if(currentAction()&&currentAction()!.actor!==actor)throw new Error('A provenance request cannot change actor.');
    const {request,parents}=await this.capture(actor,input);
    return this.enter(actor,[request.id,...parents.filter(id=>id!==request.id)],{component:input.origin.kind==='chat'?'chat-task':input.origin.component,id:input.intent?.operation??'submitted-turn'},request.id,work,currentAction(),await this.boundRetrievals(actor,input.binding));
  }
  async withOperation<T>(actor:string,input:NativeOperation,work:()=>Promise<T>) {
    if(!this.policy.journal.enabled)return work();
    const parent=currentAction(),bound=await this.binding(actor,input.sourceBinding??input.binding);
    if(parent)return this.enter(actor,[...new Set([...parent.requestIds,...bound])],{component:input.component,id:input.operation},input.key,work,parent,await this.boundRetrievals(actor,input.sourceBinding??input.binding));
    const redactedValues=this.safe(input.values) as Record<string,unknown>,bytes=Buffer.byteLength(JSON.stringify(redactedValues));
    const values=this.policy.journal.structuredValues&&bytes>this.policy.journal.structuredValues.maxInlineBytes?{capture:this.policy.journal.structuredValues.overflow,byteLength:bytes,contentHash:contentHash(redactedValues)}:redactedValues;
    return this.withRequest(actor,{key:input.key,origin:{kind:input.origin??'direct-ui',component:input.component,entryPoint:input.operation},intent:{operation:input.operation,values},...(input.sourceBinding??input.binding?{binding:(input.sourceBinding??input.binding)!}:{})},work);
  }
  private transactionFrame(frame:ActionContext,request:TransactionRequest) {return {actor:frame.actor,actionId:'ACT-'+contentHash([frame.actor,frame.actionId,'transaction',request.repositoryId,request.operationId]).slice(0,32).toUpperCase(),requestIds:frame.requestIds};}
  attachLinkage(envelope:RecordEnvelope):RecordEnvelope {
    const linkage=nativeActionLinkage();
    return linkage&&this.policy.journal.nativeLinkageSchemas.includes(envelope.schemaId)?{...envelope,payload:{...object(envelope.payload),actionProvenance:linkage}}:envelope;
  }
  private sourcePin(record:RecordEnvelope):SourcePin {
    const hash=contentHash(record.payload);
    return {kind:'record',type:String(object(record.payload).kind),id:record.recordId,revisionRef:{kind:'record',type:'record-revision',id:'REV-'+contentHash({source:record.recordId,hash,purpose:'derivation',version:undefined}).slice(0,32).toUpperCase()},contentHash:hash};
  }
  private async retainSource(actor:string,record:RecordEnvelope) {
    const source={recordId:record.recordId,schemaId:record.schemaId,payload:object(record.payload)},pin=this.sourcePin(source);
    if(contentHash(this.safe(source.payload))!==contentHash(source.payload))throw new Error('Credential-bearing native source cannot be retained. Remove credentials from the scientific input.');
    await this.journal.write(actor,'sources',pin.revisionRef.id,source,'source');
    return pin;
  }
  private async retainInputs(actor:string,record:RecordEnvelope) {
    const intent=object(object(object(record.payload).input).intent),pins:SourcePin[]=[];
    for(const declaration of this.policy.journal.nativeInputBindings){if(declaration.adapter!==object(object(record.payload).input).adapter)continue;
      const value=intent[declaration.field],ref=object(value),id=typeof value==='string'?value:ref.id;
      if(typeof id!=='string'||!id)continue;
      let source=await this.ctx.store.get(id);
      if(!source||object(source.payload).kind!==declaration.kind||!await this.ctx.authorizationService.canAccess(actor,'read',source))throw new Error('A native input is unavailable for provenance.');
      const revisionId=object(ref.revisionRef).id;
      if(typeof revisionId==='string'){
        const revision=await new RecordRevisionService(this.ctx.store).read({id:revisionId},id);
        source={recordId:id,schemaId:revision.payload.sourceSchemaId,payload:revision.payload.snapshot};
      }
      pins.push(await this.retainSource(actor,source));
    }
    return pins;
  }
  async recordCompiled(record:RecordEnvelope) {
    const frame=currentAction();if(!frame)return;
    const pin=await this.retainSource(frame.actor,record),inputs=await this.retainInputs(frame.actor,record),state=(await this.journal.read<ActionState>(frame.actor,'actions',frame.actionId,'action'))!;
    await this.bindCurrent('record/'+record.recordId);
    for(const input of inputs)await this.bindCurrent('record/'+input.id);
    await this.changeAction(frame,state.operation,state.parentActionId,async(current,refs)=>{
      const event=this.event(current,'compiled',pin.revisionRef.id,{compileRef:pin,inputs},refs);
      if(!current.events.some(item=>item.recordId===event.recordId))current.events.push(event);
    });
  }
  async recordScientificSave(record:RecordEnvelope,adapter:string,operation:string,scopeHash:string,outputs:RecordEnvelope[],reviewed?:{revision:number;inputs:SourcePin[]}) {
    const frame=currentAction(),request=this.ctx.store.activeTransaction?.();
    if(!frame||!request||!this.policy.journal.scientificOperations[adapter]?.includes(operation))return;
    const receiptRef=await this.retainSource(frame.actor,record),inputs:SourcePin[]=[],pins:SourcePin[]=[];
    for(const pin of reviewed?.inputs??[]){
      const revision=await new RecordRevisionService(this.ctx.store).read(pin.revisionRef,pin.id);
      if(revision.payload.contentHash!==pin.contentHash)throw new Error('The reviewed scientific input version changed.');
      inputs.push(await this.retainSource(frame.actor,{recordId:pin.id,schemaId:revision.payload.sourceSchemaId,payload:revision.payload.snapshot}));
    }
    const binding=await this.journal.read<Binding>(frame.actor,'bindings',contentHash('draft/'+record.recordId+'/'+object(record.payload).revision),'binding');
    for(const actionId of binding?.actionIds??[]){
      const compiled=await this.journal.read<ActionState>(frame.actor,'actions',actionId,'action');
      for(const event of compiled?.events??[])if(event.action==='provenance_compiled'&&object(event.data.compileRef).id===record.recordId)inputs.push(...event.data.inputs as SourcePin[]);
    }
    for(const output of outputs.filter(output=>this.policy.journal.nativeLinkageSchemas.includes(output.schemaId)))pins.push(await this.retainSource(frame.actor,output));
    for(const output of outputs)await this.bindCurrent('record/'+output.recordId);
    const state=(await this.journal.read<ActionState>(frame.actor,'actions',frame.actionId,'action'))!,user=currentUserDecision();
    await this.changeAction(frame,state.operation,state.parentActionId,async(current,refs)=>{
      const decision={receiptRef,scopeHash,meaning:'scientific-commitment'},events=[this.event(current,'scientific_saved',request.operationId,{decision,inputs,outputs:pins},refs)];
      if(user?.actor===frame.actor&&user.draftId===record.recordId&&user.revision===(reviewed?.revision??object(record.payload).revision)&&user.reviewHash===scopeHash)events.push(this.event(current,'user_confirmed',request.operationId,{decision,inputs,outputs:pins,confirmation:{userId:frame.actor,recordedAt:new Date().toISOString(),method:'deliberate-save',source:'native-user-action'}},refs));
      current.deferred[transactionId(request)]=events;
    });
  }
  async recordExternal(phase:'queued'|'started'|'cancelled'|'failed',key:string,data:Record<string,unknown>) {
    const frame=currentAction();if(!frame)return;
    const state=(await this.journal.read<ActionState>(frame.actor,'actions',frame.actionId,'action'))!;
    await this.changeAction(frame,state.operation,state.parentActionId,async(current,refs)=>{const event=this.event(current,phase,key,data,refs);if(!current.events.some(item=>item.recordId===event.recordId))current.events.push(event);});
  }
  async recordExecutionResult(key:string) {
    const frame=currentAction(),request=this.ctx.store.activeTransaction?.();if(!frame||!request)return;
    const state=(await this.journal.read<ActionState>(frame.actor,'actions',frame.actionId,'action'))!;
    await this.changeAction(frame,state.operation,state.parentActionId,async(current,refs)=>{
      const event=this.event(current,'succeeded',key,{execution:{kind:'transaction-receipt',transaction:{repositoryId:request.repositoryId,operationId:request.operationId,requestFingerprint:request.requestFingerprint}}},refs);
      current.deferred[transactionId(request)]=[...(current.deferred[transactionId(request)]??[]).filter(prior=>prior.recordId!==event.recordId),event];
    });
  }
  private async privateRecord(record:RecordEnvelope,actor:string) {
    const result=await this.ctx.store.create({envelope:record,actor,visibilityLimit:'creator-private'});
    if(!result.success)throw new Error('Required action provenance could not be saved: '+result.error);
    const acl=await this.ctx.authorizationService.ensureOwnerPolicy(record,actor,undefined,'creator-private'),p=object(acl?.payload);
    if(p.visibility!=='private'||p.ownerUserId!==actor||!Array.isArray(p.grants)||p.grants.length)throw new Error('Action provenance requires creator-private ownership without inherited grants.');
  }
  private async materialize(actor:string,requestIds:string[],events:Audit[]) {
    return withoutAction(async()=>{
      for(const id of [...new Set(requestIds)]){
        const request=await this.readRequest(actor,id),record={recordId:id,schemaId:BASE+'action-request.schema.yaml',payload:request},existing=await this.ctx.store.get(id);
        if(existing){if(contentHash(existing.payload)!==contentHash(request))throw new Error('Captured request content changed.');}else await this.privateRecord(record,actor);
        const revision=await new RecordRevisionService(this.ctx.store,()=>request.capturedAt).capture(record,actor,'derivation',undefined,'creator-private');
        if(revision.recordId!==this.pin(request).revisionRef.id)throw new Error('Request revision does not match its capture.');
        const acl=await this.ctx.authorizationService.ensureOwnerPolicy(revision,actor,undefined,'creator-private'),p=object(acl?.payload);
        if(p.visibility!=='private'||p.ownerUserId!==actor||!Array.isArray(p.grants)||p.grants.length)throw new Error('Request revisions require private ownership.');
      }
      const pins=new Map<string,SourcePin>();
      for(const event of events){const data=event.data;for(const ref of [data.compileRef,object(data.decision).receiptRef,...(Array.isArray(data.inputs)?data.inputs:[]),...(Array.isArray(data.outputs)?data.outputs:[])]){const pin=ref as SourcePin|undefined;if(pin?.revisionRef)pins.set(pin.revisionRef.id,pin);}}
      for(const pin of pins.values()){
        const source=await this.journal.read<RecordEnvelope>(actor,'sources',pin.revisionRef.id,'source');
        if(!source||contentHash(source.payload)!==pin.contentHash)throw new Error('A captured native source version is unavailable.');
        const revision=await new RecordRevisionService(this.ctx.store).capture(source,actor,'derivation',undefined,'creator-private');
        if(revision.recordId!==pin.revisionRef.id)throw new Error('Native source version changed.');
        const acl=await this.ctx.authorizationService.ensureOwnerPolicy(revision,actor,undefined,'creator-private'),p=object(acl?.payload);
        if(p.visibility!=='private'||p.ownerUserId!==actor||!Array.isArray(p.grants)||p.grants.length)throw new Error('Native source history requires private ownership.');
      }
      for(const event of events){const existing=await this.ctx.store.get(event.recordId);if(existing){if(contentHash(existing.payload)!==contentHash(event))throw new Error('Action milestone changed.');}else await this.privateRecord({recordId:event.recordId,schemaId:BASE+'audit-event.schema.yaml',payload:event},actor);}
    });
  }
  private async states(frame:ActionContext) {
    const states:ActionState[]=[];
    for(const id of [...new Set([...frame.ancestors,frame.actionId])]){const state=await this.journal.read<ActionState>(frame.actor,'actions',id,'action');if(state)states.push(state);}
    return states;
  }
  private async stage(frame:ActionContext,request:TransactionRequest) {
    if(request.actorId!==frame.actor)throw new Error('The transaction provenance actor changed.');
    const active=this.ctx.store.activeTransaction?.();
    if(!active||transactionId(active)!==transactionId(request)||active.requestFingerprint!==request.requestFingerprint)throw new Error('Action provenance cannot publish outside its native repository transaction.');
    const child=this.transactionFrame(frame,request),operation={component:'record-transaction',id:request.operationId};
    const states=await this.states(frame);
    await this.changeAction(child,operation,frame.actionId,async(state,refs)=>{
      const event=this.event(state,'succeeded',transactionId(request),{execution:{kind:'transaction-receipt',transaction:{repositoryId:request.repositoryId,operationId:request.operationId,requestFingerprint:request.requestFingerprint}}},refs);
      state.transactions[transactionId(request)]={request,events:[event,...states.flatMap(source=>source.deferred[transactionId(request)]??[])],included:states.map(source=>({actionId:source.id,eventIds:source.events.map(item=>item.recordId)})),state:'prepared'};
    });
    if(!this.policy.admission.captureEnabled)return;
    const childState=(await this.journal.read<ActionState>(frame.actor,'actions',child.actionId,'action'))!;
    await this.materialize(frame.actor,[...new Set(states.flatMap(state=>state.requestIds))],[...states.flatMap(state=>state.events),...childState.transactions[transactionId(request)]!.events]);
  }
  private async settle(frame:ActionContext,request:TransactionRequest,outcome:TransactionResult) {
    const child=this.transactionFrame(frame,request),operation={component:'record-transaction',id:request.operationId};
    let included:Array<{actionId:string;eventIds:string[]}>=[];
    await this.changeAction(child,operation,frame.actionId,async(state,refs)=>{
      const planned=state.transactions[transactionId(request)];if(!planned)return;
      if(outcome.status==='committed'&&durabilitySatisfied(outcome.receipt)){
        planned.state='committed';planned.commit=outcome.receipt.commit;
        included=planned.included;
        for(const event of planned.events)if(!state.events.some(item=>item.recordId===event.recordId))state.events.push(event);
        if(this.policy.admission.captureEnabled)state.published=[...new Set([...state.published,...planned.events.map(event=>event.recordId)])];
      }else if(outcome.status==='not-committed')planned.state='not-committed';
      else if(outcome.status==='outcome-unknown'||outcome.status==='committed'){
        planned.state='outcome-unknown';const event=this.event(state,'outcome_unknown',transactionId(request),{recovery:{state:'pending-reconciliation',operationId:request.operationId}},refs);if(!state.events.some(item=>item.recordId===event.recordId))state.events.push(event);
      }
    });
    if(outcome.status==='committed'&&durabilitySatisfied(outcome.receipt)&&this.policy.admission.captureEnabled){
      for(const item of included){const state=await this.journal.read<ActionState>(frame.actor,'actions',item.actionId,'action');if(state)await this.acknowledge(state,item.eventIds);}
      const state=(await this.journal.read<ActionState>(frame.actor,'actions',child.actionId,'action'))!;await this.acknowledge(state,state.events.map(event=>event.recordId));
    }
  }
  private async acknowledge(state:ActionState,ids:string[]) {
    await this.changeAction({actor:state.actor,actionId:state.id,requestIds:state.requestIds},state.operation,state.parentActionId,async current=>{current.published=[...new Set([...current.published,...ids])];});
    // Keep the marker if a concurrently appended event or an uncertain plan remains.
    await this.journal.change<ActionState,void>(state.actor,'actions',state.id,'action',async current=>{
      if(current&&current.events.every(event=>current.published.includes(event.recordId))&&Object.values(current.transactions).every(plan=>['committed','not-committed'].includes(plan.state)))await this.journal.clearPending(state.actor,state.id);
      return {value:current!,result:undefined};
    });
  }
  async pending(actor:string) {
    const result:Array<{request:CapturedRequest;events:Audit[];actionId:string}>=[];
    for(const id of await this.journal.pending(actor,this.policy.budgets.maxJournalBatchEntries)){
      const state=await this.journal.read<ActionState>(actor,'actions',id,'action');if(!state)continue;
      for(const requestId of state.requestIds)result.push({request:await this.readRequest(actor,requestId),events:state.events.filter(event=>!state.published.includes(event.recordId)),actionId:state.id});
    }
    return result;
  }
  async flush(actor:string) {
    if(!this.policy.admission.captureEnabled)return {published:0,status:'journal-only' as const};
    if(!this.ctx.store.transactionRequest)throw new Error('Canonical action provenance requires transactional publication.');
    const ids=await this.journal.pending(actor,this.policy.budgets.maxJournalBatchEntries),states:ActionState[]=[];
    let recoveryPending=false;
    for(const id of ids){
      const observed=await this.journal.read<ActionState>(actor,'actions',id,'action');if(!observed)continue;
      // Read captures remain private even if canonical capture is admitted in
      // another deployment, or an older process left a pending marker.
      if(this.privateOperation(observed.operation)){await this.journal.clearPending(actor,id);continue;}
      const state=await this.journal.change<ActionState,ActionState>(actor,'actions',id,'action',async current=>{
        if(!current)throw new Error('A pending action disappeared.');
        for(const plan of Object.values(current.transactions))if(['prepared','outcome-unknown'].includes(plan.state)){
          const found=await this.ctx.store.findTransaction!(plan.request);
          if(found?.status==='committed'&&durabilitySatisfied(found.receipt)){
            plan.state='committed';plan.commit=found.receipt.commit;
            for(const event of plan.events)if(!current.events.some(item=>item.recordId===event.recordId))current.events.push(event);
          }else if(found?.status==='not-committed')plan.state='not-committed';
          else recoveryPending=true; // Absence is not proof that an in-flight publication failed.
        }
        return {value:current,result:current};
      });
      states.push(state);
    }
    const allEvents=new Map<string,Audit>();
    for(const state of states)for(const event of state.events.filter(event=>!state.published.includes(event.recordId))){const prior=allEvents.get(event.recordId);if(prior&&contentHash(prior)!==contentHash(event))throw new Error('A journal milestone identity has conflicting content.');allEvents.set(event.recordId,event);}
    const events=[...allEvents.values()].slice(0,this.policy.budgets.maxJournalBatchEntries),selected=new Set(events.map(event=>event.recordId));
    if(!events.length){for(const state of states)await this.acknowledge(state,[]);return {published:0,status:recoveryPending?'recovery-pending' as const:'ready' as const};}
    const requestIds=[...new Set(events.flatMap(event=>(event.data.requestRefs as SourcePin[]).map(ref=>ref.id)))],operationId='provenance/materialize/'+contentHash(events.map(event=>event.recordId).sort());
    await withoutAction(()=>recordDecision(this.ctx.store,{actorId:actor,operationId,input:{eventIds:events.map(event=>event.recordId).sort()},message:'Materialize durable action history'},()=>this.materialize(actor,requestIds,events)));
    for(const state of states)await this.acknowledge(state,state.events.filter(event=>selected.has(event.recordId)).map(event=>event.recordId));
    return {published:requestIds.length,status:recoveryPending?'recovery-pending' as const:'ready' as const};
  }
  linkage() {return nativeActionLinkage();}
  /** Existing journal entries survive process restarts. This worker performs
   * bounded publication only; it never calls inference, compilers or runners. */
  startRecovery() {
    if(!this.policy.admission.captureEnabled)return async()=>{};
    let running:Promise<void>|undefined,cursor:AsyncGenerator<string>|undefined,stopped=false;
    const tick=async()=>{
      cursor??=this.journal.actors();
      for(let index=0;index<this.policy.journal.maxRecoveryActors&&!stopped;index++){
        const next=await cursor.next();if(next.done){cursor=undefined;break;}
        try {await this.flush(next.value);}catch(error){console.warn('Action history publication remains pending for actor '+next.value+': '+(error instanceof Error?error.message:'journal recovery failed'));}
      }
    };
    const timer=setInterval(()=>{if(stopped||running)return;running=tick().catch(error=>{console.warn('Action history recovery remains pending: '+(error instanceof Error?error.message:'journal unavailable'));}).finally(()=>{running=undefined;});},this.policy.journal.recoveryIntervalMs);
    timer.unref();
    return async()=>{stopped=true;clearInterval(timer);await running;await cursor?.return(undefined);};
  }
}
