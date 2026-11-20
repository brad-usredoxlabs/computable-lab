import {readFile} from 'node:fs/promises';
import {parse} from 'yaml';
import type {AppContext} from '../server.js';
import {loadDefaultSurfacesRegistry} from '../surfaces/surfaces.js';
import {draftAdapters} from '../drafts/adapters.js';
import {loadCapabilityCatalogueDir} from '../compiler/journey/capabilityCatalogue.js';
import {AGENT_ALLOWED_TOOLS} from '../ai/ToolBridge.js';
import {object,token} from '../revisions/RecordRevisionService.js';
import {AgentRuntimeError} from './AgentTaskRuntime.js';
import type {ActionResult,BoundResult} from './types.js';

type Context=Pick<AppContext,'validator'|'schemaDir'|'store'|'authorizationService'>;
export interface InteractionAdapter {
 implemented:boolean;owner:string;capability:string;surface:string;nativeReviewAdapter:string;restoration:string;startInputSchema:string;resultType:string;selectionKinds:string[];
 outputs:Record<string,{recordKind:string;required:boolean;accepted:string;selection:Record<string,string>}>;
 relations?:Array<{from:string;path:string;to:string}>;
 dependencies?:Record<string,{adapter:string;resultType:string;invalidatesReview:boolean}>;
}
export async function loadInteractionAdapters(ctx:Pick<Context,'validator'>){
 const raw=parse(await readFile(new URL('../../../config/agent/interaction-adapters.yaml',import.meta.url),'utf8'));
 const valid=ctx.validator.validate(raw,'https://computable-lab.com/schema/computable-lab/workflow/agent-interaction-adapters.schema.yaml');
 if(!valid.valid)throw new AgentRuntimeError('The interaction adapter declaration is invalid.',503);
 return raw as {version:1;adapters:Record<string,InteractionAdapter>};
}
export async function interactionAdapter(ctx:Context,id:string){
 const spec=(await loadInteractionAdapters(ctx)).adapters[id];
 if(!spec)throw new AgentRuntimeError('The interaction adapter is not declared.',422);
 if(!spec.implemented)throw new AgentRuntimeError(`This interaction is not implemented; its owner is ${spec.owner}.`,422);
 const surface=loadDefaultSurfacesRegistry(ctx.schemaDir).get(spec.surface);
 const catalogue=await loadCapabilityCatalogueDir(new URL('../../../config/journey/capabilities',import.meta.url).pathname,new Set<string>(AGENT_ALLOWED_TOOLS));
 const capability=catalogue.capabilities.find(cap=>cap.capability_id===spec.capability);
 if(!surface||surface.taskAdapter!==id||!Array.isArray(capability?.surfaces)||!capability.surfaces.includes(spec.surface)||!draftAdapters[spec.nativeReviewAdapter])throw new AgentRuntimeError('The interaction adapter does not match the admitted surface/capability/native review contracts.',422);
 return spec;
}
export async function adapterForAction(ctx:Context,capability:string,surface:string){
 const entry=Object.entries((await loadInteractionAdapters(ctx)).adapters).find(([,spec])=>spec.implemented&&spec.capability===capability&&spec.surface===surface);
 if(!entry)return undefined;
 await interactionAdapter(ctx,entry[0]);return entry[0];
}
function at(value:unknown,path:string):unknown{
 let current=value;
 for(const key of path.split('.')){const item=object(current);if(!Object.hasOwn(item,key))return undefined;current=item[key]}
 return current;
}
/** Interpret declared output bindings only after the native receipt/selection
 * has been verified by the runtime. All revisions are observed on the server. */
export async function bindInteractionResult(ctx:Context,actor:string,id:string,result:ActionResult,accepted?:Record<string,unknown>):Promise<BoundResult|undefined>{
 if(result.kind!=='selection'&&result.kind!=='accepted-draft')return undefined;
 const spec=await interactionAdapter(ctx,id);
 const read=async(recordId:string)=>{
  const record=await ctx.store.get(recordId);
  if(!record)throw new AgentRuntimeError('An interaction output is unavailable.');
  if(!await ctx.authorizationService.canAccess(actor,'read',record))throw new AgentRuntimeError('Interaction output access denied.',403);
  return record;
 };
 if(result.kind==='selection'&&result.records.length!==1)throw new AgentRuntimeError('This interaction expects one selected identity.',422);
 const selected=result.kind==='selection'?await read(result.records[0]!.recordId):undefined;
 const kind=String(object(selected?.payload).kind??'');
 if(selected&&!spec.selectionKinds.includes(kind))throw new AgentRuntimeError('The selected record kind is not an admitted material layer for this interaction.',422);
 const references:BoundResult['references']={},records:Record<string,Awaited<ReturnType<typeof read>>>={};
 for(const [name,output] of Object.entries(spec.outputs)){
  const path=selected?output.selection[kind]:output.accepted;
  const recordId=path?at({selected,accepted},path):undefined;
  if(typeof recordId!=='string'||!recordId){if(output.required)throw new AgentRuntimeError(`The interaction is missing its ${name} output.`,422);continue}
  const record=await read(recordId),revision=token(record);
  if(object(record.payload).kind!==output.recordKind||!revision)throw new AgentRuntimeError(`The ${name} output has the wrong semantic kind or no observed revision.`,422);
  references[name]={recordId:record.recordId,recordKind:output.recordKind,revision};records[name]=record;
 }
 for(const relation of spec.relations??[]){
  const from=records[relation.from];if(!from)continue;
  if(at(from.payload,relation.path)!==references[relation.to]?.recordId)throw new AgentRuntimeError('The accepted interaction outputs do not have the declared relationship.',422);
 }
 return {type:spec.resultType,stage:result.kind==='selection'?'selected':'saved',references};
}
export async function verifyInteractionReferences(ctx:Context,actor:string,result:BoundResult){
 for(const reference of Object.values(result.references)){
  const record=await ctx.store.get(reference.recordId);
  if(!record||token(record)!==reference.revision||object(record.payload).kind!==reference.recordKind)throw new AgentRuntimeError('An interaction result changed. Review its saved sources again.');
  if(!await ctx.authorizationService.canAccess(actor,'read',record))throw new AgentRuntimeError('Interaction output access denied.',403);
 }
}
