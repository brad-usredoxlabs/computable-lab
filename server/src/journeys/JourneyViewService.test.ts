import {it,expect,afterEach} from 'vitest';
import {recordHarness,create} from '../contracts/recordHarness.js';
import {readJourneyView} from './JourneyViewService.js';
import {readOnlyJourneyContext} from './readOnlyContext.js';
import {gcAnalysisHarness,gcTestActor} from '../contracts/gcAnalysisHarness.js';
import {contentHash} from '../revisions/RecordRevisionService.js';
const fixtures:Array<Awaited<ReturnType<typeof recordHarness>>>=[];afterEach(async()=>{await Promise.all(fixtures.splice(0).map(f=>f.close()))});
it('reads an attachment milestone through authorized native records without writing, and refuses missing/forbidden contexts',async()=>{
 const h=await recordHarness();fixtures.push(h);const r=await create(h.ctx,'run',{kind:'run',recordId:'RUN-JCC',title:'Original question',status:'planned'});await h.ctx.authorizationService.ensureOwnerPolicy(r,'USR-CONTRACT');
 const before=contentHash(await h.ctx.store.list({})),v=await readJourneyView(h.ctx,h.root,'USR-CONTRACT','gc-review',{runId:r.recordId});expect(v.currentStepId).toBe('attach');expect(v.lanes[0]!.steps.every(s=>s.completion==='absent')).toBe(true);expect(contentHash(await h.ctx.store.list({}))).toBe(before);
 await expect(readJourneyView(h.ctx,h.root,'USR-OTHER','gc-review',{runId:r.recordId})).rejects.toThrow();await expect(readJourneyView(h.ctx,h.root,'USR-CONTRACT','gc-review',{runId:r.recordId,verified:true})).rejects.toThrow(/context/);await expect(readJourneyView(h.ctx,h.root,'USR-CONTRACT','genomics',{})).rejects.toThrow(/context/);
 expect(()=>readOnlyJourneyContext(h.ctx).store.create({envelope:r})).toThrow(/cannot mutate/);expect(()=>(readOnlyJourneyContext(h.ctx).repoAdapter as any).writeRecord()).toThrow(/authorized read store/);expect(contentHash(await h.ctx.store.list({}))).toBe(before);
});

it('keeps the selected successful integration and its exact assignments when a later attempt fails',async()=>{
 const h=await gcAnalysisHarness();fixtures.push(h);const measurementId=String(h.standard.measurementId),queued=(await h.review({operation:'integrate-gc',measurementId,parameters:{baseline_correction:'vertical_drop',baseline_window_s:12,peak_width_s:12,slope_sensitivity:0.001,min_width_factor:.2,max_width_factor:3,saturated_top_fraction_of_max:.005,saturated_min_plateau_points:250,backend:'stdlib'}})).result,run=(await h.ctx.store.get(String(queued.analysisRunId)))!;
 expect((await h.ctx.store.update({envelope:{...run,payload:{...run.payload as any,status:'failed'}}})).success).toBe(true);const before=contentHash(await h.ctx.store.list({})),v=await readJourneyView(h.ctx,h.root,gcTestActor,'gc-review',{measurementId});
 const integration=v.lanes[0]!.steps.find(s=>s.id==='integrate')!,identities=v.lanes[0]!.steps.find(s=>s.id==='identify')!;expect(integration).toMatchObject({completion:'saved',execution:'failed'});expect(integration.sources.map(s=>s.recordId)).toContain(h.standard.analysisRunId);expect(identities.completion).toBe('saved');expect(identities.detail).toContain('2 saved identities');expect(v.currentStepId).toBe('compare');expect(v.lanes[0]!.steps.find(s=>s.id==='compare')!.completion).toBe('absent');expect(contentHash(await h.ctx.store.list({}))).toBe(before);
 await expect(readJourneyView(h.ctx,h.root,gcTestActor,'gc-review',{measurementId,selectedRunId:'ANR-FOREIGN'})).rejects.toThrow(/belong/);
 const method=(await h.ctx.store.get(String(h.standard.methodId)))!;expect((await h.ctx.store.update({envelope:{...method,payload:{...method.payload as any,method_version:2}}})).success).toBe(true);const stale=await readJourneyView(h.ctx,h.root,gcTestActor,'gc-review',{measurementId});expect(stale.lanes[0]!.steps.find(s=>s.id==='integrate')).toMatchObject({completion:'saved',freshness:'needs-review'});
},60000);
it('serves authenticated, no-store projections and refuses anonymous or forged contexts through HTTP',async()=>{
 const {default:Fastify}=await import('fastify'),{registerJourneyViewRoutes}=await import('../api/routes/journey-views.js');const h=await recordHarness();fixtures.push(h);
 const r=await create(h.ctx,'run',{kind:'run',recordId:'RUN-JCC-HTTP',title:'Question',status:'planned'});await h.ctx.authorizationService.ensureOwnerPolicy(r,'USR-CONTRACT');
 const ctx={...h.ctx,localIdentityService:{resolveRequestUser:async(request:any)=>({userId:request.headers['x-user-id']})}} as any,app=Fastify();registerJourneyViewRoutes(app,ctx,h.root);
 try{expect((await app.inject('/journey/views/gc-review?runId=RUN-JCC-HTTP')).statusCode).toBe(401);const valid=await app.inject({url:'/journey/views/gc-review?runId=RUN-JCC-HTTP',headers:{'x-user-id':'USR-CONTRACT'}});expect(valid.statusCode,valid.body).toBe(200);expect(valid.headers['cache-control']).toBe('no-store');expect(valid.json().definitionId).toBe('gc-review');expect((await app.inject({url:'/journey/views/gc-review?runId=RUN-JCC-HTTP&verified=true',headers:{'x-user-id':'USR-CONTRACT'}})).statusCode).toBe(400)}finally{await app.close()}
});
