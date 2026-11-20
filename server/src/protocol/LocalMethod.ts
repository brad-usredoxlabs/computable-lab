import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import {object,contentHash} from '../revisions/RecordRevisionService.js';
import {type BranchAxisLike,type BranchResolutionEntry} from './BranchResolver.js';
import {applyOps,type ProtocolEditOp} from './ProtocolEditCore.js';
type Payload=Record<string,unknown>;
type Step=Payload&{stepId:string};
export interface LocalEdit {operation:ProtocolEditOp;rationale:string;insertedStepId?:string}
export interface SourceRole {role:string;label:string;stepIds:string[]}
export interface LocalSubstitution extends Payload {role:string;material_ref:{kind:string;id:string;label?:string;type?:string;revisionRef?:{id:string}};rationale:string;sourceStepIds?:string[];quantity?:Payload;compatibility?:{status:string;assumptions:string[]}}
export const localMethodPolicy=()=>parse(readFileSync(new URL('../../../config/drafting/local-method.yaml',import.meta.url),'utf8')) as {schema:string;reviewSchema:string;prefix:string;identityLength:number;materialKinds:string[];originKinds:string[];metadataFields:string[];substitutionPaths:string[];reviewedCompatibilityStates:string[];forbiddenStepFields:string[];legacySourceType:string;quantityNote:string;legacyComparableFields:string[];reviewRequiredMessage:string};
const stepsOf=(payload:Payload)=>Array.isArray(payload.steps)?payload.steps as Step[]:[];
const same=(a:unknown,b:unknown)=>contentHash(a)===contentHash(b);

/** Record the actual native working-draft delta, using the same operation
 * interpreter as the human/AI editor. Insert identities are already minted by
 * native working-draft acceptance, never invented again on reload. */
export function deriveLocalEdits(source:Payload,working:Payload,rationale:string):LocalEdit[]{
 const desired=stepsOf(working),original=stepsOf(source);
 for(const step of desired)for(const field of localMethodPolicy().forbiddenStepFields)if(Object.hasOwn(step,field))throw new Error('Execution facts belong to run history, not a reusable local method: '+field);
 if(!desired.length||new Set(desired.map(step=>step.stepId)).size!==desired.length)throw new Error('A local method needs unique stable step identities and at least one step.');
 const edits:LocalEdit[]=[];let current={...source};
 const append=(operation:ProtocolEditOp,insertedStepId?:string)=>{const edit={operation,rationale,...(insertedStepId?{insertedStepId}:{})};current=applyOps(current,[operation],insertedStepId?{mint:()=>insertedStepId}:{});edits.push(edit)};
 for(const step of desired)if(!original.some(old=>old.stepId===step.stepId))append({op:'step_insert',afterStepId:stepsOf(current).at(-1)!.stepId,kind:'other',label:String(step.label??step.stepId),description:String(step.description??step.label??step.stepId)},step.stepId);
 for(const step of desired){const existing=stepsOf(current).find(old=>old.stepId===step.stepId)!;const strip=(value:Step)=>{const copy={...value};delete copy.ordinal;return copy};if(!same(strip(existing),strip(step)))append({op:'step_replace',stepId:step.stepId,replacement:step})}
 for(const step of original)if(!desired.some(next=>next.stepId===step.stepId))append({op:'step_delete',stepId:step.stepId});
 for(let index=0;index<desired.length;index++){const id=desired[index]!.stepId;if(stepsOf(current)[index]?.stepId===id)continue;append({op:'step_move',stepId:id,...(index?{afterStepId:desired[index-1]!.stepId}:{beforeStepId:stepsOf(current)[0]!.stepId})})}
 if(!same(stepsOf(current).map((step,i)=>({...step,ordinal:i+1})),desired.map((step,i)=>({...step,ordinal:i+1}))))throw new Error('The reviewed operations do not reproduce the native working draft.');
 return edits;
}

export function sourceRoles(source:Payload,resources:SourceRole[]=[]):SourceRole[]{
 const declared=Array.isArray(object(source.roles).materialRoles)?object(source.roles).materialRoles as Payload[]:[];
 const nativeIds=new Set([...declared.map(row=>String(row.roleId)),...stepsOf(source).flatMap(step=>[object(step.material).materialRole,...(Array.isArray(object(step.intent).materialNeeds)?object(step.intent).materialNeeds as Payload[]:[]).map(need=>need.need)]).filter((id):id is string=>typeof id==='string')]);
 const roles=new Map(resources.filter(role=>!nativeIds.size||nativeIds.has(role.role)).map(role=>[role.role,structuredClone(role)]));
 for(const row of Array.isArray(object(source.roles).materialRoles)?object(source.roles).materialRoles as Payload[]:[]){const id=String(row.roleId);if(!roles.has(id))roles.set(id,{role:id,label:String(row.description??id),stepIds:[]})}
 for(const step of stepsOf(source)){
  const ids=[object(step.material).materialRole,...(Array.isArray(object(step.intent).materialNeeds)?object(step.intent).materialNeeds as Payload[]:[]).map(need=>need.need)];
  for(const id of ids)if(typeof id==='string'){const role=roles.get(id)??{role:id,label:id,stepIds:[]};if(!role.stepIds.includes(step.stepId))role.stepIds.push(step.stepId);roles.set(id,role)}
 }
 return [...roles.values()];
}

/** One effective view for source workbench, saved local records and native
 * localization. Branch selection precedes local edits. No writes or inference. */
