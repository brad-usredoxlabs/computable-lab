import type {AppContext} from '../server.js';
import type {ComponentContract,InteractionAdapter} from './InteractionAdapters.js';
import {AgentRuntimeError} from './AgentTaskRuntime.js';
import {contentHash,object} from '../revisions/RecordRevisionService.js';
import {portableSchema} from '../schema/portableSchema.js';

export const NATIVE_AI_PROFILE='native-ai-v1';
export const NATIVE_CONTEXT_SCHEMA='https://computable-lab.com/schema/computable-lab/workflow/native-ai-context.schema.yaml';
export interface NativeProposalDeclaration {
 operations:string[];
 instruction:string;
 readyMessage:string;
 contextSources?:Array<'protocolLibrary'|'runExecution'>;
}
export interface NativeProposalContract {
 component:string;
 fingerprint:string;
 instruction:string;
 readyMessage:string;
 contextSources:Array<'protocolLibrary'|'runExecution'>;
 schema:Record<string,any>;
}

/** Only reviewable native-save operations enter the model's proposal tool.
 * Queuing may be reviewed here; execution continues to use the native Run act. */
export function nativeProposalContract(ctx:Pick<AppContext,'validator'>,component:string,spec:InteractionAdapter):NativeProposalContract|null {
 const declaration=spec.discovery?.nativeProposal;if(!declaration)return null;
 const operations=declaration.operations.map(id=>{
  const operation=spec.discovery?.operations?.find(op=>op.id===id);
  if(!operation?.payloadSchema||operation.acceptance!=='native-save'||operation.effects.some(effect=>['deployment','external_disclosure'].includes(effect)))throw new AgentRuntimeError('Native proposal operation is not an installed reviewable save: '+id,503);
  return operation;
 });
 const bundled=portableSchema(ctx,operations.map(op=>op.payloadSchema!));
 const schema={$defs:bundled.$defs,oneOf:operations.map((op,index)=>({allOf:[bundled.anyOf[index],{type:'object',required:['operation'],properties:{operation:{const:op.id}}}]}))};
 return {component,schema,fingerprint:contentHash({component,declaration,operations,schema}),instruction:declaration.instruction,readyMessage:declaration.readyMessage,contextSources:declaration.contextSources??[]};
}

export function validateNativeProposal(ctx:Pick<AppContext,'validator'>,spec:InteractionAdapter,raw:unknown){
 const intent=object(raw),declaration=spec.discovery?.nativeProposal;
 const operation=declaration?.operations.includes(String(intent.operation))?spec.discovery?.operations?.find(op=>op.id===intent.operation):undefined;
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||!operation?.payloadSchema||operation.acceptance!=='native-save')throw new AgentRuntimeError('The proposal operation is not declared for this native review.',422);
 const checked=ctx.validator.validate(raw,operation.payloadSchema);
 if(!checked.valid)throw new AgentRuntimeError('Invalid native proposal: '+checked.errors.map(error=>error.path+' '+error.message).join('; '),422);
}

export function validateNativeProposalRequest(ctx:Pick<AppContext,'validator'>,spec:InteractionAdapter,state:{revision:number;activeTaskId?:string|null},task:{taskId:string;currentActionId?:string},action:{actionId:string;status:string},raw:unknown){
 const request=object(raw),shape=ctx.validator.validate(raw,'https://computable-lab.com/schema/computable-lab/workflow/native-creation-task.schema.yaml');
 if(!shape.valid)throw new AgentRuntimeError('Invalid native review request.',400);
 if(state.activeTaskId!==task.taskId||request.taskId!==task.taskId||task.currentActionId!==action.actionId||request.actionId!==action.actionId||request.expectedRevision!==state.revision||action.status!=='pending')throw new AgentRuntimeError('The native proposal is not bound to the current task and revision.',409);
 validateNativeProposal(ctx,spec,request.intent);
}

/** Admission is not certification. Qualification results are supplied by the
 * test runner, never by a manifest boolean or a browser success flag. */
export function nativeProfileReasons(ctx:Pick<AppContext,'validator'>,contract:ComponentContract|undefined,handler:Record<string,unknown>|undefined):string[]{
 if(contract?.conformanceProfile!==NATIVE_AI_PROFILE)return [];
 const reasons:string[]=[];
 if(!contract.aiContext||!contract.nativeProposal||!contract.qualification)reasons.push('The native AI profile requires context, proposal and qualification declarations.');
 if(!ctx.validator.hasSchema(NATIVE_CONTEXT_SCHEMA))reasons.push('The shared native evidence schema is not installed.');
 for(const name of ['start','chatContext','chatReadTools','compileReview','review','update','reject','save','restoreRead'])if(typeof handler?.[name]!=='function')reasons.push('Native AI profile method is not installed: '+name);
 return reasons;
}
