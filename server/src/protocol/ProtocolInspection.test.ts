import {afterEach,expect,it,vi} from 'vitest';
import {recordHarness,create} from '../contracts/recordHarness.js';
import {RecordRevisionService,revisionRef,object} from '../revisions/RecordRevisionService.js';
import {resolvePiSelection} from '../agent-runtime/PiSelection.js';
import {readRunProtocolInspection} from './ProtocolInspection.js';
import Fastify from 'fastify';
import {registerProtocolSourceWorkbenchRoutes} from '../api/routes/protocol-source-workbench.js';
const actor='USR-CONTRACT',runId='RUN-INSPECTION';
const fixtures:Array<Awaited<ReturnType<typeof recordHarness>>>=[];
afterEach(async()=>{vi.restoreAllMocks();await Promise.all(fixtures.splice(0).map(f=>f.close()))});
const add={eventId:'add',event_type:'add_material',details:{labwareId:'plate',wells:['A1'],volume:{value:100,unit:'uL'}}};
async function setup(){const f=await recordHarness();fixtures.push(f);const graph=await create(f.ctx,'event-graph',{kind:'event-graph',id:'EVG-STEP',events:[add],labwares:[]});await f.ctx.authorizationService.ensureOwnerPolicy(graph,actor);const pin=revisionRef((await new RecordRevisionService(f.ctx.store).capture(graph,actor,'derivation')).recordId);
 const save=async(id:string,step:Record<string,unknown>)=>{const protocol=await create(f.ctx,'protocol',{kind:'protocol',recordId:id,title:id,createdBy:actor,steps:[{stepId:'step-1',ordinal:1,kind:'other',label:'Step',intent:{semanticVerb:{canonical:'prepare'}},description:'Reviewed instructions',...step}]});await f.ctx.authorizationService.ensureOwnerPolicy(protocol,actor);return {kind:'record',type:'protocol',id,revisionRef:revisionRef((await new RecordRevisionService(f.ctx.store).capture(protocol,actor,'derivation')).recordId)}};
 const first=await save('PRT-FIRST',{subGraphRef:{kind:'record',type:'event-graph',id:graph.recordId,revisionRef:pin}}),second=await save('PRT-SECOND',{subGraphRef:{kind:'record',type:'event-graph',id:graph.recordId,revisionRef:pin}});const run=await create(f.ctx,'run',{kind:'run',recordId:runId,title:'Inspection run',status:'planned',createdBy:actor,localProtocolRefs:[first,second]});await f.ctx.authorizationService.ensureOwnerPolicy(run,actor);return {...f,pin,save};}
