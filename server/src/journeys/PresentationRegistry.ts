import {readFileSync,readdirSync} from 'node:fs';
import {parse} from 'yaml';
import type {AppContext} from '../server.js';
import {evaluatePredicate} from '../lint/PredicateEvaluator.js';
import type {Predicate} from '../lint/types.js';
import {interactionInstallation,loadInteractionAdapters} from '../agent-runtime/InteractionAdapters.js';
import {factReaders} from './JourneyFacts.js';
import type {FactSet,JourneyView} from './types.js';
export const presentationSchema='https://computable-lab.com/schema/computable-lab/workflow/journey-presentation.schema.yaml';
export interface Definition {version:1;taskView?:'primary-action'|'all-components';id:string;required:boolean;factReader:string;factSchema:string;contextSchema:string;title:string;steps:Record<string,{label:string;description:string;board:string;adapter:string;operations:string[];completion:Predicate;claims:string[];recovery:string[];faults:{applicable:string[];inapplicable:Record<string,string>};revision:{consumes:string[];owner:string;annotationReuse:boolean}}>}
export const definitions=():Definition[]=>readdirSync(new URL('../../../config/journey/presentation/',import.meta.url)).filter(n=>n.endsWith('.yaml')).sort().map(n=>parse(readFileSync(new URL('../../../config/journey/presentation/'+n,import.meta.url),'utf8')));
export const boardManifest=()=>parse(readFileSync(new URL('../../../config/journey/boards.yaml',import.meta.url),'utf8')) as {version:1;boards:Array<{id:string;surface:string;adapter:string}>};
/** A step whose declared revision consumes a parent action is a child-role
 * step: it is emitted only in child lanes (parentStepId), never in the main
 * skeleton. This is declaration data, not a hard-coded component list. */
export const isChildRoleStep=(step:Definition['steps'][string]):boolean=>step.revision.consumes.some(c=>c.startsWith('parent.'));
/** The main-lane step skeleton, in declared order: every declared step except
 * child-role steps. Fact readers derive their step order from this, never from
 * a hard-coded array. */
export const mainStepOrder=(definition:Definition):string[]=>Object.keys(definition.steps).filter(id=>!isChildRoleStep(definition.steps[id]!));
/** Conformance check, the inverse of the undeclared-milestone throw: every
 * declared main step must be emitted by the fact reader. A declared step the
 * reader silently drops is a journey map hole, not a projection. */
export function assertStepConformance(definition:Definition,facts:FactSet):void{
 const emitted=new Set(facts.lanes.flatMap(l=>l.steps).map(s=>s.component));
 const missing=mainStepOrder(definition).filter(id=>!emitted.has(id));
 if(missing.length)throw new Error('Journey fact reader did not emit declared milestones: '+missing.join(', '));
}
/** Only presentation consumes these predicates. They grant no admission or execution. */
export function projectJourney(definition:Definition,facts:FactSet):JourneyView {
 const lanes=facts.lanes.map(lane=>({...lane,steps:lane.steps.map(f=>{
  const declaration=definition.steps[f.component];if(!declaration)throw new Error('Undeclared journey milestone: '+f.component);
  const completion=f.verified&&evaluatePredicate(declaration.completion,f).result?'saved' as const:(f.pendingChanges??0)>0?'draft' as const:'absent' as const;
  const status=f.cancelled?'cancelled' as const:completion==='saved'?'completed' as const:f.execution==='failed'||f.freshness!=='current'?'attention' as const:f.waiting?'waiting' as const:f.current?'current' as const:'expected' as const;
  const {verified:_verified,current:_current,waiting:_waiting,cancelled:_cancelled,component:_component,...rest}=f;
  return {...rest,label:declaration.label,description:declaration.description,board:declaration.board,completion,status};
 })}));
 const current= facts.lanes.flatMap(l=>l.steps).find(s=>s.current);
 return {id:facts.id,definitionId:definition.id,definitionVersion:definition.version,title:facts.title,status:facts.cancelled?'cancelled':facts.completed&&lanes.flatMap(l=>l.steps).every(s=>s.freshness==='current')?'completed':'active',lanes,...(current?{currentStepId:current.id}:{})};
}
/** Installation is independent of any actor, scientific records or request readiness. */
export async function validateJourneyInstallation(ctx:Pick<AppContext,'validator'|'schemaDir'>,items=definitions()){
 const registry=await loadInteractionAdapters(ctx),installed=await interactionInstallation(ctx,registry),manifest=boardManifest(),ids=new Set<string>();
 return items.map(def=>{
  const reasons:string[]=[];const valid=ctx.validator.validate(def,presentationSchema);if(!valid.valid)return {id:String(def.id??'invalid'),required:def.required===true,installed:false,reasons:['Invalid journey declaration: '+JSON.stringify(valid.errors)]};
  if(!Object.hasOwn(factReaders,def.factReader))reasons.push('Fact reader is not installed.');
  if(ids.has(def.id))reasons.push('Duplicate journey id.');ids.add(def.id);
  if(!ctx.validator.hasSchema(def.factSchema))reasons.push('Fact schema is not installed.');
  if(!ctx.validator.hasSchema(def.contextSchema))reasons.push('Context schema is not installed.');
  for(const [id,step] of Object.entries(def.steps??{})){
   const owner=installed.components.find(c=>c.id===step.adapter),board=manifest.boards.find(b=>b.id===step.board);
   if(!board||board.adapter!==step.adapter||board.surface!==owner?.spec.surface)reasons.push(id+': board does not match its native owner.');
   if(!owner||owner.reasons.length)reasons.push(id+': native owner is unavailable.');
   for(const op of step.operations)if(!owner?.spec.discovery?.operations?.some(o=>o.id===op))reasons.push(id+': unknown native operation '+op);
   if(step.revision.owner!==step.adapter)reasons.push(id+': revision owner must be the native owner.');
   if(!step.faults.applicable.length&&!Object.keys(step.faults.inapplicable).length)reasons.push(id+': recovery qualification is undeclared.');
  }
  return {id:def.id,required:def.required,installed:reasons.length===0,reasons};
 });
}
export async function assertRequiredJourneys(ctx:Pick<AppContext,'validator'|'schemaDir'>){const invalid=(await validateJourneyInstallation(ctx)).filter(d=>d.required&&!d.installed);if(invalid.length)throw new Error('Required journey installation failed: '+JSON.stringify(invalid));}
