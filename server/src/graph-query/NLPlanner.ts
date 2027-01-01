import { jobMessages } from '../ai/universalPrompt.js';
import {textKey,termKey} from '../knowledge/paper/PaperSearchTerms.js';
import {randomUUID} from 'node:crypto';
import type {InferenceClient} from '../ai/types.js';
import type {Validator} from '../validation/types.js';
import type {ActionProvenanceService} from '../provenance/ActionProvenanceService.js';
import {currentAction,assertActionActor} from '../provenance/ActionContext.js';
import {contentHash} from '../revisions/RecordRevisionService.js';
import {currentReadActor,type SourceReadService} from '../security/SourceReadService.js';
import {assertGraphQuery} from './GraphContracts.js';
import {compileComposable} from './GraphValidation.js';
import {COMPOSABLE_BASE,ComposableError,type ComposableCatalog} from './ComposableCatalog.js';
import {loadQuestionPolicy,bindQuestionTemplate} from './QuestionPolicy.js';
import {questionMeaning,QuestionRefusal} from './QuestionSemantics.js';
import {assertQuestionFidelity} from './QuestionFidelity.js';
import {explainQuery} from './QueryExplanation.js';
import type {QueryGateway} from './QueryGateway.js';
import type {FindQuery} from './types.js';
import type {ComposableGraphQuery} from './composableTypes.js';
import type {QuestionRequest,QuestionResult,QuestionResolution} from './questionTypes.js';
export interface PlanResult {query:FindQuery;explain:string;deterministic:boolean}
export interface PlanningModel {client:Pick<InferenceClient,'complete'>;model:string}
export interface PlanDeps {
 validator?:Validator;catalog?:ComposableCatalog;reads?:SourceReadService;queries?:QueryGateway;
 provenance?:()=>ActionProvenanceService|undefined;collection?:(id:string)=>Promise<string[]|undefined>;now?:()=>Date;
}
const SCHEMA=COMPOSABLE_BASE+'natural-language-query.schema.yaml';
/** Models propose read queries. The installed language policy, independent
 * meaning obligations, compiler and current authorized reader remain owners. */
