import {contentHash} from '../revisions/RecordRevisionService.js';
import {withReadBudget,checkReadBudget} from '../security/ReadBudget.js';
import type {ResolvedCitationReference} from '../retrieval/types.js';
import type {ActionProvenanceService} from './ActionProvenanceService.js';
import type {CapturedRequest,WorkingHistoryRequest,WorkingHistory} from './types.js';
export type {WorkingHistoryRequest,WorkingHistory} from './types.js';
import {sourceToolPolicy} from '../retrieval/SourceTools.js';
import {loadPassagePolicy} from '../retrieval/policy.js';
import type {BindingProof,QueryCapture} from '../graph-query/composableTypes.js';
import {retrievalAdmission} from '../retrieval/SourceRollout.js';
import type {QuestionCapture} from '../graph-query/questionTypes.js';

const SCHEMA='https://computable-lab.com/schema/computable-lab/query/working-history.schema.yaml';
/** Read only the actor-owned binding. Journal identities are not published record revisions. */
export async function workingHistory(service:ActionProvenanceService,actor:string,query:WorkingHistoryRequest):Promise<WorkingHistory>{
 if(!service.ctx.validator.validate(query,SCHEMA+'#/$defs/request').valid)throw Object.assign(new Error('Invalid working history request.'),{status:400});
 return withReadBudget(loadPassagePolicy(service.ctx.validator).budgets.maxQueryMs,async()=>{
  const result:WorkingHistory={storage:'actor-private-journal',completeness:'complete',gaps:[],actions:[]};
  const missing=()=>{result.completeness='partial';result.gaps=['Some working history is unavailable. Missing links cannot be reconstructed.'];};
  const target=query.target,key=target.kind==='task'?'task/'+target.conversationId+'/'+target.taskId:target.kind==='record'?'record/'+target.id:undefined;
  const binding=key?await service.journal.read<{actor:string;actionIds?:string[]}>(actor,'bindings',contentHash(key),'binding'):null;
  if(binding&&binding.actor!==actor)throw new Error('Working history is unavailable.');
  const ids=target.kind==='action'?[target.id]:binding?.actionIds??[],context=contentHash({actor,target,ids});
  let offset=0;
  if(query.cursor){try{const c=JSON.parse(Buffer.from(query.cursor,'base64url').toString());if(c.context!==context||!Number.isSafeInteger(c.offset)||c.offset<0)throw new Error();offset=c.offset;}catch{throw Object.assign(new Error('Working history changed; reopen history.'),{status:400});}}
  const page=[...ids].reverse().slice(offset,offset+service.policy.budgets.maxJournalBatchEntries);
  const view=service.ctx.sourceReads?await service.ctx.sourceReads.view({userId:actor}):null;
  const readableProof=async(proof:BindingProof)=>{
   const source=proof.source;
   if(source.kind==='historical-capture')return Boolean(await service.ctx.sourceRetrieval?.historical?.canReadLocator(source,view??undefined));
   if(source.kind==='record')return Boolean(view?.ids.has(source.ref.id)&&view.ids.has(source.ref.revisionRef.id));
   if(source.kind==='record-commit')return Boolean(view?.ids.has(source.recordId));
   if(source.ownerId!==actor)return false;
   if(source.group==='history-projections'&&!retrievalAdmission({appConfig:service.ctx.sourceRetrieval?.configuration()}).historicalReaderEnabled)return false;
   const definitions={sources:'source',actions:'action',requests:'request','history-projections':'historicalProjection'};
   const retained=await service.journal.read<any>(actor,source.group,source.entryId,definitions[source.group]);
   return Boolean(retained&&contentHash(retained)===source.integrityHash&&(source.group!=='sources'||view?.ids.has(retained.recordId))&&(source.group!=='history-projections'||!retained.source.recordId||view?.ids.has(retained.source.recordId)));
  };
  let bytes=0,consumed=0;
  for(const id of page){
   checkReadBudget();
   const state=await service.journal.read<{actor:string;id:string;requestIds:string[];operation:{component:string;id:string};events:Array<{action:string;occurredAt:string;data:{execution?:{kind:string};failure?:{code:string}}}>;retrievals?:ResolvedCitationReference[];queries?:QueryCapture[];plans?:QuestionCapture[]}>(actor,'actions',id,'action');
   if(!state||state.actor!==actor){missing();consumed++;continue;}
   const requests:CapturedRequest[]=[];
   if(state.requestIds.length>service.policy.budgets.maxJournalBatchEntries)missing();
   let requestBytes=0;
   for(const requestId of state.requestIds.slice(0,service.policy.budgets.maxJournalBatchEntries)){
    checkReadBudget();
    try{const request=await service.readRequest(actor,requestId);requestBytes+=Buffer.byteLength(JSON.stringify(request));if(requestBytes>sourceToolPolicy.maxResultBytes/4){missing();break;}requests.push(request);}catch{missing();}
   }
   const retrievals:ResolvedCitationReference[]=[];
   for(const ref of state.retrievals??[]){const l=ref.locator;if(l.kind==='historical-capture'){if(await service.ctx.sourceRetrieval?.historical?.canReadLocator(l,view??undefined))retrievals.push(ref);else missing();}else{const id=l.kind==='record'?l.ref.id:l.recordId;const allowed=view?.ids.has(id)&&(l.kind!=='record'||view.ids.has(l.ref.revisionRef.id));if(allowed)retrievals.push(ref);else missing();}}
   const queries:QueryCapture[]=[];
   for(const captured of state.queries??[]){let allowed=true;for(const proof of captured.proofs){checkReadBudget();try{if(!await readableProof(proof)){allowed=false;break;}}catch{allowed=false;break;}}if(allowed)queries.push(captured);else missing();}
   const plans=(state.plans??[]).filter(plan=>{
    const allowed=queries.length===(state.queries?.length??0)&&plan.resolutions.every(r=>!r.id||view?.ids.has(r.id))&&(!('choices' in plan)||plan.choices?.every(c=>view?.ids.has(c.id)));if(!allowed)missing();return allowed;
   });
   const action={actionId:state.id,initiatingRequestId:state.requestIds[0]!,operation:state.operation,requests,events:state.events.map(e=>({action:e.action,occurredAt:e.occurredAt,...(e.data.execution?{executionKind:e.data.execution.kind}:{}),...(e.data.failure?{failureCode:e.data.failure.code}:{})})),retrievals,...(state.queries?{queries}:{}),...(state.plans?{plans}:{})};
   bytes+=Buffer.byteLength(JSON.stringify(action));
   if(bytes>sourceToolPolicy.maxResultBytes/2){missing();if(!result.actions.length)consumed++;break;}
   result.actions.push(action);consumed++;
  }
  if(offset+consumed<ids.length)result.nextCursor=Buffer.from(JSON.stringify({context,offset:offset+consumed})).toString('base64url');
  if(!ids.length)missing();
  if(view){const fresh=await service.ctx.sourceReads!.view({userId:actor});if(contentHash([...view.ids].sort())!==contentHash([...fresh.ids].sort()))throw new Error('Source access changed during this read.');}
  checkReadBudget();
  if(!service.ctx.validator.validate(result,SCHEMA+'#/$defs/result').valid)throw new Error('Working history is unavailable.');
  return result;
 });
}
