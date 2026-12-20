import type {AppContext} from '../server.js';
import {object,contentHash,token,RecordRevisionService,revisionRef,type RevisionRef} from '../revisions/RecordRevisionService.js';
import {applyOps,type ProtocolEditOp} from './ProtocolEditCore.js';
import {effectiveLocalMethod} from './LocalMethod.js';
import {stageLocalMethod} from './LocalMethodSave.js';
import {readProtocolMethod} from './RunProtocolView.js';
/** Native authoring of a local method from an existing source or local version.
 * This uses the same staging/review and effective view as PDF workbench saves. */
export async function stageLocalMethodIntent(ctx:AppContext,actor:string,intent:Record<string,unknown>,now:()=>string,options?:{skipEffectiveRead?:boolean}){
 const valid=ctx.validator.validate(intent,'https://computable-lab.com/schema/computable-lab/workflow/local-method-intent.schema.yaml');if(!valid.valid)throw new Error('Local method intent: '+JSON.stringify(valid.errors));
 const read=async(id:string)=>{const record=await ctx.store.get(id);if(!record||!await ctx.authorizationService.canAccess(actor,'read',record))throw new Error('The source method is unavailable.');return record};
 const revisions=new RecordRevisionService(ctx.store,now),head=await read(String(intent.sourceId));
 if(intent.sourceToken&&token(head)!==intent.sourceToken)throw new Error('The source method changed. Reload and review it again.');
 let source=head,pin=intent.sourceRevisionRef as RevisionRef|undefined;
 if(pin&&object(head.payload).kind==='local-protocol')throw new Error('Fork the current local method head; earlier run pins remain unchanged.');
 if(pin){const revision=await revisions.read(pin,head.recordId);if(!await ctx.authorizationService.canAccess(actor,'read',revision))throw new Error('Source revision access denied.');source={...head,payload:revision.payload.snapshot}}
 const local=object(source.payload).kind==='local-protocol'?source:undefined;
 const review={...object(intent.review),...(local?{supersedesId:local.recordId}:{})};
 let branchResolution=intent.branchResolution as unknown[]|undefined,working:Record<string,unknown>;
 if(local){
  const parent=object(object(local.payload).inherits_from);pin=parent.revisionRef as RevisionRef|undefined;
  if(!pin?.id)throw new Error('This legacy local method needs a reviewed source pin before a new method can be derived.');
  const parentHead=await read(String(parent.id)),revision=await revisions.read(pin,parentHead.recordId);if(!await ctx.authorizationService.canAccess(actor,'read',revision))throw new Error('Source revision access denied.');source={...parentHead,payload:revision.payload.snapshot};
  // Replay structural edits without baking previous material substitutions into
  // the step body. The new review explicitly retains or changes those bindings.
  branchResolution=object(local.payload).branch_resolution as unknown[]|undefined;
  working=effectiveLocalMethod(object(source.payload),{...object(local.payload),overrides:{...object(object(local.payload).overrides),substitutions:[]}}).protocol;
 }else{
  if(object(source.payload).kind!=='protocol')throw new Error('Choose a source protocol or saved local method.');
  if(Array.isArray(object(source.payload).branch_axes)&&(object(source.payload).branch_axes as unknown[]).length&&!branchResolution?.length)throw new Error('Resolve the source branches before applying local edits.');
  working=effectiveLocalMethod(object(source.payload),{title:object(source.payload).title,branch_resolution:branchResolution,overrides:{}}).protocol;
 }
 const baseline=effectiveLocalMethod(object(source.payload),{title:object(source.payload).title,branch_resolution:branchResolution,overrides:{}}).protocol;
 delete baseline.branch_axes;delete working.branch_axes;
 pin??=revisionRef((await revisions.capture(source,actor,'derivation')).recordId);
 let index=0;working=applyOps(working,intent.edits as ProtocolEditOp[],{mint:()=>`step-${contentHash([actor,pin,intent,index++]).slice(0,24)}`});
 const result=await stageLocalMethod(ctx,actor,{sourceId:source.recordId,sourceRevision:pin,source:baseline,working,review,runId:String(intent.runId),...(branchResolution?{branchResolution}:{})},now);
 // In-transaction callers (e.g. the step-realization commit) read the new
 // version's effective view in a LATER request: a just-created revision is not
 // yet in the committed ACL snapshot, so the convenience read here would fail
 // on access even though the write itself succeeded.
 const method=options?.skipEffectiveRead?undefined:await readProtocolMethod(ctx,actor,result.localProtocolId,result.localProtocolRevisionRef);
 return {...result,procedureId:source.recordId,procedureRevisionRef:pin,procedureTitle:object(source.payload).title,runId:String(intent.runId),...(method?{effective:method}:{})};
}
