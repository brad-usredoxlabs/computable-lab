import {registryDefinition} from '../registry/labwareTemplates.js';
import type {AppContext} from '../server.js';
import type {FastifyReply} from 'fastify';
import {createRecordHandlers} from '../api/handlers/RecordHandlers.js';
import {makeGetSchemaProperties} from '../schema/composedProperties.js';
import {RoleResolver} from '../security/RoleResolver.js';
import {DEFAULT_CONFIG} from '../config/types.js';
import {object,token} from '../revisions/RecordRevisionService.js';
import {labwarePolicy} from './labwarePolicy.js';

/** Stage the ordinary record owner against FormDraftService's staging store.
 * No scientific write happens here; native Save accepts this exact plan. */
export async function stageLabwareCreation(ctx:AppContext,actor:string,intent:Record<string,unknown>,now:()=>string){
 const valid=ctx.validator.validate(intent,'https://computable-lab.com/schema/computable-lab/labware-creation-intent.schema.yaml');
 if(!valid.valid)throw new Error(valid.errors.map(error=>`${error.path}: ${error.message}`).join('; '));
 const policy=labwarePolicy(ctx),phase=policy.phases[String(intent.phase)];if(!phase)throw new Error('This labware review phase is not declared.');
 const input=object(intent.payload);
 const adopting=intent.phase==='definition' && typeof input.registryTemplate==='string';
 const template=adopting ? registryDefinition(String(input.registryTemplate)) : undefined;
 if(adopting && (!template || Object.keys(input).length!==1)) throw new Error('Choose an available registry template without overrides.');
 const id=template?.recordId ?? String(intent.recordId),payload=template ?? {...input,id};
 if(!template && ((input.id && input.id!==id)||(input.recordId && input.recordId!==id)))throw new Error('The reviewed record identity does not belong to this interaction.');
 const result:Record<string,unknown>={[phase.output]:id};
 if(phase.reference){
  const sourceId=String(intent[phase.reference.output]??''),source=await ctx.store.get(sourceId);
  if(!source||object(source.payload).kind!==phase.reference.type||token(source)!==intent.definitionRevision)throw new Error('The reviewed labware definition changed. Review its current geometry before creating the product.');
  if(!await ctx.authorizationService.canAccess(actor,'read',source))throw new Error('Labware definition access denied.');
  const supplied=object(object(payload)[phase.reference.field]);
  if(supplied.id&&supplied.id!==sourceId)throw new Error('The vendor product points to another labware definition.');
  Object.assign(payload,{[phase.reference.field]:{kind:'record',id:sourceId,type:phase.reference.type}});result[phase.reference.output]=sourceId;
 }
 const checked=ctx.validator.validate(payload,phase.schema);if(!checked.valid)throw new Error(checked.errors.map(error=>`${error.path}: ${error.message}`).join('; '));
 const owner=createRecordHandlers(ctx.store,undefined,ctx.identity,()=>ctx.appConfig?.lab?.materialTracking,ctx.lifecycleEngine,undefined,{
  identityService:{resolveRequestUser:async()=>({userId:actor,isSystem:false})},
  authorizationService:ctx.authorizationService,
  ...(ctx.ownershipPolicyService?{ownershipPolicyService:ctx.ownershipPolicyService}:{}),
  roleResolver:new RoleResolver(ctx.store),
  getAuthoringPolicy:schema=>ctx.lintEngine.authoringPolicyForSchema(schema),
  getPolicySettings:()=>ctx.policyBundleService.resolveSettings(ctx.appConfig?.lab?.policyBundleId??DEFAULT_CONFIG.lab?.policyBundleId??'POL-SANDBOX'),
  getKindLifecycleCoverage:()=>ctx.kindLifecycleRegistry!,
  getSchemaProperties:makeGetSchemaProperties(ctx.schemaRegistry),
 },now).createRecord;
 let status=200;const reply={status(code:number){status=code;return this},code(code:number){status=code;return this},send(value:unknown){return value}} as FastifyReply;
 const saved=await owner({body:{schemaId:phase.recordSchema,payload}} as Parameters<typeof owner>[0],reply);
 if(status>=400||'error' in saved)throw new Error(String(object(saved).message??object(saved).error??'The native labware save was refused.'));
 return result;
}
