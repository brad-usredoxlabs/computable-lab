import type {AppContext} from '../server.js';
import {object,contentHash,RecordRevisionService,revisionRef,type RevisionRef} from '../revisions/RecordRevisionService.js';
import {deriveLocalEdits,effectiveLocalMethod,localMethodPolicy,sourceRoles,type LocalSubstitution,type SourceRole} from './LocalMethod.js';

/** A staging-store capability, shared by the native protocol save adapter.
 * Saving this local artifact never rewrites the source or an earlier method. */
export async function stageLocalMethod(ctx:AppContext,actor:string,args:{sourceId:string;sourceRevision:RevisionRef;source:Record<string,unknown>;working:Record<string,unknown>;review:Record<string,unknown>;roles?:SourceRole[];runId:string;branchResolution?:unknown[];publication?:Record<string,unknown>},now:()=>string){
 const policy=localMethodPolicy(),valid=ctx.validator.validate(args.review,policy.reviewSchema);
 if(!valid.valid)throw new Error('Local method review: '+JSON.stringify(valid.errors));
 for(const key of new Set([...Object.keys(args.source),...Object.keys(args.working)]))if(key!=='steps'&&!policy.metadataFields.includes(key)&&contentHash(args.source[key])!==contentHash(args.working[key]))throw new Error('Local edits cannot change source identity or lifecycle fields: '+key);
 const revisions=new RecordRevisionService(ctx.store,now);
 const read=async(id:string)=>{const record=await ctx.store.get(id);if(!record||!await ctx.authorizationService.canAccess(actor,'read',record))throw new Error('A local method dependency is unavailable.');return record};
 const pin=async(id:string,kinds:string[])=>{const record=await read(id),kind=String(object(record.payload).kind);if(!kinds.includes(kind))throw new Error('Choose a concept or formulation for a method; physical instances and lots belong to run bindings.');return {...{kind:'record' as const,type:kind,id},revisionRef:revisionRef((await revisions.capture(record,actor,'derivation')).recordId)}};
 const substitutions:LocalSubstitution[]=[];
 for(const entry of args.review.substitutions as LocalSubstitution[]){if(entry.material_ref.kind!=='record')throw new Error('Choose a saved local material or formulation identity.');let ref;if(entry.material_ref.revisionRef){await read(entry.material_ref.id);const revision=await revisions.read(entry.material_ref.revisionRef,entry.material_ref.id);if(!await ctx.authorizationService.canAccess(actor,'read',revision)||!policy.materialKinds.includes(String(revision.payload.snapshot.kind)))throw new Error('The pinned formulation is unavailable or is a physical instance.');ref={kind:'record' as const,type:String(revision.payload.snapshot.kind),id:entry.material_ref.id,revisionRef:revisionRef(revision.recordId)}}else ref=await pin(entry.material_ref.id,policy.materialKinds);substitutions.push({...entry,material_ref:ref})}
 const metadata=Object.fromEntries(policy.metadataFields.filter(key=>contentHash(args.source[key])!==contentHash(args.working[key])&&Object.hasOwn(args.working,key)).map(key=>[key,args.working[key]]));
 const method={version:1,rationale:String(args.review.rationale),edits:deriveLocalEdits(args.source,args.working,String(args.review.rationale)),sourceSteps:(args.source.steps as Array<{stepId:string}>).map(step=>step.stepId),sourceRoles:sourceRoles(args.source,args.roles),metadata,...(args.review.executionEvidence?{executionEvidence:args.review.executionEvidence}:{}),origin:await pin(String(args.review.originId??args.runId),policy.originKinds)};
 if(typeof args.review.legacyAdaptationId==='string'){
  const legacy=await read(args.review.legacyAdaptationId),payload=object(legacy.payload),canonical=object((await revisions.read(args.sourceRevision,args.sourceId)).payload.snapshot);
  if(payload.kind!=='protocol'||object(payload.source).type!==policy.legacySourceType||object(object(payload.source).ref).id!==object(object(canonical.source).ref).id)throw new Error('The selected legacy adaptation does not derive from this source family.');
  const normalized=(steps:unknown)=>Array.isArray(steps)?steps.map(step=>{const copy={...object(step)};delete copy.ordinal;return copy}):steps;
  if(policy.legacyComparableFields.some(field=>contentHash(field==='steps'?normalized(payload[field]):payload[field])!==contentHash(field==='steps'?normalized(args.working[field]):args.working[field])))throw new Error('Reviewed migration must retain the legacy adaptation steps. Load that adaptation and review it before saving.');
  Object.assign(method,{legacyAdaptation:await pin(legacy.recordId,['protocol'])});
 }
 const supersedes=typeof args.review.supersedesId==='string'?(args.review.supersedesRevisionRef?{kind:'record' as const,type:'local-protocol',id:args.review.supersedesId,revisionRef:args.review.supersedesRevisionRef as RevisionRef}:await pin(args.review.supersedesId,['local-protocol'])):undefined;
 if(supersedes?.revisionRef){const snapshot=await revisions.read(supersedes.revisionRef,supersedes.id);if(!await ctx.authorizationService.canAccess(actor,'read',snapshot))throw new Error('Prior local method revision is unavailable.');}
 if(supersedes&&object(object((await read(supersedes.id)).payload).inherits_from).id!==args.sourceId)throw new Error('The prior local method belongs to another source procedure.');
 const payload={kind:'local-protocol',protocolLayer:'lab',recordId:policy.prefix+contentHash({actor,source:args.sourceRevision,method,substitutions,supersedes,branchResolution:args.branchResolution,...(args.publication?{publication:args.publication}:{})}).slice(0,policy.identityLength),title:args.working.title===args.source.title?String(args.source.title)+' (local method)':String(args.working.title),createdBy:actor,status:'draft',inherits_from:{kind:'record',type:'protocol',id:args.sourceId,revisionRef:args.sourceRevision},overrides:{substitutions},method,...(args.branchResolution?{branch_resolution:args.branchResolution}:{}),...(supersedes?{supersedes}:{}),...(args.publication?{publication:{...args.publication,effectiveHash:''}}:{})};
 const effective=effectiveLocalMethod(args.source,payload);
 if(payload.publication)payload.publication.effectiveHash=contentHash(effective.protocol);
 const shape=ctx.validator.validate(effective.protocol,'https://computable-lab.com/schema/computable-lab/protocol.schema.yaml');
 if(!shape.valid)throw new Error('Effective local method: '+JSON.stringify(shape.errors));
 const prior=await ctx.store.get(payload.recordId);
 if(prior){if(contentHash(prior.payload)!==contentHash(payload)||!await ctx.authorizationService.canAccess(actor,'read',prior))throw new Error('The saved local method changed. Start a new review.')}else{const saved=await ctx.store.create({envelope:{recordId:payload.recordId,schemaId:policy.schema,payload}});if(!saved.success)throw new Error(saved.error+' '+JSON.stringify(saved.validation??saved.lint))}
 const saved=(await ctx.store.get(payload.recordId))!,revision=await revisions.capture(saved,actor,'derivation');
 return {localProtocolId:saved.recordId,localProtocolRevisionRef:revisionRef(revision.recordId),localProtocolTitle:payload.title,localProtocolStepCount:(effective.protocol.steps as unknown[]).length,localMethodReview:{rationale:method.rationale,...effective}};
}
