import {afterEach,expect,it} from 'vitest';
import {recordHarness,create} from '../contracts/recordHarness.js';
import {FormDraftService} from '../drafts/FormDraftService.js';
import {cellPreparationFacts} from './CellPreparationDraft.js';
const fixtures:Array<Awaited<ReturnType<typeof recordHarness>>>=[];
afterEach(async()=>{for(const f of fixtures.splice(0))await f.close()});
it('uses the attached local method and preserved source revision for a named density result',async()=>{
 const f=await recordHarness();fixtures.push(f);const actor='USR-CONTRACT',owned=async(schema:string,payload:Record<string,unknown>)=>{const record=await create(f.ctx,schema,payload);await f.ctx.authorizationService.ensureOwnerPolicy(record,actor);return record};
 await owned('run',{kind:'run',recordId:'RUN-CELL-PIN',status:'planned',title:'Synthetic parameter-result contract'});
 const source=await owned('protocol',{kind:'protocol',recordId:'PRT-CELL-PIN',title:'User-supplied cell source',parameters:[{name:'source_density',type:'number',unit:'cells/uL'}],steps:[{stepId:'count',ordinal:1,kind:'other',label:'Count source',intent:{semanticVerb:{canonical:'count'}}}]});
 const native=new FormDraftService(f.ctx,actor),tuple=(d:any)=>({draftId:d.draftId,revision:d.revision,reviewHash:d.reviewHash});
 const review=await native.compile({adapter:'local-method',intent:{operation:'save-local-method',runId:'RUN-CELL-PIN',sourceId:source.recordId,edits:[],review:{rationale:'Reviewed synthetic source for parameter provenance',substitutions:[]}}});expect(review.canAccept,JSON.stringify(review.diagnostics)).toBe(true);const saved=await native.accept(tuple(review));
 const attach=await native.compile({adapter:'workstate',intent:{operation:'compose-workstate',tabs:[{surface:'run-plan',target:{recordId:'RUN-CELL-PIN'},protocol:{savedReviewId:review.draftId,attach:true}}],activeTab:{index:0}}});expect(attach.canAccept,JSON.stringify(attach.diagnostics)).toBe(true);await native.accept(tuple(attach));
 await f.ctx.store.update({envelope:{...source,payload:{...source.payload,parameters:[{name:'source_density',type:'number',unit:'cells/mL'}]}},actor});
 const facts=await cellPreparationFacts(f.ctx,actor,{runId:'RUN-CELL-PIN',protocolRef:{kind:'record',type:'local-protocol',id:saved.localProtocolId},densityParameter:'source_density',density:{value:71,unit:'cells/uL',basis:'count_per_volume'},densityOrigin:'reported',growthMode:'adherent'});
 expect(facts.conditions).toMatchObject({density_parameter:'source_density',density:{value:71,unit:'cells/uL'},density_origin:'reported'});
 expect(facts.conditions).toMatchObject({source_run_ref:{id:'RUN-CELL-PIN'},density_recorded_by:actor});expect(facts.conditions.density_recorded_at).toMatch(/^\d{4}-/);
 expect(facts.conditions.protocol_ref).toMatchObject({id:saved.localProtocolId,revisionRef:{type:'record-revision'}});
});
