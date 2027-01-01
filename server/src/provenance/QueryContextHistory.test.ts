import {it,expect} from 'vitest'
import {join} from 'node:path'
import {recordHarness,create} from '../contracts/recordHarness.js'
import {retrievalFixture} from '../test-support/retrievalFixture.js'
import {ActionProvenanceService} from './ActionProvenanceService.js'
import {currentAction} from './ActionContext.js'
import {withReadActor} from '../security/SourceReadService.js'
it('makes a nested question query available in its originating native discussion history without publication',async()=>{
 const h=await recordHarness();let r:Awaited<ReturnType<typeof retrievalFixture>>|undefined
 try{
  h.ctx.actionProvenance=new ActionProvenanceService(h.ctx,join(h.root,'query-context'))
  const protocol=await create(h.ctx,'protocol',{kind:'protocol',recordId:'PRT-CONTEXT',title:'Context fixture',steps:[{stepId:'observe',label:'Observe',ordinal:1,kind:'other',intent:{semanticVerb:{canonical:'count'}}}]});await h.ctx.authorizationService.ensureOwnerPolicy(protocol,'USR-CONTRACT')
  r=await retrievalFixture(h.ctx,h.root);await r.refresh();const before=await h.ctx.repoAdapter.captureSnapshot!();let parent=''
  await withReadActor({userId:'USR-CONTRACT'},()=>h.ctx.actionProvenance!.withRequest('USR-CONTRACT',{key:'discussion',origin:{kind:'chat',endpoint:'event-editor',threadId:'query-context',messageId:'ask'},text:'Find protocols in this discussion'},async()=>{parent=currentAction()!.actionId;const result=await h.ctx.graphQueryService!.planner.run({queryVersion:2,text:'Find protocols'});expect(result.status).toBe('ready')}))
  const history=await withReadActor({userId:'USR-CONTRACT'},()=>h.ctx.actionProvenance!.history('USR-CONTRACT',{target:{kind:'action',id:parent}}));expect(history.actions[0]!.queries).toHaveLength(1);expect(history.actions[0]!.queries![0]!.query).toMatchObject({queryVersion:2,op:'match'});expect(await h.ctx.repoAdapter.captureSnapshot!()).toEqual(before)
 }finally{await r?.close();await h.close()}
},90000)
