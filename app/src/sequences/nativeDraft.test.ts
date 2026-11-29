import { describe, it, expect, vi } from 'vitest'
import { NativeDraftController } from './nativeDraft'
// vitest#5285: the global jest-dom/vitest extend (setup.ts) breaks rejects toThrow with a
// RegExp arg AND with a string arg under the lockfile-pinned vitest 1.6.0 store ('errorLike is
// not a constructor'). Rejection sites are awaited in try/catch and matched on the message.
const compiled=(input:any,revision=1)=>({draftId:'draft',revision,reviewHash:`h${revision}`,canAccept:true,projection:input.intent,diagnostics:[],writes:[]})
describe('native draft review state',()=>{
 it('restores a reviewed collection and retries its exact acceptance identity without compiling again',async()=>{
  const compile=vi.fn(async(body:any)=>compiled(body));const accept=vi.fn(async()=>({recordId:'SET-saved'}));
  const controller=new NativeDraftController(compile,accept,()=>{},'sequence-collection');
  controller.propose({},{operation:'save_collection',label:'Reviewed',members:[{id:'SEQ-a'},{id:'SEQ-b'}]});await controller.idle();
  expect(compile.mock.calls[0]![0].adapter).toBe('sequence-collection');
  const restored=new NativeDraftController(compile,accept,()=>{},'sequence-collection');
  restored.restore(controller.state.compiled!,controller.state.intent);
  expect(await restored.accept()).toEqual({recordId:'SET-saved'});expect(compile).toHaveBeenCalledTimes(1);
  expect(accept).toHaveBeenCalledWith({draftId:'draft',revision:1,reviewHash:'h1'});
  const interrupted=new NativeDraftController(compile,accept,()=>{},'sequence-collection');
  interrupted.restore(controller.state.compiled!,controller.state.intent,{},true);
  expect(()=>interrupted.edit({})).toThrow(/retry/i);
  expect(await interrupted.accept()).toEqual({recordId:'SET-saved'});
 });
 it('starts a fresh draft when a new sequence replaces a derivative, retaining the reject baseline',async()=>{
  const api=vi.fn(async(body:any)=>compiled(body));const draft=new NativeDraftController(api,vi.fn());
  const before={sequence:{residues:'AATGGCATGACTGAGTCGATG'}};
  draft.propose(before,{sequence:before.sequence},{recordId:'REV-probe'});await draft.idle();
  const intent={sequence:{residues:'ATGCGCGTAGGTCTGATGCTAGT'}};
  draft.propose(before,intent,undefined,'Add primer ATGCGCGTAGGTCTGATGCTAGT');await draft.idle();
  expect(api.mock.calls[1][0]).toEqual({adapter:'sequence-authoring',intent,userRequest:'Add primer ATGCGCGTAGGTCTGATGCTAGT'});
  draft.edit({sequence:{residues:'TTTT'}});await draft.idle();
  expect(api.mock.calls[2][0]).not.toHaveProperty('userRequest');
  expect(draft.reject()).toEqual(before);
 });
 it('restores the unsaved baseline on reject and ignores a late compiler response',async()=>{
  let finish!:(v:any)=>void
  const api=vi.fn(()=>new Promise(r=>finish=r));const draft=new NativeDraftController(api,vi.fn())
  draft.propose({label:'unsaved'},{sequence:{label:'proposed'}})
  expect(draft.state.pending).toBe(true);expect(draft.reject()).toEqual({label:'unsaved'})
  finish(compiled({intent:{sequence:{label:'late'}}}));await draft.idle()
  expect(draft.state.active).toBe(false);expect(draft.state.compiled).toBeNull()
 })
 it('serializes rapid edits, preserves one draft, and only projects the latest response',async()=>{
  const finish:Array<(x:any)=>void>=[];const api=vi.fn((_body:any)=>new Promise(r=>finish.push(r)))
  const accept=vi.fn(async()=>({recordId:'saved'}));const draft=new NativeDraftController(api,accept)
  draft.propose({label:'before'},{sequence:{label:'first'}})
  draft.edit({sequence:{label:'latest'}})
  finish[0](compiled({intent:{sequence:{label:'first'}}}));await vi.waitFor(()=>expect(api).toHaveBeenCalledTimes(2))
  expect(draft.state.compiled).toBeNull();expect(api).toHaveBeenCalledTimes(2)
  expect(api.mock.calls[1][0]).toMatchObject({draftId:'draft',revision:1,intent:{sequence:{label:'latest'}}})
  finish[1](compiled({intent:{sequence:{label:'latest'}}},2));await draft.idle()
  expect(draft.state.compiled?.projection).toMatchObject({sequence:{label:'latest'}})
  expect(await draft.accept()).toEqual({recordId:'saved'});expect(accept).toHaveBeenCalledWith({draftId:'draft',revision:2,reviewHash:'h2'})
 })
 it('blocks acceptance while compiling or invalid and retains failed acceptance for retry',async()=>{
  const save=vi.fn().mockRejectedValueOnce(new Error('Save incomplete')).mockResolvedValueOnce({recordId:'saved'})
  const draft=new NativeDraftController(async b=>compiled(b),save)
  draft.propose({},{sequence:{label:'probe'}});let e39:unknown;try{await draft.accept();e39=new Error('DNAAFIX: expected rejection, promise resolved')}catch(err){e39=err}expect(e39).toBeInstanceOf(Error);expect((e39 as Error).message).toMatch(/ready/)
  await draft.idle();let e40:unknown;try{await draft.accept();e40=new Error('DNAAFIX: expected rejection, promise resolved')}catch(err){e40=err}expect(e40).toBeInstanceOf(Error);expect((e40 as Error).message).toContain('Save incomplete')
  expect(draft.state.active).toBe(true);expect(draft.state.incomplete).toBe(true)
  expect(()=>draft.edit({})).toThrow(/retry/i);await draft.accept();expect(save).toHaveBeenCalledTimes(2)
 })
 it.each(['not-committed','outcome-unknown'])('uses the confirmed transaction outcome after a 503 (%s)',async(status)=>{
  const failure=Object.assign(new Error('Storage interrupted'),{status:503,transaction:{status}})
  const save=vi.fn().mockRejectedValue(failure),draft=new NativeDraftController(async b=>compiled(b),save)
  draft.propose({},{sequence:{label:'probe'}});await draft.idle()
  let caught:unknown;try{await draft.accept()}catch(error){caught=error}
  expect(caught).toBe(failure);expect(draft.state.incomplete).toBe(status==='outcome-unknown')
  if(status==='not-committed'){draft.edit({sequence:{label:'corrected'}});await draft.idle();expect(draft.state.compiled?.canAccept).toBe(true)}
  else expect(()=>draft.edit({})).toThrow(/retry/i)
 })

})
