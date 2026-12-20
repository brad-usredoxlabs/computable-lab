import {readFileSync} from 'node:fs';
import {readFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parse} from 'yaml';
import type {ReadContext} from '../readContext.js';
import {loadDefaultSurfacesRegistry} from '../surfaces/surfaces.js';
import {draftAdapters} from '../drafts/adapters.js';
import {loadCapabilityCatalogueDir} from '../compiler/journey/capabilityCatalogue.js';
import {AGENT_ALLOWED_TOOLS} from '../ai/ToolBridge.js';
import {object,token,contentHash} from '../revisions/RecordRevisionService.js';
import {AgentRuntimeError} from './AgentTaskRuntime.js';
import type {ActionResult,BoundResult} from './types.js';
import {interactionHandlers,nativeHandlerType} from './InteractionHandlers.js';
import {nativeProposalContract,nativeProfileReasons,type NativeProposalDeclaration} from './NativeProposal.js';
import type {ContinuationDeclaration} from './ComponentContinuation.js';
import {loadOperationConsentPolicy,operationConsentReasons,type InteractionConsentPolicy,type WorkflowDesign,type Consequence} from '../policy/OperationConsent.js';

export interface ComponentContract {
 chatEntry?:'compiled-surface';
 provenance?:{origin:'server-owned';capture:'shared-action-context';inputs:'observed-native-versions';outputs:'native-transaction-receipts';sourceAccess:'current-source-acl';retrieval:'authorized-sources'|'none'};
 sourceRetrieval?:{tools:string[];scope:'authorized-sources'};
 interactionPolicy?:InteractionConsentPolicy;
 workflow?:WorkflowDesign;
 continuation?:ContinuationDeclaration;
 conformanceProfile?:'native-ai-v1';
 qualification?:{experience?:'scientist-first-v1';server:string[];app:string[];journeys?:string[]};
 nativeProposal?:NativeProposalDeclaration;
 aiContext?:{schema:string;selection:'displayed-sources-at-observed-revisions';readTools:Array<{name:string;effect:'read-only';scope:'displayed-sources'}>};
 workspaceEntry?:{reviewAdapter:string;tabKind:string;scopeField:string;admission?:'native-review'|'projection'};
 continuationEntry?:{adapter:string};
 directCreationKinds?:string[];
 version:string;title:string;purpose:string;useWhen:string[];limitations:string[];
 inputs?:Record<string,{schema:string;meaning:string;required:boolean;phase:'start'|'review'}>;
 prerequisites?:Array<{id:string;description:string;checkedBy:string}>;
 operations?:Array<{id:string;requestSchema:string;payloadSchema?:string;phase?:string;effects:string[];consequences?:Consequence[];interactionPolicy?:InteractionConsentPolicy;acceptance:string;completion:string;produces:string[]}>;
 recovery?:Record<string,string>;
 composition?:{requestKind:string;doorId:string;completionOutputs:string[];completionStages:string[];coverageArguments?:string[]};
}
export interface InteractionRegistry {
 version:1;
 discovery:{title:string;guidance:string;composition:{implemented:boolean;owner:'CC-05b';maxSteps:number;minAutoPlanRequests:number;maxOutputTokens:number|null;plannerGuidance:string;origins?:Record<string,string>;sourceLinks?:Array<{contextField:string;recordPath:string}>}};
 adapters:Record<string,InteractionAdapter>;
}
export interface ComponentDeclaration extends InteractionAdapter {id:string}
const COMPONENT_SCHEMA='https://computable-lab.com/schema/computable-lab/workflow/component-declaration.schema.yaml';
const REGISTRY_SCHEMA='https://computable-lab.com/schema/computable-lab/workflow/agent-interaction-adapters.schema.yaml';
const SHARED_POLICY=new URL('../../../config/agent/interaction-adapters.yaml',import.meta.url);
const COMPONENTS_DIR=new URL('../../../config/agent/components/',import.meta.url);
/** Authoring layout: exactly one validated declaration per component, plus one
 * shared policy file. Loading is deterministic — declarations are read in sorted
 * file order, the declared `id` must name its file, and a repeated identity or a
 * malformed declaration fails loudly instead of shadowing another component.
 * A `.yaml` path still loads one combined document, which is what the
 * administrative and mutation tests supply. */
