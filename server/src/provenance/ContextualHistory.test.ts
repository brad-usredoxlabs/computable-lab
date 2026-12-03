import {afterEach,expect,it} from 'vitest';
import {join} from 'node:path';
import {recordHarness,create} from '../contracts/recordHarness.js';
import {ActionProvenanceService} from './ActionProvenanceService.js';
import {currentAction} from './ActionContext.js';
import {RecordAuthoringBoundary} from '../api/handlers/RecordAuthoringBoundary.js';
import {SequenceService} from '../sequences/SequenceService.js';

let h:Awaited<ReturnType<typeof recordHarness>>;
afterEach(async()=>{await h?.close();});
it('reopens actor-private working history without inventing published revisions or attributing direct changes to chat',async()=>{
 h=await recordHarness();const service=new ActionProvenanceService(h.ctx,join(h.root,'journal'));
 await service.withRequest('USR-CONTRACT',{key:'original',origin:{kind:'chat',endpoint:'event-editor',threadId:'thread',messageId:'message'},text:'Use width 15.'},async()=>service.bindCurrent('task/conversation/task'));
 let direct='';
 await service.withOperation('USR-CONTRACT',{component:'gc-analysis',operation:'update-working-analysis',key:'direct',values:{width:12},binding:'task/conversation/task'},async()=>{direct=currentAction()!.actionId;await service.bindCurrent('task/conversation/task');});
 const query={target:{kind:'task' as const,conversationId:'conversation',taskId:'task'}};
 const result=await service.history('USR-CONTRACT',query);
 const change=result.actions.find(a=>a.actionId===direct)!;
 expect(change.initiatingRequestId).toBe(change.requests[0]!.id);
 expect(change.requests[0]!.origin.kind).toBe('direct-ui');
 expect(change.requests[0]!.intent?.values).toEqual({width:12});
 expect(change.requests[0]!.content).toBeUndefined();
 expect(change.requests.find(r=>r.origin.kind==='chat')?.content?.value).toBe('Use width 15.');
 expect(result.storage).toBe('actor-private-journal');
 expect(await service.history('USR-OTHER',query)).toMatchObject({actions:[],completeness:'partial'});
 expect(await h.ctx.store.list({kind:'action-request'})).toEqual([]);
 await expect(service.history('USR-CONTRACT',{target:{kind:'action',id:'../../other'}})).rejects.toThrow();
});
it('captures direct HTTP edits at the existing transaction boundary, with their actual API origin and receipt',async()=>{
 h=await recordHarness();const service=new ActionProvenanceService(h.ctx,join(h.root,'journal'));
 const boundary=new RecordAuthoringBoundary(h.ctx.store,()=>service);
 const handler=boundary.wrap('create',async()=>{
  const record={recordId:'STU-DIRECT-HISTORY',schemaId:'https://computable-lab.com/schema/computable-lab/study.schema.yaml',payload:{kind:'study',recordId:'STU-DIRECT-HISTORY',title:'Direct history',shortSlug:'direct-history'}};
  const result=await h.ctx.store.create({envelope:record});if(!result.success)throw new Error(result.error);
  return {success:true,record};
 },async()=>({userId:'USR-CONTRACT'}));
 const reply={statusCode:200,status(code:number){this.statusCode=code;return this;}};
 await handler({body:{payload:{title:'Direct history'}},params:{},query:{}} as any,reply as any);
 const result=await service.history('USR-CONTRACT',{target:{kind:'record',id:'STU-DIRECT-HISTORY'}});
 expect(result.actions).toHaveLength(1);
 expect(result.actions[0]!.requests[0]!.origin.kind).toBe('api');
 expect(result.actions[0]!.requests[0]!.content).toBeUndefined();
 const pending=await service.pending('USR-CONTRACT');
 expect(pending.flatMap(x=>x.events).some(e=>e.action==='provenance_succeeded')).toBe(true);
});
it('bounds large structured snapshots without fabricating a prompt or blocking native large-data operations',async()=>{
 h=await recordHarness();const service=new ActionProvenanceService(h.ctx,join(h.root,'journal'));
 let id='';
 await service.withOperation('USR-CONTRACT',{component:'sequence-service',origin:'api',operation:'save_sequence',key:'large',values:{residues:'ACGT'.repeat(100000),password:'synthetic-secret'}},async()=>{id=currentAction()!.requestIds[0]!;});
 const request=await service.readRequest('USR-CONTRACT',id);
 expect(request.content).toBeUndefined();expect(request.intent?.values).toMatchObject({capture:'sha256-of-redacted-values'});
 expect(JSON.stringify(request)).not.toContain('synthetic-secret');expect(JSON.stringify(request).length).toBeLessThan(4096);
});
it('captures standalone sequence authoring with its actual API origin and native saved record',async()=>{
 h=await recordHarness();const provenance=new ActionProvenanceService(h.ctx,join(h.root,'journal'));h.ctx.actionProvenance=provenance;
 const project=await create(h.ctx,'study',{kind:'study',recordId:'STU-SEQUENCE-HISTORY',title:'Sequence history',shortSlug:'sequence-history'});
 await h.ctx.authorizationService.ensureOwnerPolicy(project,'USR-CONTRACT');
 const result=await new SequenceService(h.ctx,'USR-CONTRACT').apply({operation:'save_sequence',requestId:'sequence-history',sequence:{label:'Synthetic sequence',residues:'ACGT',alphabet:'dna',topology:'linear',projectIds:[project.recordId]}});
 const history=await provenance.history('USR-CONTRACT',{target:{kind:'record',id:String(result.recordId)}});
 expect(history.actions[0]?.requests[0]?.origin).toMatchObject({kind:'api',component:'sequence-service',entryPoint:'save_sequence'});
 expect((await h.ctx.store.get(String(result.recordId)))?.payload).toMatchObject({residues:'ACGT'});
});