export function effectiveLocalMethod(source:Payload,local:Payload){
 const method=object(local.method),hasMethod=method.version===1,diagnostics:string[]=[];
 let base=structuredClone(source);
 // This is a derived local draft; source lifecycle evidence stays on its pin.
 delete base.lifecycleId;base.state='draft';const axes=source.branch_axes as BranchAxisLike[]|undefined,resolution=local.branch_resolution as BranchResolutionEntry[]|undefined;
 try{
 if(axes?.length&&!resolution?.length)throw new Error('Resolve the source branches before local edits.');
 if(axes?.length&&resolution?.length){
  for(const entry of resolution){const axis=axes.find(axis=>axis.axisId===entry.axisId);if(!axis||!entry.matched||!entry.branchIds?.length||entry.branchIds.some(id=>!axis.conditions?.some(condition=>condition.id===id)))throw new Error('Invalid source branch resolution.');}
  base.steps=stepsOf(base).filter(step=>axes.every(axis=>{
   const controlled=new Set((axis.conditions??[]).flatMap(condition=>condition.then_stepIds??[]));
   if(!controlled.has(step.stepId)||axis.shared_stepIds?.includes(step.stepId))return true;
   const entry=resolution.find(entry=>entry.axisId===axis.axisId);if(!entry)throw new Error('Resolve every applicable source branch before local edits.');
   return (axis.conditions??[]).some(condition=>entry.branchIds?.includes(condition.id)&&condition.then_stepIds?.includes(step.stepId));
  }));
 }
 }catch(error){if(hasMethod)throw error;diagnostics.push('Legacy branch selection needs review; displayed source instructions are not a realized local method: '+(error as Error).message)}
 const selectedSourceIds=stepsOf(base).map(step=>step.stepId);
 if(hasMethod){
  if(!same(method.sourceSteps,stepsOf(base).map(step=>step.stepId)))throw new Error('The local method source steps differ from its pinned source selection.');
  for(const edit of method.edits as LocalEdit[])base=applyOps(base,[edit.operation],edit.insertedStepId?{mint:()=>edit.insertedStepId!}:{});
  base={...base,...object(method.metadata),steps:stepsOf(base).map((step,i)=>({...step,ordinal:i+1}))};
 }else if(Array.isArray(object(local.overrides).parameters)&&(object(local.overrides).parameters as unknown[]).length)diagnostics.push('This legacy method retains local actions without reviewed step correspondence. The displayed source instructions require local-method review before realization.');
 const sourceIds=new Set(selectedSourceIds),substitutions=(object(local.overrides).substitutions??[]) as LocalSubstitution[],declaredRoles=sourceRoles(base,(method.sourceRoles??[]) as SourceRole[]);
 const materialRoles=Array.isArray(object(base.roles).materialRoles)?[...object(base.roles).materialRoles as Payload[]]:[];
 const scope=new Map<string,string>();
 for(const substitution of substitutions){
  const role=declaredRoles.find(role=>role.role===substitution.role);
  if(!role){if(hasMethod)throw new Error('The substituted role is not declared by the pinned source.');diagnostics.push('Unmatched legacy substitution: '+substitution.role);continue}
  const affected=substitution.sourceStepIds??(role.stepIds.length?role.stepIds.filter(id=>stepsOf(base).some(step=>step.stepId===id)):stepsOf(base).map(step=>step.stepId));
  for(const id of affected){if(!stepsOf(base).some(step=>step.stepId===id))throw new Error('A substitution targets a step outside the effective method.');const key=id+'\0'+role.role;if(scope.has(key))throw new Error('Conflicting material substitutions target the same step and role.');scope.set(key,substitution.material_ref.id)}
  if(!substitution.sourceStepIds){const index=materialRoles.findIndex(row=>row.roleId===role.role),row={...(materialRoles[index]??{roleId:role.role,description:role.label}),allowedMaterialIds:[substitution.material_ref.id]};if(index<0)materialRoles.push(row);else materialRoles[index]=row}
  base.steps=stepsOf(base).map(step=>{if(!affected.includes(step.stepId))return step;let next={...step};for(const path of localMethodPolicy().substitutionPaths)if(object(next[path]).materialRole===role.role)next={...next,[path]:{materialId:substitution.material_ref.id}};return next});
  if(substitution.quantity)diagnostics.push(localMethodPolicy().quantityNote);
  if(substitution.compatibility?.status==='unresolved')diagnostics.push('Compatibility remains unresolved for '+role.label+': '+substitution.compatibility.assumptions.join('; '));
 }
 if(substitutions.some(substitution=>!localMethodPolicy().reviewedCompatibilityStates.includes(substitution.compatibility?.status??'')))diagnostics.push(localMethodPolicy().reviewRequiredMessage);
 if(materialRoles.length)base.roles={...object(base.roles),materialRoles};
 const stepOrigins=stepsOf(base).map(step=>({stepId:step.stepId,origin:sourceIds.has(step.stepId)?'source':'local',...(sourceIds.has(step.stepId)?{sourceStepId:step.stepId}:{})}));
 const protocol:Payload={...base,title:local.title??base.title};
 return {protocol,requiresReview:substitutions.some(substitution=>!localMethodPolicy().reviewedCompatibilityStates.includes(substitution.compatibility?.status??''))||(!hasMethod&&diagnostics.length>0),stepOrigins,omittedStepIds:[...sourceIds].filter(id=>!stepsOf(base).some(step=>step.stepId===id)),substitutions,diagnostics,legacy:!hasMethod};
}