/** The authored declaration directory. One file per component, named by ID. */
export const componentDeclarationsDir=fileURLToPath(COMPONENTS_DIR);
/** The one shared policy file that every declaration is read against. */
export const sharedPolicyFile=fileURLToPath(SHARED_POLICY);
/** Read the authored declarations without validating them. This is a view of
 * the one authored copy per component, never a second copy: `loadInteractionAdapters`
 * remains the validating production path, and audit/test readers that only need
 * the declared data go through here so they cannot drift from the authored files.
 * Files are read in sorted order, so the result is deterministic. */
export async function readComponentDeclarationData():Promise<Record<string,InteractionAdapter>>{
 const names=(await readdir(componentDeclarationsDir)).filter(name=>name.endsWith('.yaml')).sort();
 const adapters:Record<string,InteractionAdapter>={};
 for(const name of names){
  const declaration=parse(await readFile(join(componentDeclarationsDir,name),'utf8')) as ComponentDeclaration;
  if(declaration.id!==name.replace(/\.yaml$/,''))throw new AgentRuntimeError('A component declaration does not match its file name: '+name+' declares '+declaration.id,503);
  if(Object.hasOwn(adapters,declaration.id))throw new AgentRuntimeError('Duplicate component identity: '+declaration.id,503);
  const {id:_id,...spec}=declaration;void _id;adapters[declaration.id]=spec;
 }
 return Object.fromEntries(Object.entries(adapters).sort(([a],[b])=>a.localeCompare(b)));
}
/** Read the one shared policy file. */
export async function readSharedPolicy():Promise<Pick<InteractionRegistry,'version'|'discovery'>>{
 return parse(await readFile(SHARED_POLICY,'utf8')) as Pick<InteractionRegistry,'version'|'discovery'>;
}
/** Synchronous single-declaration read for callers that must stay synchronous,
 * such as the task projection. Undefined when the component is not declared. */
export function readComponentDeclaration(id:string):InteractionAdapter|undefined{
 if(!/^[a-z][a-z0-9-]*$/.test(id))return undefined;
 try{return parse(readFileSync(join(componentDeclarationsDir,id+'.yaml'),'utf8')) as InteractionAdapter|undefined;}
 catch{return undefined;}
}
async function loadDeclarations(ctx:Pick<Context,'validator'>,directory:string):Promise<Record<string,InteractionAdapter>>{
 const names=(await readdir(directory)).filter(name=>name.endsWith('.yaml')).sort();
 if(!names.length)throw new AgentRuntimeError('No component declarations are installed.',503);
 const adapters:Record<string,InteractionAdapter>={},owners:Record<string,string>={};
 for(const name of names){
  let raw:unknown;
  try{raw=parse(await readFile(join(directory,name),'utf8'));}catch{throw new AgentRuntimeError('A component declaration is unavailable: '+name,503);}
  const valid=ctx.validator.validate(raw,COMPONENT_SCHEMA);
  if(!valid.valid)throw new AgentRuntimeError('The component declaration is invalid: '+name+' '+valid.errors.map(e=>e.path+' '+e.message).join('; '),503);
  const declaration=raw as ComponentDeclaration,id=declaration.id;
  if(id!==name.replace(/\.yaml$/,''))throw new AgentRuntimeError('A component declaration does not match its file name: '+name+' declares '+id,503);
  if(Object.hasOwn(adapters,id))throw new AgentRuntimeError('Duplicate component identity: '+id,503);
  // The registry key is the canonical identity; it is not part of the declaration.
  const {id:_id,...spec}=declaration;
  void _id;owners[id]=spec.owner;
  adapters[id]=spec;
 }
 // A declaration order that depends on the filesystem would make installation
  // nondeterministic, so the assembled registry is always identity-sorted.
 return Object.fromEntries(Object.entries(adapters).sort(([a],[b])=>a.localeCompare(b)));}
async function loadSharedPolicy(ctx:Pick<Context,'validator'>){
 let raw:unknown;
 try{raw=parse(await readFile(SHARED_POLICY,'utf8'));}catch{throw new AgentRuntimeError('The shared component policy is unavailable.',503);}
 const valid=ctx.validator.validate(raw,REGISTRY_SCHEMA+'#/$defs/registryPolicy');
 if(!valid.valid)throw new AgentRuntimeError('The shared component policy is invalid: '+valid.errors.map(e=>e.path+' '+e.message).join('; '),503);
 return raw as InteractionRegistry;
}

