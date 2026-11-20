import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import type {AppContext} from '../server.js';
import {object,contentHash,token,RecordRevisionService,type RevisionRef} from '../revisions/RecordRevisionService.js';
import {readRunProtocolView} from './RunProtocolView.js';
import {StepGraphCompiler} from './StepGraphCompiler.js';
export interface InspectionGraph {id:string;scopeKey:string;stepId:string;sourceId:string;revisionRef:RevisionRef;sourceEventIds:string[];labwareIds:string[];events:Record<string,unknown>[];labwares:Record<string,unknown>[]}
export interface InspectionStep {stepId:string;status:string;diagnostics:string[];graph?:InspectionGraph}
export interface ProtocolInspection {runId:string;protocolId:string;revision:string;scopeKey:string;steps:InspectionStep[]}
const policy=()=>parse(readFileSync(new URL('../../../config/drafting/protocol-inspection.yaml',import.meta.url),'utf8')) as {schema:string;graphSchema:string;eventSchema:string;sourceKinds:string[];labwareIdPaths:string[];modeField:string;documentationMode:string;requireGraphRevision:boolean;requireMethodRevision:boolean;statuses:Record<string,string>;messages:Record<string,string>};

/** Read only: exact method selection, immutable graph integrity and existing
 * compiler/validator authorities. No materialization, captures or engine runs. */
export async function readRunProtocolInspection(ctx:AppContext,actor:string,runId:string,protocolId:string,methodView?:Awaited<ReturnType<typeof readRunProtocolView>>):Promise<ProtocolInspection>{
 const config=policy(),view=methodView??await readRunProtocolView(ctx,actor,runId,protocolId),protocol=object(view.protocol.payload),steps=protocol.steps as Record<string,unknown>[];
 const revision=view.revisionRef?.id??token(view.localProtocol??view.protocol)??contentHash(protocol);
 const scopeKey='INS-'+contentHash([runId,protocolId,revision,protocol,view.bindings]);
 if(new Set(steps.map(step=>step.stepId)).size!==steps.length)throw new Error('Protocol steps need unique stable identities before inspection.');
 const revisions=new RecordRevisionService(ctx.store),results:InspectionStep[]=[];
 for(const step of steps){
  const stepId=String(step.stepId),fail=(key:string,status='blocked'):InspectionStep=>({stepId,status:config.statuses[status]!,diagnostics:[config.messages[key]!]});
  if(view.localMethod?.requiresReview){results.push(fail('compatibility'));continue}
  const ref=object(step.subGraphRef),documentation=step[config.modeField]===config.documentationMode;
  if(documentation){results.push(ref.id?fail('documentationConflict'):{stepId,status:config.statuses.documentation!,diagnostics:[]});continue}
  if(config.requireMethodRevision&&!view.revisionRef?.id){results.push(fail('methodUnpinned'));continue}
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
   const compiled=new StepGraphCompiler().compileStepToGraph({stepId,kind:String(step.kind),events:sourceEvents,labwares},object(view.bindings),{strict:true});
   const events=compiled.graph.events.map((event,index)=>{const {stepId:_membership,...canonical}=event;const scoped:Record<string,unknown>={...canonical,eventId:'IEV-'+contentHash([scopeKey,stepId,sourceEventIds[index]])};const validation=ctx.validator.validate(scoped,config.eventSchema);if(!validation.valid)throw new Error('The bound realization is invalid: '+JSON.stringify(validation.errors));return scoped});
   const labwareIds=[...new Set(events.flatMap(event=>config.labwareIdPaths.map(path=>path.split('.').reduce<unknown>((value,key)=>object(value)[key],event.details)).filter((id):id is string=>typeof id==='string')))];
   results.push({stepId,status:config.statuses.ready!,diagnostics:[],graph:{id:'IGR-'+contentHash([scopeKey,stepId,pin]),scopeKey,stepId,sourceId:head.recordId,revisionRef:pin,sourceEventIds,labwareIds,events,labwares}});
  }catch(error){results.push({stepId,status:config.statuses.blocked!,diagnostics:[(error as Error).message]})}
 }
 const response={runId,protocolId,revision,scopeKey,steps:results};const valid=ctx.validator.validate(response,config.schema+'#/$defs/response');if(!valid.valid)throw new Error('Invalid inspection projection: '+JSON.stringify(valid.errors));return response;
}
