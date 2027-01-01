import {afterEach,expect,it} from 'vitest';
import {create,recordHarness} from '../contracts/recordHarness.js';
import {draftSource} from '../ingestion/__fixtures__/reviewedSource.js';
import {FormDraftService} from '../drafts/FormDraftService.js';
import {object,type RevisionRef} from '../revisions/RecordRevisionService.js';
import {readRunProtocolView,readProtocolMethod} from './RunProtocolView.js';
const fixtures:Array<Awaited<ReturnType<typeof recordHarness>>>=[];
afterEach(async()=>{await Promise.all(fixtures.splice(0).map(f=>f.close()))});
const actor='USR-CONTRACT',runId='RUN-LOCAL';
const tuple=(draft:{draftId:string;revision:number;reviewHash:string})=>({draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash});
async function setup(){const h=await recordHarness();fixtures.push(h);await create(h.ctx,'run',{kind:'run',recordId:runId,title:'Local method run',status:'planned',createdBy:actor});const source=await draftSource(h.ctx,actor,runId);return {...h,...source,native:new FormDraftService(h.ctx,actor)}}
it('reviews and saves a local edit, insertion and reorder without publishing them as global source steps',async()=>{
 const f=await setup(),original=structuredClone(f.view.preview!.draft),draft=structuredClone(original);
 draft.steps[0]!.description='Use the reviewed local preparation';draft.steps.push({stepId:'local-wash',ordinal:3,kind:'other',label:'Additional wash',description:'Wash with the reviewed local buffer.'});
 draft.steps=[draft.steps[1]!,draft.steps[2]!,draft.steps[0]!];
 await f.engine.run(actor,runId,{operation:'edit',sourceId:f.view.source.id,sourceToken:f.view.sourceToken,expectedToken:f.view.token,draft});
 const edited=await f.engine.get(actor,runId),compiled=await f.native.compile({adapter:'protocol-workbench',intent:{operation:'save-protocol-workbench',runId,workbenchToken:edited.token,reviewedSourceContext:true,localMethod:{rationale:'Local preparation and additional wash',substitutions:[]}}});
 expect(compiled.canAccept,JSON.stringify(compiled.diagnostics)).toBe(true);expect(await f.ctx.store.list({kind:'local-protocol'})).toEqual([]);
 const saved=await f.native.accept(tuple(compiled)),local=object((await f.ctx.store.get(String(saved.localProtocolId)))!.payload),source=object((await f.ctx.store.get(String(saved.procedureId)))!.payload);
 expect(source.steps).toEqual(original.steps);expect(local.kind).toBe('local-protocol');expect(object(local.inherits_from)).toMatchObject({id:saved.procedureId,revisionRef:saved.procedureRevisionRef});expect(object(local.method).rationale).toBe('Local preparation and additional wash');
 expect((object(local.method).edits as unknown[]).length).toBeGreaterThan(1);
 const handoff=await f.native.compile({adapter:'workstate',intent:{operation:'compose-workstate',tabs:[{surface:'run-plan',target:{recordId:runId},protocol:{savedReviewId:compiled.draftId,attach:true}}],activeTab:{index:0}}});
 expect(handoff.canAccept,JSON.stringify(handoff.diagnostics)).toBe(true);await f.native.accept(tuple(handoff));
 const view=await readRunProtocolView(f.ctx,actor,runId,String(saved.localProtocolId));expect(view.revisionRef).toEqual(saved.localProtocolRevisionRef);expect(object(view.protocol.payload).steps).toEqual(draft.steps.map((step,i)=>({...step,ordinal:i+1})));
 expect(object((await f.ctx.store.get(String(saved.procedureId)))!.payload).steps).toEqual(original.steps);
},30000);
it('keeps the same review retry idempotent and gives a changed local recipe a new immutable identity',async()=>{
 const f=await setup();const compile=async(rationale:string)=>f.native.compile({adapter:'protocol-workbench',intent:{operation:'save-protocol-workbench',runId,workbenchToken:f.view.token,reviewedSourceContext:true,localMethod:{rationale,substitutions:[]}}});
 const first=await compile('First reviewed method');expect(first.canAccept,JSON.stringify(first.diagnostics)).toBe(true);const saved=await f.native.accept(tuple(first));expect(await f.native.accept(tuple(first))).toEqual(saved);
 const second=await compile('A distinct reviewed local method');expect(second.canAccept,JSON.stringify(second.diagnostics)).toBe(true);const changed=await f.native.accept(tuple(second));expect(changed.procedureId).toBe(saved.procedureId);expect(changed.localProtocolId).not.toBe(saved.localProtocolId);expect(changed.localProtocolRevisionRef).not.toEqual(saved.localProtocolRevisionRef);expect(await f.ctx.store.list({kind:'local-protocol'})).toHaveLength(2);
},30000);
it('rejects empty rationale and uncontrolled quantity units before creating any local method',async()=>{
 const f=await setup(),base={operation:'save-protocol-workbench',runId,workbenchToken:f.view.token,reviewedSourceContext:true};
 const compiled=await f.native.compile({adapter:'protocol-workbench',intent:{...base,localMethod:{rationale:'',substitutions:[]}}});expect(compiled.canAccept).toBe(false);expect(await f.ctx.store.list({kind:'local-protocol'})).toEqual([]);
 const bad=await f.native.compile({adapter:'protocol-workbench',intent:{...base,localMethod:{rationale:'Reviewed substitution',substitutions:[{role:'buffer',material_ref:{kind:'record',type:'material',id:'MAT-in-house'},rationale:'Use in-house formulation',quantity:{value:10,unit:'arbitrary',dimension:'volume'},compatibility:{status:'unresolved',assumptions:['Compatibility needs confirmation']}}]}}});expect(bad.canAccept).toBe(false);expect(await f.ctx.store.list({kind:'protocol'})).toEqual([]);
},30000);
it('pins the selected formulation and quantity while retaining unresolved compatibility and source instructions',async()=>{
 const f=await setup();await create(f.ctx,'material',{kind:'material',id:'MAT-INHOUSE',name:'In-house binding buffer',domain:'reagent'});
 const review={rationale:'Use our saved in-house formulation',substitutions:[{role:'mat-buffer',material_ref:{kind:'record',type:'material',id:'MAT-INHOUSE'},rationale:'The lab uses this formulation',quantity:{value:10,unit:'mL',dimension:'volume'},compatibility:{status:'unresolved',assumptions:['Composition and binding suitability need confirmation.']}}]};
 const compiled=await f.native.compile({adapter:'protocol-workbench',intent:{operation:'save-protocol-workbench',runId,workbenchToken:f.view.token,reviewedSourceContext:true,localMethod:review}});expect(compiled.canAccept,JSON.stringify(compiled.diagnostics)).toBe(true);
 const saved=await f.native.accept(tuple(compiled)),local=object((await f.ctx.store.get(String(saved.localProtocolId)))!.payload);
 expect(object(local.overrides).substitutions).toMatchObject([{quantity:{value:10,unit:'mL',dimension:'volume'},material_ref:{id:'MAT-INHOUSE',revisionRef:{type:'record-revision'}},compatibility:review.substitutions[0]!.compatibility}]);
 const material=(await f.ctx.store.get('MAT-INHOUSE'))!;await f.ctx.store.update({envelope:{...material,payload:{...object(material.payload),name:'A newer formulation head'}},actor});
 const view=await readProtocolMethod(f.ctx,actor,String(saved.localProtocolId),saved.localProtocolRevisionRef as RevisionRef);
 expect(view.localMethod?.materials[0]?.label).toBe('In-house binding buffer');expect(view.localMethod?.diagnostics.join(' ')).toMatch(/unresolved/);expect(object(view.protocol.payload).steps).toEqual(f.view.preview!.draft.steps);expect(object(object(view.protocol.payload).roles).materialRoles).toMatchObject([{roleId:'mat-buffer',allowedMaterialIds:['MAT-INHOUSE']}]);
 await expect(readProtocolMethod(f.ctx,'USR-OTHER',String(saved.localProtocolId),saved.localProtocolRevisionRef as RevisionRef)).rejects.toThrow(/unavailable/);
},30000);
it('authors a new local version through native review and keeps the earlier pinned method intact',async()=>{
 const f=await setup();const first=await f.native.compile({adapter:'protocol-workbench',intent:{operation:'save-protocol-workbench',runId,workbenchToken:f.view.token,reviewedSourceContext:true,localMethod:{rationale:'Initial localized version',substitutions:[]}}});expect(first.canAccept,JSON.stringify(first.diagnostics)).toBe(true);const saved=await f.native.accept(tuple(first));
 const old=await readProtocolMethod(f.ctx,actor,String(saved.localProtocolId),saved.localProtocolRevisionRef as RevisionRef),oldSteps=object(old.protocol.payload).steps as Array<{stepId:string}>;
 const intent={operation:'save-local-method',runId,sourceId:saved.localProtocolId,edits:[{op:'step_move',stepId:oldSteps[1]!.stepId,beforeStepId:oldSteps[0]!.stepId},{op:'step_insert',afterStepId:oldSteps[0]!.stepId,kind:'other',label:'Additional wash',description:'Reviewed local wash instructions.'}],review:{rationale:'Improve the local order and add a wash',substitutions:[]}};
 const next=await f.native.compile({adapter:'local-method',intent});expect(next.canAccept,JSON.stringify(next.diagnostics)).toBe(true);expect(await f.ctx.store.get(String(next.result.localProtocolId))).toBeNull();const accepted=await f.native.accept(tuple(next));expect(await f.native.accept(tuple(next))).toEqual(accepted);expect(accepted.localProtocolId).not.toBe(saved.localProtocolId);
 const local=object((await f.ctx.store.get(String(accepted.localProtocolId)))!.payload);expect(local.supersedes).toMatchObject({id:saved.localProtocolId,revisionRef:saved.localProtocolRevisionRef});expect(object(local.method).origin).toMatchObject({id:runId,revisionRef:{type:'record-revision'}});
 const effective=await readProtocolMethod(f.ctx,actor,String(accepted.localProtocolId),accepted.localProtocolRevisionRef as RevisionRef);expect((object(effective.protocol.payload).steps as Array<{stepId:string}>).slice(0,2).map(step=>step.stepId)).toEqual([oldSteps[1]!.stepId,oldSteps[0]!.stepId]);expect(effective.localMethod?.stepOrigins.filter(row=>row.origin==='local')).toHaveLength(1);
 expect(object((await readProtocolMethod(f.ctx,actor,String(saved.localProtocolId),saved.localProtocolRevisionRef as RevisionRef)).protocol.payload).steps).toEqual(oldSteps);
 const handoff=await f.native.compile({adapter:'workstate',intent:{operation:'compose-workstate',tabs:[{surface:'run-plan',target:{recordId:runId},protocol:{savedReviewId:next.draftId,attach:true}}],activeTab:{index:0}}});expect(handoff.canAccept,JSON.stringify(handoff.diagnostics)).toBe(true);await f.native.accept(tuple(handoff));expect((await readRunProtocolView(f.ctx,actor,runId,String(accepted.localProtocolId))).revisionRef).toEqual(accepted.localProtocolRevisionRef);
},30000);
it('classifies an old adaptation only through explicit reviewed migration and never rewrites it',async()=>{
 const f=await setup(),sourceReview=await f.native.compile({adapter:'protocol-workbench',intent:{operation:'save-protocol-workbench',runId,workbenchToken:f.view.token,reviewedSourceContext:true}}),saved=await f.native.accept(tuple(sourceReview)),source=(await f.ctx.store.get(String(saved.procedureId)))!,payload=object(source.payload),steps=structuredClone(payload.steps) as Array<Record<string,unknown>>;
 steps[0]!.description='Legacy local modification';await create(f.ctx,'protocol',{...payload,recordId:'PRT-LEGACY',steps});const before=(await f.ctx.store.get('PRT-LEGACY'))!.payload;
 const intent={operation:'save-local-method',runId,sourceId:saved.procedureId,edits:[],review:{rationale:'Classify the reviewed legacy adaptation',substitutions:[],legacyAdaptationId:'PRT-LEGACY'}};
 const bad=await f.native.compile({adapter:'local-method',intent});expect(bad.canAccept).toBe(false);expect(await f.ctx.store.list({kind:'local-protocol'})).toEqual([]);
 const next=await f.native.compile({adapter:'local-method',intent:{...intent,edits:[{op:'step_replace',stepId:steps[0]!.stepId,replacement:steps[0]}]}});expect(next.canAccept,JSON.stringify(next.diagnostics)).toBe(true);const accepted=await f.native.accept(tuple(next)),local=object((await f.ctx.store.get(String(accepted.localProtocolId)))!.payload);expect(object(local.method).legacyAdaptation).toMatchObject({id:'PRT-LEGACY',revisionRef:{type:'record-revision'}});expect((await f.ctx.store.get('PRT-LEGACY'))!.payload).toEqual(before);
},30000);
it('rejects substitution scopes outside the method and forged physical identities',async()=>{
 const f=await setup();await create(f.ctx,'material',{kind:'material',id:'MAT-INHOUSE',name:'In-house binding buffer',domain:'reagent'});
 const review={rationale:'Reviewed local method',substitutions:[{role:'mat-buffer',material_ref:{kind:'record',type:'material',id:'MAT-INHOUSE'},rationale:'Local selection',sourceStepIds:['outside-method'] as string[]|undefined,compatibility:{status:'scientist-reviewed',assumptions:['Reviewed by the test scientist']}}]};
 const invalid=await f.native.compile({adapter:'protocol-workbench',intent:{operation:'save-protocol-workbench',runId,workbenchToken:f.view.token,reviewedSourceContext:true,localMethod:review}});expect(invalid.canAccept).toBe(false);
 review.substitutions[0]!.material_ref.id=runId;delete review.substitutions[0]!.sourceStepIds;
 const forged=await f.native.compile({adapter:'protocol-workbench',intent:{operation:'save-protocol-workbench',runId,workbenchToken:f.view.token,reviewedSourceContext:true,localMethod:review}});expect(forged.canAccept).toBe(false);expect(await f.ctx.store.list({kind:'local-protocol'})).toEqual([]);
},30000);
it('retries a rolled-back local review without duplicating source or local records',async()=>{
 const f=await setup(),review=await f.native.compile({adapter:'protocol-workbench',intent:{operation:'save-protocol-workbench',runId,workbenchToken:f.view.token,reviewedSourceContext:true,localMethod:{rationale:'Reviewed method with recoverable save',substitutions:[]}}});expect(review.canAccept).toBe(true);
 const createOriginal=f.ctx.store.create.bind(f.ctx.store);let fail=true;
 f.ctx.store.create=async request=>{if(request.envelope.recordId===review.result.localProtocolId&&fail){fail=false;return {success:false,error:'Injected local artifact interruption'}}return createOriginal(request)};
 await expect(f.native.accept(tuple(review))).rejects.toThrow();expect(object((await f.ctx.store.get(review.draftId))!.payload).status).toBe('review');expect(await f.ctx.store.list({kind:'protocol'})).toHaveLength(0);expect(await f.ctx.store.list({kind:'local-protocol'})).toHaveLength(0);expect(object((await f.ctx.store.get(runId))!.payload).localProtocolRefs).toBeUndefined();
 const accepted=await f.native.accept(tuple(review));expect(accepted.localProtocolId).toBe(review.result.localProtocolId);expect(await f.native.accept(tuple(review))).toEqual(accepted);expect(await f.ctx.store.list({kind:'local-protocol'})).toHaveLength(1);expect(await f.ctx.store.list({kind:'protocol'})).toHaveLength(2);
},30000);

it('keeps an unclassified legacy ontology substitution readable without treating it as a saved formulation',async()=>{
 const f=await setup(),review=await f.native.compile({adapter:'protocol-workbench',intent:{operation:'save-protocol-workbench',runId,workbenchToken:f.view.token,reviewedSourceContext:true}}),saved=await f.native.accept(tuple(review));
 await create(f.ctx,'local-protocol',{kind:'local-protocol',recordId:'LPR-LEGACY-ONTOLOGY',title:'Legacy method',status:'draft',inherits_from:{kind:'record',type:'protocol',id:saved.procedureId},overrides:{substitutions:[{role:'mat-buffer',material_ref:{kind:'ontology',id:'CHEBI:TEST',label:'Legacy buffer term',namespace:'CHEBI'}}]}});
 const view=await readProtocolMethod(f.ctx,actor,'LPR-LEGACY-ONTOLOGY');expect(view.localMethod?.requiresReview).toBe(true);expect(view.localMethod?.materials[0]?.label).toBe('Legacy buffer term');expect(view.protocol.payload).toBeTruthy();
},30000);