// Read-only interaction evidence surface: the journey projection and every
// native binding check here read records and authorize; nothing writes.
type Context=Pick<ReadContext,'validator'|'schemaDir'|'store'|'authorizationService'>;
export interface InteractionAdapter {
 implemented:boolean;owner:string;capability:string;surface:string;nativeReviewAdapter:string;restoration:string;startInputSchema:string;resultType:string;selectionKinds:string[];
 discovery?:ComponentContract;
 outputs:Record<string,{recordKind:string;schema:string;meaning:string;required:boolean;requiredFor?:string[];accepted:string;selection:Record<string,string>}>;
 relations?:Array<{from:string;path:string;to:string}>;
 dependencies?:Record<string,{adapter:string;resultType:string;invalidatesReview:boolean}>;
}
export async function loadInteractionAdapters(ctx:Pick<Context,'validator'>,path:string|URL=COMPONENTS_DIR){
 const target=typeof path==='string'?path:path instanceof URL?fileURLToPath(path):String(path);
 // A directory is the authored layout; a `.yaml` path is one combined document.
 if(!target.endsWith('.yaml'))return {...await loadSharedPolicy(ctx),adapters:await loadDeclarations(ctx,target)};
 let raw:unknown;
 try{raw=parse(await readFile(target,'utf8'));}catch{throw new AgentRuntimeError('The interaction adapter declaration is unavailable.',503);}
 const valid=ctx.validator.validate(raw,REGISTRY_SCHEMA);
 if(!valid.valid)throw new AgentRuntimeError('The interaction adapter declaration is invalid: '+valid.errors.map(e=>e.path+' '+e.message).join('; '),503);
 return raw as InteractionRegistry;
}
/** Join the existing authorities once for both discovery and dispatch admission.
 * This inspects installation only: it never reads records or grants authority. */
