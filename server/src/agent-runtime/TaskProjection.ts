import { sharedEditorRoute } from './InteractionAdapters.js';
import { taskFacts } from './TaskFacts.js';
import {journeyDestination,projectJourneyScope} from './JourneyDestination.js';
import {independentAfterIntake} from './compositionTypes.js';
import {createHash} from 'node:crypto';
// RFC 9562 UUID v5, URL namespace; matches the browser's uuid.v5 placement key.
export function placementUuid(value:string){
 const digest=createHash('sha1').update(Buffer.from('6ba7b8119dad11d180b400c04fd430c8','hex')).update(value).digest().subarray(0,16);
 digest[6]=(digest[6]!&15)|80;digest[8]=(digest[8]!&63)|128;
 const hex=digest.toString('hex');return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}
import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import {samePlacementOrigin,type PlacementRecoveryPolicy} from '../run-workspace/placementRecovery.js';
import type {AppContext} from '../server.js';
import {join} from 'node:path';
import type {AgentResult,JourneyCheckpointRef} from '../ai/types.js';
import {PendingIntentStore} from '../ai-threads/PendingIntentStore.js';
import {restoreCheckpoint} from '../compiler/journey/checkpointRestoreCheck.js';
import {object,token} from '../revisions/RecordRevisionService.js';
import {withFileLock} from '../repo/withFileLock.js';
import {loadDefaultSurfacesRegistry} from '../surfaces/surfaces.js';
import {AgentRuntimeError,AgentTaskRuntime} from './AgentTaskRuntime.js';
import {hasNativeTaskProposal,publishChatTurn} from './ChatTaskDelivery.js';
import {verifyInteractionReferences,readComponentDeclaration} from './InteractionAdapters.js';
import type {AgentTaskState} from './types.js';
import {taskJourneyDefinition} from '../journeys/TaskJourneyDefinition.js';
const placementReferencePaths=(parse(readFileSync(new URL('../../../config/drafting/labware-operations.yaml',import.meta.url),'utf8')) as {placementReferencePaths:string[]}).placementReferencePaths;

