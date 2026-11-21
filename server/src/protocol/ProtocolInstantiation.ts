import type {AppContext} from '../server.js';
import {object,contentHash,token,RecordRevisionService,revisionRef,type RevisionRef} from '../revisions/RecordRevisionService.js';
import {libraryPolicy,readLibraryRecord,readPublishedMethod,publishedRevision,assertShape,putPath} from './ProtocolLibrary.js';
import {resolveProtocolRoleBindings,type LocalPlanEvent} from './localPlanGraph.js';
import {toLocalPlanEventGraphDocument} from './localPlanEventGraph.js';
import {StepGraphCompiler} from './StepGraphCompiler.js';
import {readRunProtocolView} from './RunProtocolView.js';

/** Normalize native run resources through the same binding authority as the
 * existing planner. Editor labware IDs are graph-scoped identities, not fake
 * record refs. Actual material records retain immutable run-specific pins. */
export async function libraryBindingContext(ctx:AppContext,actor:string,protocol:Record<string,unknown>,graph:Record<string,unknown>,bindings:Record<string,unknown>,parameters:Record<string,unknown>,capture=false){
 const config=libraryPolicy(),normalized:Record<string,unknown>={},context:Record<string,unknown>={},pinned=structuredClone(bindings),required:string[]=[],seen=new Set<string>();
 for(const [category,policy] of Object.entries(config.resources)){
  const definitions=(object(protocol.roles)[policy.roleField]??[]) as Array<{roleId:string}>;required.push(...definitions.map(d=>d.roleId));
  const rows=(pinned[category]??[]) as Record<string,unknown>[],converted=[];
  for(const row of rows){
   const roleId=String(row.roleId);if(seen.has(roleId))throw new Error('AMBIGUOUS_BINDING: '+roleId);seen.add(roleId);
   if(!definitions.some(def=>def.roleId===roleId))throw new Error('UNDECLARED_ROLE: '+roleId);
   let ref:Record<string,unknown>;
   if(policy.definitionField){
    const idKey=policy.definitionId!,resourceId=String(row[idKey]),resources=graph[policy.definitionField];
    const entries=Array.isArray(resources)?resources:Object.values(object(resources));
    if(!entries.some(resource=>object(resource)[idKey]===resourceId))throw new Error('Bind a resource on this run deck: '+resourceId);
    ref={kind:'run-resource',id:resourceId};
   }else{
    ref=object(row[policy.refField]);if(ref.kind!=='record'||typeof ref.id!=='string')throw new Error('Choose a saved resource for role '+roleId);
    const resource=await readLibraryRecord(ctx,actor,ref.id);if(policy.allowedKinds&&!policy.allowedKinds.includes(String(object(resource.payload).kind)))throw new Error('Resource kind does not match role '+roleId);ref={...ref,type:String(object(resource.payload).kind)};if(capture){ref={...ref,revisionRef:revisionRef((await new RecordRevisionService(ctx.store).capture(resource,actor,'derivation')).recordId)};row[policy.refField]=ref}
    else if(ref.revisionRef){const r=await new RecordRevisionService(ctx.store).read(ref.revisionRef as RevisionRef,resource.recordId);if(!await ctx.authorizationService.canAccess(actor,'read',r))throw new Error('Bound material revision is inaccessible.')}
   }
   converted.push({roleId,[policy.refField]:ref});
  }
  normalized[policy.bindingField]=converted;
 }
 const refs=resolveProtocolRoleBindings(protocol,normalized,required);
 for(const [category,policy] of Object.entries(config.resources)){
  const roles=(object(protocol.roles)[policy.roleField]??[]) as Array<{roleId:string}>;
  context[category]=Object.fromEntries(roles.map(role=>[role.roleId,policy.value==='id'?refs[role.roleId]!.id:refs[role.roleId]]));
 }
 const defs=(protocol.parameters??[]) as Record<string,unknown>[],values={...Object.fromEntries(defs.filter(def=>Object.hasOwn(def,'default')).map(def=>[String(def.name),def.default])),...parameters};
 const schema={type:'object',additionalProperties:false,required:defs.filter(def=>def.required===true).map(def=>String(def.name)),properties:Object.fromEntries(defs.map(def=>[String(def.name),{...Object.fromEntries(config.parameterKeywords.filter(key=>Object.hasOwn(def,key)).map(key=>[key,def[key]])),...Object.fromEntries(config.numericConstraints.filter(key=>Object.hasOwn(object(def.constraints),key)).map(key=>[key,object(def.constraints)[key]]))}]))};
 const valid=ctx.validator.validateWithSchema(values,schema);if(!valid.valid)throw new Error('Method parameters: '+JSON.stringify(valid.errors));
 context.parameters=values;return {context,bindings:pinned,parameters:values};
}
export function bindLibraryGraph(ctx:AppContext,stepId:string,graph:Record<string,unknown>,context:Record<string,unknown>){
 const events=structuredClone(graph.events as Record<string,unknown>[]),bindings=object(graph.roleTemplate).parameterBindings as Array<{eventId:string;path:string;parameter:string}>??[];
 for(const binding of bindings){const event=events.find(event=>event.eventId===binding.eventId);if(!event)throw new Error('A template parameter lost its event correspondence.');putPath(event,binding.path,`{{parameters.${binding.parameter}}}`)}
 const compiled=new StepGraphCompiler().compileStepToGraph({stepId,kind:'other',events},context,{strict:true,typed:true});
 for(const event of compiled.graph.events)assertShape(ctx,event,libraryPolicy().graphSchema+'#/$defs/PlateEvent');
 return compiled.graph.events;
}
export async function stageProtocolInstantiation(ctx:AppContext,actor:string,intent:Record<string,unknown>){
 const config=libraryPolicy();assertShape(ctx,intent,config.schema+'#/$defs/instantiate');
 intent.methodRevisionRef??=await publishedRevision(ctx,actor,String(intent.methodId));
 const run=await readLibraryRecord(ctx,actor,String(intent.runId)),rp=object(run.payload),graphId=rp.methodEventGraphId;
 const state=config.planningStates[String(rp.kind)];if(!state||!state.allowed.includes(String(rp[state.field]))||config.actualRunFields.some(field=>rp[field]))throw new Error('Build a method into a planned run; existing actual execution remains unchanged.');
 if(typeof graphId!=='string')throw new Error('Add and save this run’s actual deck resources before binding a reusable method.');
 const base=await readLibraryRecord(ctx,actor,graphId),graph=object(base.payload);if(graph.roleTemplate)throw new Error('A reusable role template cannot be used as this run’s concrete plan.');
 const owners=config.graphRunPaths.map(path=>path.split('.').reduce<unknown>((v,key)=>object(v)[key],graph)).filter(value=>value!==undefined);if(!owners.length||owners.some(id=>id!==run.recordId))throw new Error('The existing plan graph must belong to this run before appending a method.');
 const method=await readPublishedMethod(ctx,actor,String(intent.methodId),intent.methodRevisionRef as RevisionRef),selected=await readRunProtocolView(ctx,actor,run.recordId,method.methodId);
 if(selected.revisionRef?.id!==method.revisionRef.id)throw new Error('Attach this exact reusable method revision before instantiating it.');
 const bound=await libraryBindingContext(ctx,actor,method.protocol,graph,object(intent.bindings),object(intent.parameters),true),instanceId=config.instancePrefix+contentHash([run.recordId,method.methodId,method.revisionRef]).slice(0,24);
 const existing=(graph.methodInstances??[]) as Record<string,unknown>[],prior=existing.find(instance=>instance.instanceId===instanceId);
 if(prior){if(contentHash(prior.bindings)!==contentHash(bound.bindings)||contentHash(prior.parameters)!==contentHash(bound.parameters))throw new Error('This method is already instantiated with different bindings. Review a new method version.');return {protocolMethodSaved:true,operation:intent.operation,runId:run.recordId,graphId,instanceId,reused:true,summary:'This exact method is already in the run plan.'}}
 const events:LocalPlanEvent[]=[],steps=[];
 for(const step of method.publication.steps as Array<{stepId:string;mode:string}>){
  const source=method.graphs.find(graph=>graph.stepId===step.stepId),ids:string[]=[];
  if(source)for(const event of bindLibraryGraph(ctx,step.stepId,source,bound.context)){
   const eventId=config.eventPrefix+contentHash([instanceId,step.stepId,event.eventId]).slice(0,32);ids.push(eventId);events.push({...event,eventId,stepId:step.stepId} as LocalPlanEvent);
  }
  steps.push({stepId:step.stepId,eventIds:ids});
 }
 const definition=object(object(ctx.schemaRegistry.getById(config.graphSchema)?.schema.$defs).PlateEvent),allowed=object(object(definition.properties).event_type).enum as string[];
 const projected=toLocalPlanEventGraphDocument({id:graphId,events,allowedEventTypes:allowed});if(!projected.ok)throw new Error('Plan event type is unsupported: '+projected.eventType);
 const instance={instanceId,method:{kind:'record',type:'local-protocol',id:method.methodId,revisionRef:method.revisionRef},bindings:bound.bindings,parameters:bound.parameters,steps};
 const before=(graph.events??[]) as Record<string,unknown>[],all=[...before,...projected.document.events];if(new Set(all.map(event=>event.eventId)).size!==all.length)throw new Error('Plan event identities collide. Review the existing correspondence.');
 const payload={...graph,events:all,methodInstances:[...existing,instance]};assertShape(ctx,payload,config.graphSchema);
 const updated=await ctx.store.update({envelope:{...base,payload},...(token(base)?{expectedSha:token(base)!}:{}),actor});if(!updated.success)throw new Error(updated.error);
 return {protocolMethodSaved:true,operation:intent.operation,runId:run.recordId,graphId,instanceId,methodId:method.methodId,methodRevisionRef:method.revisionRef,instance,events:projected.document.events,summary:'Append '+events.length+' reviewed events to '+String(rp.title??run.recordId)+'. Existing events and deck remain in place.',recordFields:[{label:'Saved method revision',value:method.methodId+' @ '+method.revisionRef.id},{label:'Actual run resource bindings',value:JSON.stringify(bound.bindings)},{label:'Parameter values',value:JSON.stringify(bound.parameters)},{label:'Proposed plan events',value:JSON.stringify(projected.document.events)}]};
}