export async function interactionInstallation(ctx:Pick<Context,'validator'|'schemaDir'>,registry:InteractionRegistry){
 const admission=parse(await readFile(new URL('../../../config/agent/component-admission.yaml',import.meta.url),'utf8')) as {requiredProfile:string;legacyComponents:string[];legacyConsentComponents:string[];legacyConsentOperations?:Record<string,string[]>;legacyProvenanceComponents?:string[]};
 if(!ctx.validator.validate(admission,'https://computable-lab.com/schema/computable-lab/workflow/component-admission.schema.yaml').valid)throw new AgentRuntimeError('The component admission policy is unavailable.',503);
 const surfaces=loadDefaultSurfacesRegistry(ctx.schemaDir);
 const consentPolicy=loadOperationConsentPolicy(ctx);
 const catalogue=await loadCapabilityCatalogueDir(new URL('../../../config/journey/capabilities',import.meta.url).pathname,new Set<string>(AGENT_ALLOWED_TOOLS));
 const reviews=object(parse(await readFile(new URL('../../../config/drafting/adapters.yaml',import.meta.url),'utf8'))).adapters;
 const components=Object.entries(registry.adapters).sort(([a],[b])=>a.localeCompare(b)).map(([id,spec])=>{
  const reasons:string[]=[],capability=catalogue.capabilities.find(cap=>cap.capability_id===spec.capability),surface=surfaces.get(spec.surface),review=object(object(reviews)[spec.nativeReviewAdapter]);
  if(!spec.implemented)reasons.push(`Not implemented; owner ${spec.owner}.`);
  else{
   if(!spec.discovery?.provenance&&!admission.legacyProvenanceComponents?.includes(id))reasons.push('Declare the shared origin, capture, version linkage, source access and retrieval contract before admission.');
   if(spec.discovery?.sourceRetrieval&&spec.discovery.provenance?.retrieval!=='authorized-sources')reasons.push('Source retrieval requires the current-source access and exact-version provenance contract.');
   reasons.push(...operationConsentReasons(consentPolicy,spec.discovery,admission.legacyConsentComponents.includes(id),admission.legacyConsentOperations?.[id]??[]));
   if(!admission.legacyComponents.includes(id)&&spec.discovery?.conformanceProfile!==admission.requiredProfile)reasons.push('New components must enroll in '+admission.requiredProfile+'.');
   if(!capability)reasons.push('Capability is not admitted.');
   if(!surface||surface.taskAdapter!==id||!Array.isArray(capability?.surfaces)||!capability.surfaces.includes(spec.surface))reasons.push('Surface does not match the admitted capability/interaction.');
   const workingOnly=review.workingOnly===true && spec.discovery?.recovery?.nativeReview==='working-draft' && spec.discovery.operations?.every(op=>op.acceptance==='user-request');
   const nativeSaves=Array.isArray(review.operations)?review.operations:[];
   const reviewedSelection = review.reviewedSelection === true
     && spec.discovery?.recovery?.nativeReview === 'reviewed-selection'
     && spec.discovery.operations?.some(op => op.acceptance === 'native-save')
     && spec.discovery.operations.every(op => op.acceptance === 'user-request' || (
       op.acceptance === 'native-save' && nativeSaves.includes(op.id)
       && !spec.discovery?.nativeProposal?.operations.includes(op.id)
     ))
     && typeof nativeHandlerType(spec.restoration)?.prototype.save === 'function';
   if((!workingOnly&&!reviewedSelection&&!Object.hasOwn(draftAdapters,spec.nativeReviewAdapter))||!Array.isArray(review.operations)||!review.domain)reasons.push('Native review contract or implementation is not installed.');
   if(!Object.hasOwn(interactionHandlers,spec.restoration))reasons.push('Native restoration handler is not installed.');
   if(spec.discovery?.composition&&typeof nativeHandlerType(spec.restoration)?.prototype.startPorts!=='function')reasons.push('Native composition input owner is not installed.');
   const aiContext=spec.discovery?.aiContext,handler=nativeHandlerType(spec.restoration)?.prototype;
   const continuation=spec.discovery?.continuation;
   if(continuation){
    if(Object.keys(continuation.outputs).length&&typeof handler?.verifyReusableOutput!=='function')reasons.push('Native reusable-output verifier is not installed.');
    if(typeof handler?.inspectEntry!=='function')reasons.push('Native entry-readiness inspector is not installed.');
    for(const [port,output]of Object.entries(continuation.outputs)){
     if(!Object.hasOwn(spec.outputs,port))reasons.push('Continuation names an undeclared output: '+port);
     if(!ctx.validator.hasSchema(output.schema))reasons.push('Continuation output schema is not registered: '+output.schema);
    }
    for(const input of continuation.entry.requiredInputs)if(!Object.hasOwn(spec.discovery?.inputs??{},input))reasons.push('Continuation entry requires an undeclared input: '+input);
    if(new Set(continuation.destinations.map(d=>d.id)).size!==continuation.destinations.length)reasons.push('Continuation identities must be unique.');
    for(const destination of continuation.destinations){
     const consumer=Object.hasOwn(registry.adapters,destination.component)?registry.adapters[destination.component]:undefined;
     if(!consumer)reasons.push('Continuation destination is not declared: '+destination.component);
     else if(!consumer.discovery?.continuation)reasons.push('Continuation destination has no entry contract: '+destination.component);
     else if(typeof nativeHandlerType(consumer.restoration)?.prototype.prepareTransitionEntry!=='function')reasons.push('Continuation destination has no native transition entry: '+destination.component);
     for(const [input,port]of Object.entries(destination.bindings))if(!Object.hasOwn(continuation.outputs,port)||!Object.hasOwn(consumer?.discovery?.inputs??{},input)||consumer?.discovery?.inputs?.[input]?.schema!==continuation.outputs[port]?.schema)reasons.push('Continuation binding has incompatible ports: '+destination.id+'.'+input);
    }
   }
   reasons.push(...nativeProfileReasons(ctx,spec.discovery,handler as unknown as Record<string,unknown>));
   if(spec.discovery?.nativeProposal){try{nativeProposalContract(ctx,id,spec)}catch(error){reasons.push((error as Error).message)}}
   if(aiContext){
    if(!ctx.validator.hasSchema(aiContext.schema))reasons.push('Native AI context schema is not registered.');
    if(typeof handler?.chatContext!=='function')reasons.push('Native AI context owner is not installed.');
    if(aiContext.readTools.length&&typeof handler?.chatReadTools!=='function')reasons.push('Native read-only inspection owner is not installed.');
   }
   const nativeInputSchema=nativeHandlerType(spec.restoration)?.compositionInputSchema;
   const portSchema=object(ctx.validator.getSchema(nativeInputSchema??'')?.schema);
   for(const [name,port] of Object.entries(spec.discovery?.inputs??{}))if(port.phase==='start'&&object(object(portSchema.properties)[name]).$ref!==port.schema)reasons.push('Declared start port does not match its native input owner: '+name);
   const refs=[spec.startInputSchema,...Object.values(spec.outputs).map(o=>o.schema),...Object.values(spec.discovery?.inputs??{}).map(i=>i.schema),...(spec.discovery?.operations??[]).flatMap(o=>[o.requestSchema,...(o.payloadSchema?[o.payloadSchema]:[])])];
   for(const ref of new Set(refs))if(!ctx.validator.hasSchema(ref))reasons.push(`Schema is not registered: ${ref}`);
   for(const [name,output] of Object.entries(spec.outputs)){
    const schema=object(ctx.validator.getSchema(output.schema)?.schema),kind=object(object(schema.properties).kind).const;
    if(typeof kind==='string'&&kind!==output.recordKind)reasons.push(`Output ${name} record kind does not match its schema.`);
    for(const operation of output.requiredFor??[])if(!spec.discovery?.operations?.some(op=>op.id===operation))reasons.push(`Output ${name} requires an undeclared operation: ${operation}`);
   }
   for(const port of spec.discovery?.composition?.completionOutputs??[])if(!Object.hasOwn(spec.outputs,port))reasons.push('Composition completion names an undeclared output: '+port);
   const completedSurfaceFor=spec.discovery?.recovery?.completedSurfaceFor;
   if(completedSurfaceFor&&!Object.hasOwn(spec.outputs,completedSurfaceFor))reasons.push('Completion surface names an undeclared output: '+completedSurfaceFor);
   for(const op of spec.discovery?.operations??[])for(const output of op.produces)if(!Object.hasOwn(spec.outputs,output))reasons.push(`Operation ${op.id} names an undeclared output: ${output}`);
   for(const relation of spec.relations??[])if(!Object.hasOwn(spec.outputs,relation.from)||!Object.hasOwn(spec.outputs,relation.to))reasons.push('Output relation names an undeclared binding.');
   for(const dependency of Object.values(spec.dependencies??{}))if(registry.adapters[dependency.adapter]?.resultType!==dependency.resultType)reasons.push('Dependency does not match a declared result type.');
  }
  return {id,spec,reasons,capability,surface,review,profile:spec.discovery?.conformanceProfile??(admission.legacyComponents.includes(id)?'legacy' as const:'unenrolled' as const)};
 });
 return {components,diagnostics:catalogue.ok?[]:catalogue.diagnostics};
}
export async function interactionAdapter(ctx:Context,id:string){
 const registry=await loadInteractionAdapters(ctx),spec=Object.hasOwn(registry.adapters,id)?registry.adapters[id]:undefined;
 if(!spec)throw new AgentRuntimeError('The interaction adapter is not declared.',422);
 if(!spec.implemented)throw new AgentRuntimeError(`This interaction is not implemented; its owner is ${spec.owner}.`,422);
 const installation=(await interactionInstallation(ctx,registry)).components.find(c=>c.id===id)!;
 if(installation.reasons.length)throw new AgentRuntimeError('The interaction adapter is unavailable: '+installation.reasons.join(' '),422);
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
 let acceptedOperation='';
 if(result.kind==='accepted-draft'&&Object.values(spec.outputs).some(output=>output.requiredFor?.length)){
  const receipt=object((await read(result.review.draftId)).payload),compiled=object(receipt.compiled);
  if(receipt.kind!=='form-draft'||receipt.status!=='accepted'||receipt.revision!==result.review.revision||compiled.reviewHash!==result.review.reviewHash||contentHash(compiled.result)!==contentHash(accepted))throw new AgentRuntimeError('Operation-specific outputs require the exact accepted native receipt.',422);
  acceptedOperation=String(object(object(receipt.input).intent).operation??'');
 }
 if(selected&&!spec.selectionKinds.includes(kind))throw new AgentRuntimeError('The selected record kind is not an admitted material layer for this interaction.',422);
 const references:BoundResult['references']={},records:Record<string,Awaited<ReturnType<typeof read>>>={};
 for(const [name,output] of Object.entries(spec.outputs)){
  const path=selected?output.selection[kind]:output.accepted;
  const recordId=path?at({selected,accepted},path):undefined;
  if(typeof recordId!=='string'||!recordId){if(output.required||output.requiredFor?.includes(acceptedOperation))throw new AgentRuntimeError(`The interaction is missing its ${name} output.`,422);continue}
  const record=await read(recordId),revision=token(record);
  if(object(record.payload).kind!==output.recordKind||!revision||!ctx.validator.validate(record.payload,output.schema).valid)throw new AgentRuntimeError(`The ${name} output has the wrong semantic kind, schema or no observed revision.`,422);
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
