import type {AppContext} from '../server.js';
import {object,contentHash,RecordRevisionService,revisionRef,type RevisionRef} from '../revisions/RecordRevisionService.js';
import {readLibraryRecord,readPublishedMethod,readLibraryPin,atPath,putPath,libraryPolicy,type LibraryRef,assertShape} from '../protocol/ProtocolLibrary.js';
import {effectiveLocalMethod} from '../protocol/LocalMethod.js';
import {stageLocalMethod} from '../protocol/LocalMethodSave.js';
import {acceptedExecutionReview,executionPlan,executionOutcomes,latestOutcomes,runExecutionPolicy} from './RunExecution.js';
/** Derive only explicitly selected scientific differences. Actual resource IDs,
 * timestamps and outcomes stay in their execution evidence, outside the recipe. */
export async function stageExecutionImprovement(ctx:AppContext,actor:string,intent:Record<string,unknown>,now:()=>string){
 const config=runExecutionPolicy(),attempt=await readLibraryRecord(ctx,actor,String(intent.attemptId)),native=object(object(attempt.payload).runExecution);
 if(object(native.runRef).id!==intent.runId||native.state!=='completed'||!await acceptedExecutionReview(ctx,actor,object(native.finishReview)))throw new Error('Choose a completed, accepted execution of this run.');
 const plan=await executionPlan(ctx,actor,object(attempt.payload)),instance=(plan.methodInstances as Record<string,any>[]|undefined)?.find(instance=>instance.method.id===intent.methodId);if(!instance)throw new Error('Choose an instantiated reusable method from this exact plan.');
 const method=await readPublishedMethod(ctx,actor,String(intent.methodId),instance.method.revisionRef as RevisionRef),local=object(method.localProtocol.payload),parent=object(local.inherits_from),source=await readLibraryPin(ctx,actor,parent as unknown as LibraryRef),baseline=effectiveLocalMethod(object(source.payload),{title:object(source.payload).title,branch_resolution:local.branch_resolution,overrides:{}}).protocol,working=effectiveLocalMethod(object(source.payload),{...local,overrides:{...object(local.overrides),substitutions:[]}}).protocol;
 delete baseline.branch_axes;delete working.branch_axes;working.title=intent.title;
 const rows=await executionOutcomes(ctx,actor,native,true),latest=latestOutcomes(rows),used=new Set<string>(),changedSteps=new Set<string>(),parameters=structuredClone((working.parameters??[]) as Record<string,unknown>[]),parameterChanges=new Map<string,unknown>(),revisions=new RecordRevisionService(ctx.store,now),steps=[];
 for(const step of working.steps as Record<string,unknown>[]){
  const template=method.graphs.find(graph=>graph.stepId===step.stepId);if(!template){steps.push(step);continue}
  const original=template.events as Record<string,any>[],events:Record<string,any>[]=[],bindings=(object(template.roleTemplate).parameterBindings??[]) as Array<{eventId:string;path:string;parameter:string}>;let changed=false;
  for(const sourceEvent of original){
   const plannedId=libraryPolicy().eventPrefix+contentHash([instance.instanceId,step.stepId,sourceEvent.eventId]).slice(0,32),planned=(plan.events as Record<string,any>[]).find(event=>event.eventId===plannedId),row=latest[plannedId];
   if(!planned)throw new Error('The source event lost its explicit plan correspondence.');const next=structuredClone(sourceEvent);
   if(row?.planOutcome.state==='skipped'&&intent.omitSkipped===true){changed=true;used.add(row.recordId);continue}
   if(row?.planOutcome.state==='completed')for(const path of config.mutablePaths){const pointer='/details/'+path.split('.').join('/'),before=atPath(planned,pointer),after=atPath({details:row.planOutcome.actualDetails},pointer);if(contentHash(before)===contentHash(after))continue;
    const mapping=bindings.find(binding=>binding.eventId===sourceEvent.eventId&&binding.path===pointer);
    if(mapping){const parameter=parameters.find(parameter=>parameter.name===mapping.parameter);if(!parameter)throw new Error('The execution parameter no longer has a declaration.');if(parameterChanges.has(mapping.parameter)&&contentHash(parameterChanges.get(mapping.parameter))!==contentHash(after))throw new Error('Conflicting observed values for parameter '+mapping.parameter+'. Review a step-specific localization.');const shape=ctx.validator.validateWithSchema(after,{type:parameter.type,...(parameter.enum?{enum:parameter.enum}:{}),...object(parameter.constraints)});if(!shape.valid)throw new Error('Observed parameter needs compatibility review: '+mapping.parameter);parameter.default=after;parameterChanges.set(mapping.parameter,after)}else putPath(next,pointer,after);
    changed=true;used.add(row.recordId);
   }
   events.push(next);
  }
  if(!changed){steps.push(step);continue}changedSteps.add(String(step.stepId));
  if(!events.length)continue;
  const parameterBindings=bindings.filter(binding=>events.some(event=>event.eventId===binding.eventId)),id=config.prefixes.improvement+contentHash([actor,instance.method,step.stepId,events,parameterBindings]).slice(0,24),payload={kind:'event-graph',id,name:String(step.label??step.stepId),events,labwares:[],roleTemplate:{version:1,parameterBindings}};assertShape(ctx,payload,config.graphSchema);
  const prior=await ctx.store.get(id);if(prior&&contentHash(prior.payload)!==contentHash(payload))throw new Error('An improved graph identity changed.');if(!prior){const result=await ctx.store.create({envelope:{recordId:id,schemaId:config.graphSchema,payload}});if(!result.success)throw new Error(result.error)}
  const graph=(await ctx.store.get(id))!;steps.push({...step,subGraphRef:{kind:'record',type:'event-graph',id,revisionRef:revisionRef((await revisions.capture(graph,actor,'derivation')).recordId)}});
 }
 if(!changedSteps.size||!used.size)throw new Error('No selected observed differences can improve this method.');if(!steps.length)throw new Error('A reusable method needs a retained executable step.');working.steps=steps;working.parameters=parameters;
 const observations=[];for(const id of used){const record=await readLibraryRecord(ctx,actor,id);observations.push({kind:'record',type:'execution-observation',id,revisionRef:revisionRef((await revisions.capture(record,actor,'derivation')).recordId)})}
 const executionEvidence={executionRunRef:{kind:'record',type:'execution-run',id:attempt.recordId,revisionRef:revisionRef((await revisions.capture(attempt,actor,'derivation')).recordId)},planRef:native.planRef,observations,changedSteps:[...changedSteps]};
 const result=await stageLocalMethod(ctx,actor,{sourceId:source.recordId,sourceRevision:parent.revisionRef as RevisionRef,source:baseline,working,review:{rationale:String(intent.reason),substitutions:object(local.overrides).substitutions??[],supersedesId:method.methodId,supersedesRevisionRef:method.revisionRef,executionEvidence},runId:String(intent.runId),...(local.branch_resolution?{branchResolution:local.branch_resolution as unknown[]}: {})},now);
 return {...result,runExecutionSaved:true,operation:intent.operation,runId:intent.runId,attemptId:attempt.recordId,summary:'Save a new local method with '+changedSteps.size+' reviewed changed steps. Publication remains a separate review.',publicationIntent:{operation:'publish-method',runId:intent.runId,sourceId:result.localProtocolId,sourceRevisionRef:result.localProtocolRevisionRef,title:result.localProtocolTitle,rationale:intent.reason,roleAssignments:[]},recordFields:[{label:'Source execution',value:attempt.recordId},{label:'Changed stable steps',value:[...changedSteps].join(', ')},{label:'Rationale',value:String(intent.reason)},{label:'Improved parameters',value:JSON.stringify(parameters)},{label:'Reusable instructions',value:JSON.stringify(steps)}]};
}
