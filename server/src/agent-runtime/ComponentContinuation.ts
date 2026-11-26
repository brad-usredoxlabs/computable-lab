import type {AppContext} from '../server.js';
import type {InteractionAdapter} from './InteractionAdapters.js';
import type {ComponentCatalogue} from './ComponentCatalogue.js';
import type {ReviewReference,RuntimeAction,RuntimeTask} from './types.js';
import {contentHash,object,token} from '../revisions/RecordRevisionService.js';
import type {AclSnapshot} from '../security/AuthorizationService.js';

export const CONTINUATION_SCHEMA='https://computable-lab.com/schema/computable-lab/workflow/component-continuation.schema.yaml';
export type ReadinessStatus='ready'|'missing'|'stale'|'forbidden'|'incompatible'|'unavailable'|'not-evaluated';
export interface ContinuationSource {recordId:string;revision:string}
export interface ContinuationDeclaration {
 version:1;
 outputs:Record<string,{schema:string;acceptedPaths:string[]}>;
 destinations:Array<{id:string;component:string;title:string;bindings:Record<string,string>}>;
 entry:{requiredInputs:string[]};
 terminalReason?:string;
}
export interface ContinuationNativeOwner {
 verifyReusableOutput?(port:string,value:unknown,receipt:ReviewReference,inspection?:{acl:AclSnapshot}):Promise<{sources:ContinuationSource[]}>;
 inspectEntry?(inputs:Record<string,unknown>,inspection?:{acl:AclSnapshot;action?:RuntimeAction}):Promise<{sources:ContinuationSource[]}>;
 prepareTransitionEntry?(request:{inputs:Record<string,unknown>;source:RuntimeAction;task:RuntimeTask;conversationId:string}):Promise<{input:Record<string,unknown>;workingValues:Record<string,unknown>}>;
}
export class ComponentReadinessError extends Error {
 constructor(public readonly status:Exclude<ReadinessStatus,'ready'|'not-evaluated'>,message:string,public readonly recovery:string){super(message)}
}
const recoveries={missing:'Complete or select the missing saved output.',stale:'Review the changed source and select an accepted version.',forbidden:'Restore source access before continuing.',incompatible:'Review the source and destination requirements.',unavailable:'Restore the declared component or native inspection owner.'};
function failure(error:unknown){
 return error instanceof ComponentReadinessError?{status:error.status,diagnostic:error.message,recovery:error.recovery}:{status:'unavailable' as const,diagnostic:'Native source verification is unavailable.',recovery:recoveries.unavailable};
}
export async function readContinuationSource(ctx:Pick<AppContext,'store'|'authorizationService'>,actor:string,recordId:string,revision?:string,acl?:AclSnapshot){
 const record=await ctx.store.get(recordId);
 if(!record)throw new ComponentReadinessError('missing','A saved continuation source is unavailable.',recoveries.missing);
 if(!await ctx.authorizationService.canAccess(actor,'read',record,acl))throw new ComponentReadinessError('forbidden','Continuation source access denied.',recoveries.forbidden);
 if(!token(record)||revision&&token(record)!==revision)throw new ComponentReadinessError('stale','A continuation source changed.',recoveries.stale);
 return record;
}
function at(value:unknown,path:string):unknown{
 let current=value;for(const key of path.split('.')){if(!Object.hasOwn(object(current),key))return undefined;current=object(current)[key]}return current;
}
export interface ReusableOutput {
 schema:string;status:ReadinessStatus;value?:unknown;receipt?:ReviewReference;sources?:ContinuationSource[];diagnostic?:string;recovery?:string;
}
export interface ComponentLifecycle {
 version:1;contractHash:string|null;pendingReview:ReviewReference|null;
 acceptedOutputs:Record<string,ReusableOutput>;
 completion:{status:'available'|'unavailable'|'not-declared';meaning:string};
 execution:unknown;
 position:{taskId:string;taskStatus:RuntimeTask['status'];activeTaskId:string|null;activeActionId:string|null;sourceActionId:string;sourceActionStatus:RuntimeAction['status'];viewedActionId:null};
 destinations:Array<{id:string;component:string;title:string;installed:boolean;status:ReadinessStatus;inputs:Record<string,unknown>;diagnostic?:string;recovery?:string;executionAuthorized:false;transitionSupported:boolean;evidenceHash:string;sources:ContinuationSource[]}>;
}
/** Read native receipts and declared ports only. This never starts an owner,
 * repairs a receipt, captures a revision, changes a task, or runs science. */
