import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import type {AppContext} from '../server.js';
import {object,contentHash,token,RecordRevisionService,type RevisionRef} from '../revisions/RecordRevisionService.js';
import {readRunProtocolView} from './RunProtocolView.js';
import {StepGraphCompiler} from './StepGraphCompiler.js';
import {readPublishedMethod,readLibraryRecord,libraryPolicy} from './ProtocolLibrary.js';
import {libraryBindingContext,bindLibraryGraph,placeholderRoleIds} from './ProtocolInstantiation.js';
export interface InspectionGraph {id:string;scopeKey:string;stepId:string;sourceId:string;revisionRef:RevisionRef;sourceEventIds:string[];labwareIds:string[];events:Record<string,unknown>[];labwares:Record<string,unknown>[];planGraphId?:string;planEventIds?:string[]}
export interface InspectionStep {stepId:string;status:string;diagnostics:string[];graph?:InspectionGraph}
export interface ProtocolInspection {runId:string;protocolId:string;revision:string;scopeKey:string;steps:InspectionStep[];attributedPlanEventIds?:string[]}
export const protocolInspectionPolicy=()=>parse(readFileSync(new URL('../../../config/drafting/protocol-inspection.yaml',import.meta.url),'utf8')) as {schema:string;graphSchema:string;eventSchema:string;sourceKinds:string[];labwareIdPaths:string[];modeField:string;documentationMode:string;requireGraphRevision:boolean;requireMethodRevision:boolean;statuses:Record<string,string>;messages:Record<string,string>};

/** Read only: exact method selection, immutable graph integrity and existing
 * compiler/validator authorities. No materialization, captures or engine runs. */