export class NLPlanner {
 readonly policy=loadQuestionPolicy();private model:PlanningModel|undefined;
 constructor(private deps:PlanDeps={}){
  const catalog=deps.catalog;if(catalog)for(const rule of this.policy.rules){
   const kinds=[...(rule.kind?[rule.kind]:[]),...(rule.groupKind?[rule.groupKind]:[]),...(rule.connectorKinds??[])],relations=[...(rule.relation?[rule.relation]:[]),...(rule.connectorRelations??[])];
   if(kinds.some(k=>!catalog.nodes.some(n=>n.id===k))||relations.some(r=>!catalog.relations.some(e=>e.id===r))||rule.field&&!catalog.nodes.find(n=>n.id===rule.kind)?.fields.some(f=>f.id===rule.field))throw new Error('Question vocabulary is not bound to the installed catalog.');
  }
 }
 configureModel(model:PlanningModel|undefined){this.model=model;}
 capabilities():import('./questionTypes.js').QuestionCapabilities{return {requestSchema:SCHEMA+'#/$defs/request',resultSchema:SCHEMA+'#/$defs/result',defaultTimeZone:this.policy.clock.defaultTimeZone,modelConfigured:Boolean(this.model),offlineForms:[...this.policy.templates,...this.policy.paperQuestions].map(t=>t.id),maxModelCalls:this.policy.limits.maxModelCalls};}
 async legacy(input:unknown):Promise<PlanResult>{
  if(!this.deps.validator?.validate(input,SCHEMA+'#/$defs/legacyRequest').valid)throw Object.assign(new Error('Invalid question planning request.'),{status:400});return this.plan((input as {text:string}).text);
 }
 /** Existing unversioned callers retain only fully recognized legacy forms.
  * Unknown text and partially recognized compound questions never fall back. */
 async plan(text:string):Promise<PlanResult>{
  const question=text.trim();for(const template of this.policy.legacy){const match=new RegExp(template.pattern,'iu').exec(question);if(!match)continue;
   const slots=Object.fromEntries(Object.entries(match.groups??{}).map(([k,v])=>[k,v?.startsWith('"')?JSON.parse(v):template.captureCase==='upper'?v?.toUpperCase():v]));const query=bindQuestionTemplate(template.query,slots);assertGraphQuery(query);return {query:query as unknown as FindQuery,explain:bindQuestionTemplate(template.explain,slots),deterministic:true};
  }
  throw Object.assign(new QuestionRefusal('unsupported','legacy-form','That question needs the version-2 planner or a supported structured query; no partial query was produced.'),{status:422});
 }
 async run(input:unknown,signal?:AbortSignal,scope:import('../retrieval/SourceRollout.js').RetrievalScope={transport:'http'}):Promise<QuestionResult>{
  const {validator,catalog,reads,queries}=this.deps,actor=currentReadActor()?.userId,provenance=this.deps.provenance?.();
  if(!validator||!catalog||!reads||!queries||!actor||!provenance||!queries.available(scope))return {queryVersion:2,status:'unavailable',planningId:randomUUID(),resolutions:[],reason:'reader-unavailable',message:'The authorized question reader is unavailable.'};
  assertActionActor(actor);
  if(!validator.validate(input,SCHEMA+'#/$defs/request').valid)throw Object.assign(new Error('Invalid question planning request.'),{status:400});
  const request=input as QuestionRequest;
  if((request.text?.length??0)>this.policy.limits.maxQuestionChars)throw Object.assign(new Error('The question exceeds its planning budget.'),{status:422});
  return provenance.withRequest(actor,{key:randomUUID(),origin:{kind:'api',component:'graph-query',entryPoint:'plan'},intent:{operation:'plan',values:input as Record<string,unknown>}},async()=>{
   const planningId=currentAction()!.actionId,resolutions:QuestionResolution[]=[],base={queryVersion:2 as const,planningId,resolutions};
   const deadline=Date.now()+this.policy.limits.timeoutMs;
   const check=()=>{if(signal?.aborted)throw new QuestionRefusal('unavailable','cancelled','The question was cancelled.');if(Date.now()>deadline)throw new QuestionRefusal('unavailable','planning-budget','The planning time budget was exceeded.');};
   const finish=async(value:QuestionResult)=>{if(Buffer.byteLength(JSON.stringify(value))>catalog.limits.maxResultBytes)throw new QuestionRefusal('unavailable','result-budget','The planned result exceeds its display budget. Request fewer rows or columns.');if(!validator.validate(value,SCHEMA+'#/$defs/result').valid)throw new Error('Invalid question planning result.');await provenance.recordPlan(value);return value;};
   let assertCurrent:(()=>Promise<void>)|undefined;
   try{
    check();const view=await reads.view(),fingerprint=contentHash({actor:view.actor,ids:[...view.ids].sort(),commit:view.commit});
    assertCurrent=async()=>{check();const fresh=await reads.view();if(contentHash({actor:fresh.actor,ids:[...fresh.ids].sort(),commit:fresh.commit})!==fingerprint)throw new QuestionRefusal('unavailable','source-changed','The accessible sources changed while planning. Refresh the question.');if(!queries.available(scope))throw new QuestionRefusal('unavailable','reader-unavailable','The question reader is unavailable.');};
    for(const id of request.selectedRecordIds??[])if(!view.ids.has(id))throw new QuestionRefusal('unavailable','source-unavailable','A selected source is unavailable.');
    for(const source of request.sources??[]){
     if(source.kind==='private-journal'){if(source.ownerId!==actor)throw new QuestionRefusal('unavailable','source-unavailable','A supplied source is unavailable.');continue;}
     const id=source.kind==='record'?source.ref.id:source.recordId;
     if(!view.ids.has(id)||source.kind==='record'&&!view.ids.has(source.ref.revisionRef.id))throw new QuestionRefusal('unavailable','source-unavailable','A supplied source is unavailable.');
    }
    const sourceScope=request.scope??request.query?.scope;let scoped:Set<string>|undefined;
    if(sourceScope){
     if(sourceScope.type==='Collection'||sourceScope.type==='Selection'){const members=await this.deps.collection?.(sourceScope.id);if(!members)throw new QuestionRefusal('unavailable','scope-unavailable','The requested scope is unavailable.');scoped=new Set(members);}
     else{if(!view.ids.has(sourceScope.id))throw new QuestionRefusal('unavailable','scope-unavailable','The requested scope is unavailable.');scoped=new Set([...view.entries.values()].filter(e=>e.recordId===sourceScope.id||Object.values(e.links??{}).includes(sourceScope.id)).map(e=>e.recordId));}
    }
    const records=[...view.entries.values()].filter(e=>view.ids.has(e.recordId)&&(!scoped||scoped.has(e.recordId))&&catalog.nodes.some(n=>n.schemaId===e.schemaId));
    let query:ComposableGraphQuery,deterministic=true,explanation:string|undefined;
    // These complete, anchored catalog questions run a fixed query. User captures can only fill literal values.
    const question=request.text?.trim(),paperForm=!request.query && question ? this.policy.paperQuestions.map(form=>({form,match:new RegExp(form.pattern,'iu').exec(question)})).find(hit=>hit.match?.[0]===question):undefined;
    if(request.query){
     query=structuredClone(request.query);if(request.scope&&query.scope&&contentHash(query.scope)!==contentHash(request.scope))throw new QuestionRefusal('clarification','scope','Which of the two supplied scopes should this query use?');if(request.scope)query.scope=request.scope;
    }else if(paperForm){
     if(request.sources?.length)throw new QuestionRefusal('unsupported','explicit-version','Use an exact source selector for a version-specific paper question.');
     const slots=Object.fromEntries(Object.entries(paperForm.match?.groups??{}).map(([k,v])=>[k,['paper-bound-term','quantity-observations'].includes(paperForm.form.id)?termKey(v):textKey(v)]));
     query=bindQuestionTemplate(paperForm.form.query,slots) as unknown as ComposableGraphQuery;
     if(request.scope)query.scope=request.scope;
     explanation=paperForm.form.explanation;
    }else{
     const meaning=questionMeaning(request,this.policy,records,(this.deps.now??(()=>new Date()))());resolutions.push(...meaning.resolutions);
     const template=this.policy.templates.find(t=>new RegExp(t.pattern,'iu').test(meaning.text));
     if(template)query=bindQuestionTemplate(template.query,meaning.slots) as unknown as ComposableGraphQuery;
     else{
      if(!this.model)throw new QuestionRefusal('unsupported','unsupported-form','This combination is not in the offline question grammar. Refine the question or use a structured query.');
      deterministic=false;let proposal:ComposableGraphQuery|undefined,diagnostics:unknown;
      const selected=new Set([...(request.selectedRecordIds??[]),...meaning.allowedIds]),context=records.filter(r=>selected.has(r.recordId)).slice(0,this.policy.limits.maxContextRecords).map(r=>({id:r.recordId,kind:r.kind,title:r.title}));
      for(let attempt=0;attempt<this.policy.limits.maxModelCalls;attempt++){
       check();const model=this.model;if(!model)throw new QuestionRefusal('unavailable','model-unavailable','The configured planner is unavailable.');
       const envelope={question:meaning.text,scope:request.scope??null,context,sources:request.sources??[],resolutions,obligations:meaning.obligations,catalog,admission:queries.admission(scope),...(diagnostics?{technicalRepair:diagnostics}:{})};
       const prompt=JSON.stringify(envelope);if(Buffer.byteLength(prompt)>this.policy.limits.maxModelBytes)throw new QuestionRefusal('unavailable','context-budget','The authorized planning context exceeds its byte budget. Narrow the selection or use a structured query.');
       let response:Awaited<ReturnType<InferenceClient['complete']>>;
       try{response=await this.bounded(model.client.complete({model:model.model,messages:jobMessages(this.policy.instructions, prompt),tool_choice:'none',response_format:{type:'json_object'},temperature:0,max_tokens:this.policy.limits.maxOutputTokens,enableThinking:false}),Math.max(1,deadline-Date.now()),signal);}catch{if(signal?.aborted)throw new QuestionRefusal('unavailable','cancelled','The question was cancelled.');throw new QuestionRefusal('unavailable',Date.now()>=deadline?'planning-budget':'model-unavailable','The configured planner did not finish. No broader query was substituted.');}
       check();const text=response.choices[0]?.message.content;
       try{
        if(!text||Buffer.byteLength(text)>this.policy.limits.maxModelBytes)throw new Error('Model response is missing or exceeds its byte budget.');
        const value=JSON.parse(text);
        if(!validator.validate(value,SCHEMA+'#/$defs/modelResponse').valid)throw new Error('Use the installed model response and query grammar.');
        if(value.status==='unsupported')throw new QuestionRefusal('unsupported','unsupported-form','That meaning is outside the currently supported query language.');
        proposal=value.query;if(request.scope)proposal!.scope=request.scope;
        compileComposable(proposal,catalog,validator);break;
       }catch(error){if(error instanceof QuestionRefusal)throw error;diagnostics=error instanceof ComposableError?error.result():{error:'invalid-query',message:error instanceof Error?error.message:'Invalid query JSON.'};proposal=undefined;}
      }
      if(!proposal)throw new QuestionRefusal('unavailable','technical-repair-exhausted','The planner could not produce a valid query within its repair budget. No partial interpretation was executed.');query=proposal;
     }
     if(request.scope){if(query.scope&&contentHash(query.scope)!==contentHash(request.scope))throw new QuestionRefusal('unsupported','meaning-not-preserved','The proposed query changed the requested scope.');query.scope=request.scope;}
     compileComposable(query,catalog,validator);assertQuestionFidelity(query,meaning,request);
    }
    compileComposable(query,catalog,validator);queries.admit(query,scope);await assertCurrent();
    const value:QuestionResult={...base,status:'ready',query,explain:explanation??explainQuery(query),deterministic};
    if(request.execute!==false)value.result=await queries.execute(query,scope,signal);
    await assertCurrent();const result=await finish(value);await assertCurrent();return result;
   }catch(error){
    let refusal=error instanceof QuestionRefusal?error:new QuestionRefusal('unavailable',error instanceof ComposableError?error.code:'planning-unavailable','The question could not be planned safely; no broader query was substituted.');
    // A refusal or clarification can also contain resolved source identities.
    // Recheck that boundary before returning it, just as for successful rows.
    try{await assertCurrent?.();}catch(current){refusal=current instanceof QuestionRefusal?current:new QuestionRefusal('unavailable','source-unavailable','The accessible sources are unavailable.');}
    return finish({...base,resolutions:refusal.status==='unavailable'?[]:resolutions,status:refusal.status,reason:refusal.reason,message:refusal.message,...(refusal.choices?{choices:refusal.choices}:{})});
   }
  });
 }
 private async bounded<T>(work:Promise<T>,ms:number,signal?:AbortSignal):Promise<T>{
  let timer:ReturnType<typeof setTimeout>|undefined;let abort:(()=>void)|undefined;
  try{return await Promise.race([work,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error('Planning deadline exceeded.')),ms);abort=()=>reject(new Error('Planning cancelled.'));if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});})]);}
  finally{if(timer)clearTimeout(timer);if(abort)signal?.removeEventListener('abort',abort);}
 }
}
