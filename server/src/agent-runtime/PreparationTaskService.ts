import {loadProtocolEquipment,requestedPassage,protocolFormulation} from '../ai/protocolEquipment.js';
import {loadShorthandDraftingPolicy} from '../ai/shorthandDrafting.js';
import type {HeldShorthandIntent} from '../ai/shorthandChat.js';
import {nativeCreationPolicy} from './nativeCreationPolicy.js';
import type {AppContext} from '../server.js';
import {object,token} from '../revisions/RecordRevisionService.js';
import type {EditorContext,MaterialJourneyReturn,JourneyCheckpointRef} from '../ai/types.js';
import type {RuntimeAction,BoundResult} from './types.js';
import type {CompositionReturn} from './compositionTypes.js';
import type {MaterialTaskCompile} from './MaterialTaskService.js';
import {NativeCreationTaskService} from './NativeCreationTaskService.js';
import {AgentRuntimeError} from './AgentTaskRuntime.js';

/** Native formulation/stock semantics; lifecycle remains shared machinery. */
export class PreparationTaskService extends NativeCreationTaskService {
 constructor(ctx:AppContext,root:string,actor:string,compiler?:MaterialTaskCompile){super(ctx,root,actor,compiler,'formulation-preparation')}
 protected override async sourceInput(raw:unknown,prompt:string,held:HeldShorthandIntent){
  const context=structuredClone(raw) as EditorContext;
  if(!context?.attachedProtocol)return {};
  await loadProtocolEquipment(this.ctx,this.actor,context);
  const passage=requestedPassage(context,prompt,loadShorthandDraftingPolicy()?.protocolStepRequest);
  const recipe=protocolFormulation(held.doc,passage);
  return recipe?{sourceFormulation:recipe,query:recipe.name}:{};
 }
 private static binding(ctx:AppContext,parent:RuntimeAction,bindingId:string){
  const [slot,row]=bindingId.split('.'),rule=object(object(nativeCreationPolicy(ctx,'formulation-preparation').bindings)[slot??'']);
  if(!rule.field||Boolean(rule.row)!==Boolean(row))throw new AgentRuntimeError('This ingredient binding is not declared.',422);
  const fields=object(parent.workingValues.fields),key=parent.actionId+'.'+String(rule.field),rows=fields[key];
  if(row&&(!Array.isArray(rows)||!rows.some(value=>object(value).id===row)))throw new AgentRuntimeError('The ingredient row is no longer present.',422);
  return {rule,row,key,fields,rows};
 }
 static async bindDependency(ctx:AppContext,actor:string,parent:RuntimeAction,bindingId:string,result:BoundResult){
  const {rule,row,key,fields,rows}=this.binding(ctx,parent,bindingId),reference=(rule.outputs as string[]).map(port=>result.references[port]).find(Boolean);
  if(!reference)throw new AgentRuntimeError('The ingredient result has no compatible identity.',422);
  const record=await ctx.store.get(reference.recordId);if(!record||token(record)!==reference.revision||!await ctx.authorizationService.canAccess(actor,'read',record))throw new AgentRuntimeError('The selected ingredient changed before its parent could resume.');
  const label=String(object(record.payload).name??record.recordId),value=rule.shape==='ref'?{kind:'record',id:record.recordId,type:reference.recordKind,label}:{kind:'record',recordId:record.recordId,label};
  return {...parent.workingValues,fields:{...fields,[key]:row?(rows as unknown[]).map(item=>object(item).id===row?{...object(item),picked:value}:item):value}};
 }
 async dependency(id:string,raw:unknown){const input=this.validate<{taskId:string;actionId:string;bindingId:string}>(raw,'dependency'),state=await this.runtime.get(id);PreparationTaskService.binding(this.ctx,this.action(this.task(state,input.taskId),input.actionId),input.bindingId);return super.dependency(id,raw)}
 protected async nativeIntent(action:RuntimeAction,intent:Record<string,unknown>){
  const original=await this.origin(action),culture=object(intent.cellCulture),context=object(original.restoration_state.context);
  if(intent.cellCulture&&culture.runId!==context.runId)throw new AgentRuntimeError('The cell protocol belongs to a different original run.',422);
  return intent;
 }
 // Explicit return type: the inferred shape resolves through EditorContext's
 // symbol-keyed members, which declaration emit cannot name (TS4053). Same type
 // the abstract base contract already declares; no runtime change.
 protected async returned(action:RuntimeAction):Promise<CompositionReturn>{
  const refs=action.boundResult!.references,material=refs.material!,spec=refs.spec!,recipe=refs.recipe!,instance=refs.instance,derivation=refs.derivation;
  if(Boolean(instance)!==Boolean(derivation))throw new AgentRuntimeError('The native preparation has an incomplete physical stock identity.');
  const checkpoint=action.input.checkpoint as unknown as JourneyCheckpointRef,parked=await this.origin(action),source=await this.read((instance??spec).recordId);
  const formulation={specId:spec.recordId,specRevision:spec.revision,recipeId:recipe.recordId,recipeRevision:recipe.revision};
  const binding:MaterialJourneyReturn={checkpoint,materialId:material.recordId,materialRevision:material.revision,formulation,...(instance&&derivation?{preparation:{...formulation,instanceId:instance.recordId,instanceRevision:instance.revision,derivationId:derivation.recordId,derivationRevision:derivation.revision}}:{})};
  return {answer:{requestId:String(action.input.requestId),label:String(object(source.payload).name),ref:{kind:'record' as const,id:source.recordId,type:(instance??spec).recordKind}},context:{...parked.restoration_state.context as EditorContext,materialReturn:binding}};
 }
}