export async function inspectComponentContinuation(args:{
 ctx:AppContext;actor:string;conversationId:string;task:RuntimeTask;action:RuntimeAction;
 spec:InteractionAdapter;catalogue:Pick<ComponentCatalogue,'components'>;owner:ContinuationNativeOwner;
 activePosition?:{taskId:string|null;actionId:string|null};
 destinationOwner:(component:string)=>ContinuationNativeOwner|undefined;
}):Promise<ComponentLifecycle>{
 const {ctx,actor,conversationId,task,action,spec,catalogue,owner,destinationOwner}=args,declaration=spec.discovery?.continuation;
 const acl=declaration?await ctx.authorizationService.buildAclSnapshot():undefined;
 const acceptedOutputs:Record<string,ReusableOutput>={};
 const receipts=[...((Array.isArray(action.workingValues.receipts)?action.workingValues.receipts:[]) as unknown[]),action.workingValues.lastAccepted,...(action.result?.kind==='accepted-draft'?[{review:action.result.review}]:[])].filter(Boolean).reverse();
 const candidates=[...new Map(receipts.map(value=>{const review=object(value).review;return [contentHash(review),review]})).values()];
 for(const [port,output]of Object.entries(declaration?.outputs??{})){
  let found:ReusableOutput={schema:output.schema,status:'missing',diagnostic:'No accepted native receipt provides this output.',recovery:recoveries.missing};
  for(const raw of candidates){
   const shape=ctx.validator.validate(raw,'https://computable-lab.com/schema/computable-lab/workflow/agent-task-runtime.schema.yaml#/$defs/review');
   if(!shape.valid){found={schema:output.schema,...failure(new ComponentReadinessError('incompatible','The accepted-output receipt reference is invalid.',recoveries.incompatible))};break}
   const review=raw as ReviewReference;
   try{
    const record=await readContinuationSource(ctx,actor,review.draftId,undefined,acl),receipt=object(record.payload),compiled=object(receipt.compiled),input=object(receipt.input),taskOwner=object(input.taskOwner);
    // All candidates are native task receipts. Do not trust copied workingValues.result.
    if(receipt.kind!=='form-draft'||receipt.actor!==actor||receipt.status!=='accepted'||receipt.revision!==review.revision||compiled.reviewHash!==review.reviewHash||input.adapter!==spec.nativeReviewAdapter||taskOwner.conversationId!==conversationId||taskOwner.taskId!==task.taskId)throw new ComponentReadinessError('incompatible','The saved output has no matching accepted native task receipt.',recoveries.incompatible);
    const values=output.acceptedPaths.map(path=>at({accepted:compiled.result},path)).filter(value=>value!==undefined);
    if(!values.length)continue;
    if(new Set(values.map(contentHash)).size!==1||!ctx.validator.validate(values[0],output.schema).valid)throw new ComponentReadinessError('incompatible','The accepted output does not satisfy its declared port.',recoveries.incompatible);
    if(!owner.verifyReusableOutput)throw new ComponentReadinessError('unavailable','The native output verifier is unavailable.',recoveries.unavailable);
    const verified=await owner.verifyReusableOutput(port,values[0],review,{acl:acl!}),sources=[{recordId:record.recordId,revision:token(record)!},...verified.sources];
    for(const source of sources)await readContinuationSource(ctx,actor,source.recordId,source.revision,acl);
    found={schema:output.schema,status:'ready',value:values[0],receipt:review,sources};
   }catch(error){found={schema:output.schema,...failure(error)}}
   // Never silently fall back to an older output after the newest candidate fails verification.
   break;
  }
  acceptedOutputs[port]=found;
 }
 const destinations:ComponentLifecycle['destinations']=[];
 for(const transition of declaration?.destinations??[]){
  const destination=catalogue.components.find(c=>c.id===transition.component),installed=destination?.availability.installed===true,inputs:Record<string,unknown>={};
  let problem:ReturnType<typeof failure>|undefined;
  for(const [input,port]of Object.entries(transition.bindings)){
   const output=acceptedOutputs[port],target=destination?.contract?.inputs?.[input];
   if(output?.status!=='ready')problem??={status:output?.status??'missing',diagnostic:output?.diagnostic??'A required source output is missing.',recovery:output?.recovery??recoveries.missing} as ReturnType<typeof failure>;
   else if(!target||target.schema!==output.schema||!ctx.validator.validate(output.value,target.schema).valid)problem??=failure(new ComponentReadinessError('incompatible','The destination input does not match the accepted output port.',recoveries.incompatible));
   else inputs[input]=output.value;
  }
  for(const input of destination?.contract?.continuation?.entry.requiredInputs??[])if(!Object.hasOwn(inputs,input))problem??=failure(new ComponentReadinessError('missing','The destination requires another saved input: '+input,recoveries.missing));
  let sources:ContinuationSource[]=[];
  if(!installed)problem=failure(new ComponentReadinessError('unavailable','The declared destination is not installed.',recoveries.unavailable));
  else if(!problem){
   try{
    const native=destinationOwner(transition.component);
    if(!native?.inspectEntry)throw new ComponentReadinessError('unavailable','The destination has no native readiness inspector.',recoveries.unavailable);
    sources=(await native.inspectEntry(inputs,{acl:acl!})).sources;
    for(const source of sources)await readContinuationSource(ctx,actor,source.recordId,source.revision,acl);
   }catch(error){problem=failure(error)}
  }
  const boundSources=[...Object.values(transition.bindings).flatMap(port=>acceptedOutputs[port]?.sources??[]),...sources];
  destinations.push({id:transition.id,component:transition.component,title:transition.title,installed,status:problem?.status??'ready',inputs:problem?{}:inputs,...(problem?{diagnostic:problem.diagnostic,recovery:problem.recovery}:{}),sources:problem?[]:sources,executionAuthorized:false,transitionSupported:installed&&typeof destinationOwner(transition.component)?.prepareTransitionEntry==='function',evidenceHash:contentHash({transition,inputs,outputs:Object.fromEntries(Object.values(transition.bindings).map(port=>[port,acceptedOutputs[port]])),sources:boundSources}),});
 }
 const values=Object.values(acceptedOutputs),consumers=declaration?.destinations.map(d=>{
  const consumer=catalogue.components.find(c=>c.id===d.component);return {id:d.component,version:consumer?.contract?.version,entry:consumer?.contract?.continuation?.entry,inputs:consumer?.contract?.inputs};
 }),schemas=[...Object.values(declaration?.outputs??{}).map(output=>output.schema),...(consumers??[]).flatMap(c=>Object.values(c.inputs??{}).map(input=>input.schema))];
 const result:ComponentLifecycle={
  version:1,
  contractHash:declaration?contentHash({declaration,consumers,schemas:Object.fromEntries([...new Set(schemas)].sort().map(schema=>[schema,ctx.validator.getSchema(schema)?.schema]))}):null,
  pendingReview:['pending','saving','suspended'].includes(action.status)?action.review??null:null,
  acceptedOutputs,
  completion:{status:values.length?values.every(value=>value.status==='ready')?'available':'unavailable':'not-declared',meaning:'Verified reusable outputs are separate from pending proposals and task completion.'},
  execution:action.workingValues.execution??null,
  position:{taskId:task.taskId,taskStatus:task.status,activeTaskId:args.activePosition?args.activePosition.taskId:task.taskId,activeActionId:args.activePosition?args.activePosition.actionId:task.currentActionId??null,sourceActionId:action.actionId,sourceActionStatus:action.status,viewedActionId:null},
  destinations,
 };
 if(!ctx.validator.validate(result,CONTINUATION_SCHEMA+'#/$defs/snapshot').valid)throw new Error('Invalid native component lifecycle snapshot.');
 return result;
}