/** Projection is a controller decision, independent of a page's save callback. */
export function projectAgentTask(ctx:Pick<AppContext,'schemaDir'>,state:AgentTaskState){
 const task=state.tasks.find(task=>task.taskId===state.activeTaskId)??state.tasks.at(-1);
 if(!task)throw new AgentRuntimeError('This conversation has no task.',404);
 const action=task.actions.find(action=>action.actionId===task.currentActionId);
 const latestSaved=task.actions.filter(a=>a.status==='consumed'&&a.continuation).sort((a,b)=>a.updatedAt.localeCompare(b.updatedAt)).at(-1);
 const originRoute=journeyDestination(ctx,state,task);
 let route=originRoute;
 const workspace=object(task.context.workspaceProjection),workspaceSurface=typeof workspace.surfaceId==='string'?loadDefaultSurfacesRegistry(ctx.schemaDir).get(workspace.surfaceId):undefined;
 if(!action&&workspaceSurface){const input=object(workspace.input),pattern=[workspaceSurface.path,...(workspaceSurface.paths??[])].find(path=>[...path.matchAll(/:([A-Za-z0-9_]+)/g)].every(m=>typeof input[m[1]!] ==='string'));if(pattern)route=pattern.replace(/:([A-Za-z0-9_]+)/g,(_match,key:string)=>encodeURIComponent(String(input[key])));}

 if(!action&&task.status==='completed'&&latestSaved?.adapterId){
  const url=object(latestSaved.continuation?.nativeSelection).url;
  const surface=loadDefaultSurfacesRegistry(ctx.schemaDir).get(latestSaved.surfaceId);
  if(surface?.taskAdapter===latestSaved.adapterId && typeof url==='string' && url.startsWith('/') && !url.startsWith('//')){
   const path=url.split(/[?#]/)[0]!;
   const registered=[surface.path,...(surface.paths??[])].some(pattern=>{
    const parts=path.split('/'),tokens=pattern.split('/');
    return parts.length===tokens.length && tokens.every((token,i)=>token.startsWith(':')?!!parts[i]:parts[i]===token);
   });
   if(registered && new URL(url,'http://localhost').pathname===path)route=url;
  }
 }
 // A component may retain its registered native surface after completion.
 // The route still comes from trusted surface metadata and saved input pins.
 // Read the one declared component, not the whole registry: the projection is
 // synchronous and only needs this component's declared continuation.
 const declaration=!action&&latestSaved?.boundResult?readComponentDeclaration(String(latestSaved.adapterId)):undefined;
 const destinations=object(object(object(declaration).discovery).continuation).destinations;
 const completionOutput=object(object(object(declaration).discovery).recovery).completedSurfaceFor;
 const retainSurface=!action&&(task.status==='completed'||task.context.componentSourceActionId===latestSaved?.actionId)&&latestSaved?.boundResult&&typeof completionOutput==='string'&&Object.hasOwn(latestSaved.boundResult.references,completionOutput);
 const componentSource=!action&&latestSaved?.boundResult&&(Array.isArray(destinations)&&destinations.length||task.context.componentSourceActionId===latestSaved.actionId||retainSurface)?latestSaved:undefined;
 const visibleAction=action&&['pending','saving'].includes(action.status)?action:retainSurface?latestSaved:undefined;
 if(visibleAction){
  const surfaces=loadDefaultSurfacesRegistry(ctx.schemaDir);
  const spec=visibleAction.adapterId ? readComponentDeclaration(visibleAction.adapterId) : undefined;
  if (spec?.sharedEditor) {
   const path=sharedEditorRoute(spec,surfaces);
   if(!path || visibleAction.surfaceId!==spec.surface ||
      (visibleAction.input.nodeType && visibleAction.input.nodeType!==spec.sharedEditor.nodeType))
     throw new AgentRuntimeError('The saved review does not match its shared editor.',422);
   route=path;
  } else {
  const surface=surfaces.get(visibleAction.surfaceId);
  if(!surface)throw new AgentRuntimeError('The interaction surface is no longer registered.',422);
  // Alternate declared paths can express an unfiled entry without inventing a
  // project identifier. Prefer the canonical path whenever its inputs exist.
  const pattern=[surface.path,...(surface.paths??[])].find(path=>[...path.matchAll(/:([A-Za-z0-9_]+)/g)].every(match=>typeof visibleAction.input[match[1]!] ==='string'&&Boolean(visibleAction.input[match[1]!]))) ;
  if(!pattern)throw new AgentRuntimeError('The native interaction route has no saved parameter for its declared paths.',503);
  route=pattern.replace(/:([A-Za-z0-9_]+)/g,(_token,key:string)=>encodeURIComponent(String(visibleAction.input[key])));
  }
 }
 if(componentSource&&!action&&!retainSurface)route='/agent/inspect/'+[state.conversationId,task.taskId,componentSource.actionId].map(encodeURIComponent).join('/')+'?agentInspect='+encodeURIComponent(componentSource.actionId);
 if(!route.startsWith('/')||route.startsWith('//'))throw new AgentRuntimeError('The original working surface is unavailable.');
 const url=new URL(route,'http://task.invalid');
 // Selection comes from the verified native completion, never a page callback.
 if(!action){
  const selection=object(latestSaved?.continuation?.nativeSelection);
  if(typeof selection.protocolId==='string'&&selection.runId===(object(task.context.editorContext).runId??state.binding.scope))url.searchParams.set('protocol',selection.protocolId);
 }
 url.searchParams.delete('agentAction');
 url.searchParams.set('agentConversation',state.conversationId);url.searchParams.set('agentTask',task.taskId);
 if(action&&['pending','saving'].includes(action.status)){url.searchParams.set('agentAction',action.actionId);url.searchParams.set('prefillName',String(action.input.query??task.context.query??''))}
 const latestTurn=task.turns?.at(-1),native=task.actions.filter(item=>!item.parent&&item.continuation).at(-1);
 // A follow-up on a pending form is dialogue. A returned native result is the
 // actionable delivery; a later root revision supersedes its earlier preview.
 const turnIsLatest=latestTurn?.delivery&&(!native||(latestTurn.finishedAt??'')>native.updatedAt);
 const proposalTurn=[...(task.chatTurn?[task.chatTurn]:[]),...(task.turns??[])].filter(turn=>turn.mode!=='dialogue'&&turn.delivery).at(-1);
 const proposal=native&&native.updatedAt>=(proposalTurn?.finishedAt??'')?native.continuation:proposalTurn?.delivery;
 const selectedDelivery=action&&latestTurn?.actionId===action.actionId&&latestTurn.mode==='dialogue'?latestTurn.delivery:!action?(turnIsLatest?latestTurn!.delivery:proposal):undefined;
 const mode=Array.isArray(task.context.nativeCreationRequests)&&task.context.nativeCreationRequests.length&&!action?'dialogue':selectedDelivery===latestTurn?.delivery?latestTurn?.mode??'preview':'preview';
 const decorate=(payload:Record<string,unknown>|undefined):Record<string,unknown>|undefined=>{
  const sources=[...(task.chatTurn?[task.chatTurn]:[]),...(task.turns??[])].find(turn=>turn.delivery?.deliveryId===payload?.deliveryId)?.sources;
  return payload?{...payload,...(sources?{originRecordRevisions:sources.map(source=>({record_id:source.recordId,revision:source.revision,...(source.placementSnapshot?{placementSnapshot:source.placementSnapshot}:{})}))}:{})}:undefined;
 };
 const delivery=decorate(selectedDelivery),projectedProposal=decorate(proposal),journeyDefinition=taskJourneyDefinition(task);
 const awaiting=proposal&&(hasNativeTaskProposal(proposal.result as AgentResult)||Boolean((proposal.result as AgentResult).cllDesign||(proposal.result as AgentResult).requirementsReview||(proposal.result as AgentResult).clarificationRequests?.length||(proposal.result as AgentResult).sequenceProposal));
 const reply=proposal?.result as AgentResult|undefined;
 const conversational=reply?.success && reply.proseDeliverable && !reply.error;
 const turnPurpose=action||componentSource||latestTurn?.phase==='compiling'||task.chatTurn?.phase==='compiling'?'continue':(awaiting||conversational)?'revise':'new-task';
 const nextIntake=independentAfterIntake(task.composition,task.actions,action);
 return {state,projection:{...(nextIntake?{nextAfterIntake:nextIntake.query}:{}),route:url.pathname+url.search+url.hash,originRoute,binding:state.binding,taskId:task.taskId,turnPurpose,...(workspace.sessionDocument?{workspaceProjection:workspace}:{}),...(componentSource?{componentSourceActionId:componentSource.actionId}:{}),...(journeyDefinition?{journeyDefinition}:{}),...(!action&&Array.isArray(task.context.nativeCreationRequests)&&task.status!=='completed'?{creationRequests:task.context.nativeCreationRequests as Array<{adapterId:string;creationIndex:number;name:string}>}:{}),...(delivery?{delivery:{payload:delivery,mode}}:{}),...(!action&&mode==='dialogue'&&projectedProposal&&!((task.context.nativeCreationRequests as unknown[])?.length)?{proposal:projectedProposal}:{})}};
}

/** Shared restoration for chat and surface adapters. This reconciles metadata
 * from saved scientific evidence; it never writes scientific records. */
export async function readAgentTask(ctx:AppContext,root:string,actor:string,id:string){
 const runtime=new AgentTaskRuntime(ctx,root,actor);
 await runtime.get(id); // Validate actor-scoped identity before constructing the lock path.
 return withFileLock(join(root,'_tasks',actor,`${id}.flow.lock`),async()=>{
  let state=await runtime.get(id);
  const projection=projectAgentTask(ctx,state).projection;
  const task=state.tasks.find(task=>task.taskId===state.activeTaskId),delivery=projection.proposal??projection.delivery?.payload;
  const read=async(recordId:string)=>{
   const record=await ctx.store.get(recordId);
   if(!record)throw new AgentRuntimeError('A task source is unavailable.');
   if(!await ctx.authorizationService.canAccess(actor,'read',record))throw new AgentRuntimeError('Task source access denied.',403);
   return record;
  };
  const project=task && projectJourneyScope(state,task);
  if(project && object((await read(project)).payload).kind!=='study')throw new AgentRuntimeError('The conversation project is unavailable.');
  if(task?.status==='active'&&delivery){
   if(task.composition?.status==='completed'){const {verifyComposition}=await import('./CompositionCompiler.js');await verifyComposition(ctx,state,task,{completed:true,checkSources:false});}
   const result=delivery.result as AgentResult,events=result.events??[],ref=task.context.checkpoint as unknown as JourneyCheckpointRef|undefined;
   if (!task.actions.length && !events.length && (result.clarificationRequests?.length || result.requirementsReview || result.cllDesign || result.shorthand)) {
     for (const pin of taskFacts(task).sources) {
       if (token(await read(pin.recordId))!==pin.revision)
         throw new AgentRuntimeError('The original working records changed. Restart this review with the current records.');
     }
   }
   const sourceAction=task.actions.find(action=>action.continuation?.deliveryId===delivery.deliveryId);
   if(sourceAction?.boundResult)await verifyInteractionReferences(ctx,actor,sourceAction.boundResult);
   const parked=ref?await new PendingIntentStore({rootDir:root,userId:actor,endpoint:ref.endpoint,threadId:ref.threadId,...(ref.scope?{scope:ref.scope}:{}),originCheck:checkpoint=>restoreCheckpoint(checkpoint,ctx.store)}).load(ref.checkpointId):null;
   const turn=task.turns?.find(turn=>turn.delivery?.deliveryId===delivery.deliveryId)??task.chatTurn;
   const editor={...object(parked?.restoration_state.context??task.context.editorContext)};
   // Older cold sends could precede surface publication. Verified proposal
   // sources recover the graph; never derive it from the current page URL.
   if(!editor.eventGraphId)for(const source of turn?.sources??[]){const record=await read(source.recordId);if(object(record.payload).kind==='event-graph')editor.eventGraphId=record.recordId;else if(object(record.payload).kind==='run')editor.runId=record.recordId}
   let graphId=editor.eventGraphId;
   if(typeof graphId!=='string'&&typeof editor.runId==='string')graphId=object((await read(editor.runId)).payload).methodEventGraphId;
   if(events.length&&typeof graphId==='string'){
    const graph=await read(graphId),payload=object(graph.payload),saved=Array.isArray(payload.events)?payload.events.map(object):[];
    let applied=events.every(event=>saved.some(candidate=>candidate.eventId===event.eventId));
    const vesselIds=new Set((Array.isArray(payload.labwares)?payload.labwares:[]).map(value=>object(value).labwareId));
    for(const event of events.some(event=>event.event_type==='create_container')?events:[]){
     const persisted=saved.find(candidate=>candidate.eventId===event.eventId);
     if(!persisted)continue;
     for(const path of placementReferencePaths){let value:unknown=persisted;for(const key of path.split('.'))value=object(value)[key];if(typeof value==='string'&&!vesselIds.has(value.replace(/^local:/,'')))applied=false;}
    }
    // A placement event alone is not a completed native placement. Inspect the
    // saved layout and its actual instance/definition relationship as well.
    for(const event of events.filter(event=>event.event_type==='create_container')){
     const persisted=saved.find(candidate=>candidate.eventId===event.eventId),vessels=Array.isArray(payload.labwares)?payload.labwares.map(object):[];
     const vessel=vessels.find(vessel=>vessel.labwareId===object(persisted?.details).labwareId);
     const placements=object(payload.editorLayout).placements;
     if(!vessel||!Array.isArray(placements)||!placements.some(placement=>object(placement).labwareId===vessel.labwareId)||typeof vessel.instanceRecordId!=='string'||typeof vessel.sourceRecordId!=='string'){applied=false;continue}
     const instance=object((await read(vessel.instanceRecordId)).payload),definition=await read(vessel.sourceRecordId);
     const binding=object(delivery.labwareBinding),reference=String(object(event.details).labwareId??'').replace(/^local:/,'');
     const offered=[...new Set([...(result.resolvedLabwares??[]),...(result.labwareAdditions??[])].map(offer=>offer.recordId))];
     // Mixed batches also offer already-placed destinations. Match this native
     // placement's request identity instead of treating every offer as new.
     const placedOffer=offered.find(recordId=>{
      const prefix=placementUuid(JSON.stringify([id,task.taskId,delivery.deliveryId,recordId]))+'-';
      return typeof vessel.placementRequestId==='string'&&vessel.placementRequestId.startsWith(prefix)&&/^\d+$/.test(vessel.placementRequestId.slice(prefix.length));
     });
     const expected=typeof binding.definitionId==='string'?binding.definitionId:reference||placedOffer||(offered.length===1?offered[0]:undefined);
     const expectedRecord=typeof expected==='string'?await read(expected):undefined,expectedPayload=object(expectedRecord?.payload);
     const expectedDefinition=expectedPayload.kind==='vendor-product'?object(expectedPayload.labware_definition_ref).id:expectedRecord?.recordId;
     if(instance.kind!=='labware-instance'||instance.labwareId!==definition.recordId||object(definition.payload).kind!=='labware-definition'||expectedDefinition!==definition.recordId){applied=false;continue}
     if(expectedPayload.kind==='vendor-product'&&object(instance.vendorProductRef).id!==expectedRecord?.recordId)applied=false;
     if(binding.productId&&object(instance.vendorProductRef).id!==binding.productId)applied=false;
    }
    if(applied)state=(await runtime.command(id,{commandId:`reconciled-${task.taskId}`,expectedRevision:state.revision,command:{type:'complete-task',taskId:task.taskId,summary:'The continued proposal and its backed placements are present in the saved event graph.'}})).state;
   }
   if(state.activeTaskId&&hasNativeTaskProposal(result)&&task.chatTurn&&!task.currentActionId){
    const turn=task.turns?.find(turn=>turn.delivery?.deliveryId===delivery.deliveryId)??(!task.actions.length?task.chatTurn:undefined);
    for(const source of turn?.sources??[]){
     const record=await read(source.recordId);
     if(token(record)===source.revision)continue;
     const policy=parse(readFileSync(new URL('../../../config/agent/placement-recovery.yaml',import.meta.url),'utf8')) as PlacementRecoveryPolicy;
     const attempts=[...(result.labwareAdditions??[]),...(result.resolvedLabwares??[])].map((offer,index)=>placementUuid(JSON.stringify([id,task.taskId,delivery.deliveryId,offer.recordId]))+'-'+index);
     if(!attempts.some(attempt=>samePlacementOrigin(record.payload,source.placementSnapshot,attempt,policy)))throw new AgentRuntimeError('The original working records changed. Resend the request against their current state.');
    }
   }
  }
  if(task){if(task.chatTurn)await publishChatTurn(root,actor,state,task.taskId,task.chatTurn.messageId);for(const turn of task.turns??[])await publishChatTurn(root,actor,state,task.taskId,turn.messageId)}
  return projectAgentTask(ctx,state);
 });
}