it('reads immutable reviewed graphs without writes and isolates identical step/event names by attachment',async()=>{
 const f=await setup(),writes=[vi.spyOn(f.ctx.store,'create'),vi.spyOn(f.ctx.store,'update'),vi.spyOn(f.ctx.store,'delete')];
 const first=await readRunProtocolInspection(f.ctx,actor,runId,'PRT-FIRST'),second=await readRunProtocolInspection(f.ctx,actor,runId,'PRT-SECOND');
 const hint={kind:'protocol-step',runId,protocolId:'PRT-FIRST',revision:first.revision,stepId:first.steps[0]!.stepId,scopeKey:first.scopeKey,boundary:'before'};
 expect(await resolvePiSelection(f.ctx,actor,hint)).toMatchObject({...hint,status:'reviewed'});
 expect(await resolvePiSelection(f.ctx,actor,{...hint,scopeKey:second.scopeKey})).toBeNull();
 expect(first.steps[0]?.status).toBe('reviewed');expect(first.steps[0]?.graph?.revisionRef).toEqual(f.pin);expect(first.steps[0]?.graph?.events[0]?.details).toEqual(add.details);expect(first.scopeKey).not.toBe(second.scopeKey);expect(first.steps[0]?.graph?.events[0]?.eventId).not.toBe(second.steps[0]?.graph?.events[0]?.eventId);writes.forEach(write=>expect(write).not.toHaveBeenCalled());
},30000);
it('never borrows a newer graph head or another actor source',async()=>{
 const f=await setup(),head=(await f.ctx.store.get('EVG-STEP'))!;await f.ctx.store.update({envelope:{...head,payload:{...object(head.payload),events:[{...add,details:{...add.details,volume:{value:999,unit:'uL'}}}]}},actor});
 const selected=await readRunProtocolInspection(f.ctx,actor,runId,'PRT-FIRST');expect(selected.steps[0]?.graph?.events[0]?.details).toEqual(add.details);await expect(readRunProtocolInspection(f.ctx,'USR-OTHER',runId,'PRT-FIRST')).rejects.toThrow();
 const can=f.ctx.authorizationService.canAccess.bind(f.ctx.authorizationService);vi.spyOn(f.ctx.authorizationService,'canAccess').mockImplementation((who,action,record)=>record.recordId===f.pin.id?Promise.resolve(false):can(who,action,record));
 const denied=await readRunProtocolInspection(f.ctx,actor,runId,'PRT-FIRST');expect(denied.steps[0]?.status).toBe('blocked');expect(denied.steps[0]?.graph).toBeUndefined();
},30000);
it('requires a saved method pin instead of presenting a mutable source head as reviewed',async()=>{
 const f=await setup(),run=(await f.ctx.store.get(runId))!;
 const updated=await f.ctx.store.update({envelope:{...run,payload:{...object(run.payload),localProtocolRefs:[{kind:'record',type:'protocol',id:'PRT-FIRST'}]}},actor});expect(updated.success).toBe(true);
 const view=await readRunProtocolInspection(f.ctx,actor,runId,'PRT-FIRST');expect(view.steps[0]?.status).toBe('blocked');expect(view.steps[0]?.graph).toBeUndefined();expect(view.steps[0]?.diagnostics.join(' ')).toContain('pin this method');
},30000);
it('distinguishes absent, unpinned, empty and explicitly documentation-only steps',async()=>{
 const f=await setup();const empty=await create(f.ctx,'event-graph',{kind:'event-graph',id:'EVG-EMPTY',events:[],labwares:[]});await f.ctx.authorizationService.ensureOwnerPolicy(empty,actor);const pin=revisionRef((await new RecordRevisionService(f.ctx.store).capture(empty,actor,'derivation')).recordId);
 const variants=[{}, {subGraphRef:{kind:'record',type:'event-graph',id:'EVG-STEP'}},{subGraphRef:{kind:'record',type:'event-graph',id:'EVG-EMPTY',revisionRef:pin}},{realizationMode:'documentation-only'}];
 const refs=[];for(let i=0;i<variants.length;i++)refs.push(await f.save('PRT-STATUS-'+i,variants[i]!));const run=(await f.ctx.store.get(runId))!;await f.ctx.store.update({envelope:{...run,payload:{...object(run.payload),localProtocolRefs:refs}},actor});
 for(let i=0;i<variants.length;i++){const view=await readRunProtocolInspection(f.ctx,actor,runId,'PRT-STATUS-'+i);expect(view.steps[0]?.status).toBe(['needs-realization','blocked','blocked','documentation-only'][i]);expect(view.steps[0]?.graph).toBeUndefined()}
},30000);
it('blocks unresolved template facts instead of substituting an empty value',async()=>{
 const f=await setup(),graph=await create(f.ctx,'event-graph',{kind:'event-graph',id:'EVG-UNBOUND',events:[{...add,notes:'Source {{missing.material}}'}],labwares:[]});await f.ctx.authorizationService.ensureOwnerPolicy(graph,actor);const pin=revisionRef((await new RecordRevisionService(f.ctx.store).capture(graph,actor,'derivation')).recordId);const ref=await f.save('PRT-UNBOUND',{subGraphRef:{kind:'record',type:'event-graph',id:graph.recordId,revisionRef:pin}}),run=(await f.ctx.store.get(runId))!;await f.ctx.store.update({envelope:{...run,payload:{...object(run.payload),localProtocolRefs:[ref]}},actor});
 const view=await readRunProtocolInspection(f.ctx,actor,runId,ref.id);expect(view.steps[0]?.status).toBe('blocked');expect(view.steps[0]?.diagnostics.join(' ')).toContain('missing.material');
},30000);
it('re-scopes the projection when run bindings change without capturing or changing a graph',async()=>{
 const f=await setup(),first=await readRunProtocolInspection(f.ctx,actor,runId,'PRT-FIRST'),run=(await f.ctx.store.get(runId))!;
 const planned=await create(f.ctx,'planned-run',{kind:'planned-run',recordId:'PLR-INSPECTION',title:'Bindings',sourceType:'protocol',sourceRef:{kind:'record',type:'protocol',id:'PRT-FIRST'},state:'draft',bindings:{labware:[]}});await f.ctx.authorizationService.ensureOwnerPolicy(planned,actor);
 const updated=await f.ctx.store.update({envelope:{...run,payload:{...object(run.payload),plannedRunRef:{kind:'record',type:'planned-run',id:planned.recordId}}},actor});expect(updated.success,updated.error).toBe(true);
 const writes=[vi.spyOn(f.ctx.store,'create'),vi.spyOn(f.ctx.store,'update')],changed=await readRunProtocolInspection(f.ctx,actor,runId,'PRT-FIRST');
 expect(changed.scopeKey).not.toBe(first.scopeKey);expect(changed.steps[0]?.graph?.revisionRef).toEqual(first.steps[0]?.graph?.revisionRef);writes.forEach(write=>expect(write).not.toHaveBeenCalled());
},30000);
it('serves inspection only through the authorized run view and validates saved cursor metadata with Ajv',async()=>{
 const f=await setup(),app=Fastify();
 f.ctx.localIdentityService={resolveRequestUser:async(request:any)=>({userId:request.headers['x-user-id']})} as any;
 registerProtocolSourceWorkbenchRoutes(app,f.ctx,{} as any);
 try{
  const path=`/runs/${runId}/protocol-view?protocolId=PRT-FIRST`,headers={'x-user-id':actor};
  expect((await app.inject({url:path})).statusCode).toBe(401);
  expect((await app.inject({url:path,headers:{'x-user-id':'USR-OTHER'}})).statusCode).toBe(404);
  expect((await app.inject({url:`/runs/${runId}/protocol-view`,headers})).statusCode).toBe(400);
  const response=await app.inject({url:path,headers});expect(response.statusCode).toBe(200);expect(response.json().inspection.steps[0].status).toBe('reviewed');
  const cursor={scopeKey:'scope',protocolId:'PRT-FIRST',revision:'REV-SAVED',stepId:'step-1',boundary:'before'},schema='https://computable-lab.com/schema/computable-lab/workflow/lab-session.schema.yaml';
  expect(f.ctx.validator.validate({version:1,tabs:[{kind:'run',runId,protocolInspection:cursor}]},schema).valid).toBe(true);
  expect(f.ctx.validator.validate({version:1,tabs:[{kind:'run',runId,protocolInspection:{...cursor,boundary:'execute'}}]},schema).valid).toBe(false);
 }finally{await app.close()}
},30000);