export async function readRunProtocolInspection(ctx:AppContext,actor:string,runId:string,protocolId:string,methodView?:Awaited<ReturnType<typeof readRunProtocolView>>):Promise<ProtocolInspection>{
 const config=protocolInspectionPolicy(),view=methodView??await readRunProtocolView(ctx,actor,runId,protocolId),protocol=object(view.protocol.payload),steps=protocol.steps as Record<string,unknown>[];
 const revision=view.revisionRef?.id??token(view.localProtocol??view.protocol)??contentHash(protocol);
 let instance:Record<string,unknown>|undefined,runGraph:Record<string,unknown>|undefined,planGraphId:string|undefined,bindingContext:Record<string,unknown>|undefined,attributedPlanEventIds:string[]|undefined;
 const published=!!object(view.localProtocol?.payload).publication;
 if(published&&view.revisionRef){
  const publishedMethod=await readPublishedMethod(ctx,actor,protocolId,view.revisionRef);
  const run=await readLibraryRecord(ctx,actor,runId),id=object(run.payload).methodEventGraphId;
  if(typeof id==='string'){
   const graph=await readLibraryRecord(ctx,actor,id);runGraph=object(graph.payload);planGraphId=id;
   const instances=(runGraph.methodInstances??[]) as Record<string,unknown>[];
   instance=instances.find(item=>object(item.method).id===protocolId&&object(object(item.method).revisionRef).id===view.revisionRef!.id);
   attributedPlanEventIds=instances.flatMap(item=>(item.steps as Array<{eventIds:string[]}>).flatMap(step=>step.eventIds));
   // Inspection uses the SAME binding contract instantiation used: only roles
   // the published graphs reference as {{category.role}} placeholders need a
   // run binding; a declared role whose events carry a pinned concrete
   // reference is part of the method's identity (run-20), not a per-run
   // binding. Demanding every declared role here 409'd protocol-view with
   // UNBOUND_ROLE on a method instantiation had already accepted, leaving the
   // run rail claiming "No protocol attached" against an attached method
   // (independent review round 1, Principle 14).
   if(instance)bindingContext=(await libraryBindingContext(ctx,actor,protocol,runGraph,object(instance.bindings),object(instance.parameters),false,placeholderRoleIds(publishedMethod.graphs,Object.keys(libraryPolicy().resources)))).context;
  }
 }
 const scopeKey='INS-'+contentHash([runId,protocolId,revision,protocol,view.bindings,instance??null]);
 if(new Set(steps.map(step=>step.stepId)).size!==steps.length)throw new Error('Protocol steps need unique stable identities before inspection.');
 const revisions=new RecordRevisionService(ctx.store),results:InspectionStep[]=[];
 for(const step of steps){
  const stepId=String(step.stepId),fail=(key:string,status='blocked'):InspectionStep=>({stepId,status:config.statuses[status]!,diagnostics:[config.messages[key]!]});
  if(view.localMethod?.requiresReview){results.push(fail('compatibility'));continue}
  const ref=object(step.subGraphRef),documentation=step[config.modeField]===config.documentationMode;
  if(documentation){results.push(ref.id?fail('documentationConflict'):{stepId,status:config.statuses.documentation!,diagnostics:[]});continue}
  if(config.requireMethodRevision&&!view.revisionRef?.id){results.push(fail('methodUnpinned'));continue}
  if(published&&!instance){results.push(fail('libraryUnbound'));continue}
  if(!ref.id){results.push(fail('missing','missing'));continue}
  if(!config.sourceKinds.includes(String(ref.type))){results.push(fail('unsupported'));continue}
  const pin=ref.revisionRef as RevisionRef|undefined;
  if(config.requireGraphRevision&&!pin?.id){results.push(fail('unpinned'));continue}
  try{
   const head=await ctx.store.get(String(ref.id));if(!head||!await ctx.authorizationService.canAccess(actor,'read',head))throw new Error(config.messages.unavailable);
   if(!pin)throw new Error(config.messages.unpinned);
   const record=await revisions.read(pin,head.recordId);if(!await ctx.authorizationService.canAccess(actor,'read',record))throw new Error(config.messages.unavailable);
   const payload=record.payload.snapshot;
   if(!config.sourceKinds.includes(String(payload.kind)))throw new Error(config.messages.unsupported);
   const valid=ctx.validator.validate(payload,config.graphSchema);if(!valid.valid)throw new Error('The pinned graph is invalid: '+JSON.stringify(valid.errors));
   const sourceEvents=payload.events as Record<string,unknown>[],labwares=payload.labwares as Record<string,unknown>[];
   if(!sourceEvents.length){results.push(fail('empty'));continue}
   const sourceEventIds=sourceEvents.map(event=>String(event.eventId));if(new Set(sourceEventIds).size!==sourceEventIds.length)throw new Error('A step graph contains duplicate event identities.');
   if(payload.roleTemplate&&!bindingContext)throw new Error(config.messages.libraryUnbound);
   const compiledEvents=payload.roleTemplate?bindLibraryGraph(ctx,stepId,payload,bindingContext!):new StepGraphCompiler().compileStepToGraph({stepId,kind:String(step.kind),events:sourceEvents,labwares},object(view.bindings),{strict:true}).graph.events;
   const events=compiledEvents.map((event,index)=>{const {stepId:_membership,...canonical}=event;const scoped:Record<string,unknown>={...canonical,...(instance?{stepId}:{}),eventId:instance?libraryPolicy().eventPrefix+contentHash([instance.instanceId,stepId,sourceEventIds[index]]).slice(0,32):'IEV-'+contentHash([scopeKey,stepId,sourceEventIds[index]])};const validation=ctx.validator.validate(scoped,config.eventSchema);if(!validation.valid)throw new Error('The bound realization is invalid: '+JSON.stringify(validation.errors));return scoped});
   const labwareIds=[...new Set(events.flatMap(event=>config.labwareIdPaths.map(path=>path.split('.').reduce<unknown>((value,key)=>object(value)[key],event.details)).filter((id):id is string=>typeof id==='string')))];
   const membership=instance?(instance.steps as Array<{stepId:string;eventIds:string[]}>).find(step=>step.stepId===stepId):undefined;
   if(instance&&(!membership||contentHash(membership.eventIds)!==contentHash(events.map(event=>event.eventId))))throw new Error('The committed method correspondence no longer matches its pinned graphs.');
   results.push({stepId,status:config.statuses.ready!,diagnostics:[],graph:{id:'IGR-'+contentHash([scopeKey,stepId,pin]),scopeKey,stepId,sourceId:head.recordId,revisionRef:pin,sourceEventIds,labwareIds,events,labwares,...(membership&&planGraphId?{planGraphId,planEventIds:membership.eventIds}:{})}});
  }catch(error){results.push({stepId,status:config.statuses.blocked!,diagnostics:[(error as Error).message]})}
 }
 const response={runId,protocolId,revision,scopeKey,steps:results,...(attributedPlanEventIds?{attributedPlanEventIds}:{})};const valid=ctx.validator.validate(response,config.schema+'#/$defs/response');if(!valid.valid)throw new Error('Invalid inspection projection: '+JSON.stringify(valid.errors));return response;
}
