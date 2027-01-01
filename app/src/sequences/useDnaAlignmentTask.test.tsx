import {act,cleanup,renderHook,waitFor} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {useDnaAlignmentTask} from './useDnaAlignmentTask'
const mocks=vi.hoisted(()=>({task:null as any,source:vi.fn(),review:vi.fn(),compile:vi.fn()}))
vi.mock('../agent/AgentTaskProvider',()=>({useAgentTask:()=>mocks.task}))
vi.mock('../shared/api/agentTaskClient',()=>({agentTaskApi:{nativeReview:mocks.review,compileReview:mocks.compile}}))
vi.mock('./api',()=>({sequenceApi:mocks.source}))
afterEach(()=>{cleanup();vi.clearAllMocks();mocks.task=null})
function setup(){
 const compiled={draftId:'DRAFT-reviewed',revision:2,reviewHash:'hash',canAccept:true,projection:{operation:'import_sequences'},writes:[],diagnostics:[]}
 const action={actionId:'dna-action',revision:3,adapterId:'dna-alignment',status:'pending',input:{studyId:'STU-project'},workingValues:{fields:{accessions:'Actual accession',label:'Reviewed set'},sourceRef:{recordId:'DREF-source'}},review:{draftId:'DRAFT-reviewed',revision:2,reviewHash:'hash'}}
 const view={state:{conversationId:'conversation',revision:8,activeTaskId:'task',tasks:[{taskId:'task',currentActionId:action.actionId,actions:[action]}]}}
 mocks.source.mockResolvedValue({fasta:'>actual bases\nACGT',sourceRows:[{label:'actual bases',residues:'ACGT'}]});mocks.review.mockResolvedValue(compiled)
 const controller={view,interaction:{conversationId:'conversation',taskId:'task',actionId:action.actionId},beginEdit:vi.fn(),update:vi.fn(async(patch:any)=>{action.workingValues=typeof patch==='function'?patch(action.workingValues):patch;action.revision++;view.state.revision++}),refresh:vi.fn(async()=>view),observe:vi.fn(),saveReview:vi.fn(),saveInput:vi.fn()}
 mocks.task=controller
 return {action,view,controller,compiled}
}
it('restores actual input, field values and the exact review without writing or executing',async()=>{
 const f=setup(),hook=renderHook(()=>useDnaAlignmentTask('STU-project'))
 await waitFor(()=>expect(hook.result.current.ready).toBe(true))
 expect(hook.result.current.snapshot?.source.fasta).toBe('>actual bases\nACGT');expect(hook.result.current.snapshot?.review).toEqual(f.compiled)
 expect(f.controller.update).not.toHaveBeenCalled();expect(f.controller.saveInput).not.toHaveBeenCalled()
})
it('flushes working edits before native compilation and preserves dirty fields during a remote refresh',async()=>{
 const f=setup(),order:string[]=[],hook=renderHook(()=>useDnaAlignmentTask('STU-project'))
 await waitFor(()=>expect(hook.result.current.ready).toBe(true))
 const update=f.controller.update.getMockImplementation()!
 f.controller.update.mockImplementation(async patch=>{order.push('persist');await update(patch)})
 mocks.compile.mockImplementation(async()=>{order.push('compile');return {view:f.view,compiled:f.compiled}})
 act(()=>hook.result.current.patch({label:'Scientist edit'}, {fasta:'>edited\nACGTT',sourceRows:[]}))
 f.action.workingValues.fields={...f.action.workingValues.fields,label:'Another device'};f.action.revision++;hook.rerender()
 expect(hook.result.current.fields.label).toBe('Scientist edit');expect(hook.result.current.snapshot?.fields.label).toBe('Reviewed set')
 await act(async()=>{await hook.result.current.compile({intent:{operation:'save_collection'}})})
 expect(order).toEqual(['persist','compile']);expect(f.action.workingValues.fields.label).toBe('Scientist edit');expect(f.controller.observe).toHaveBeenCalledWith(f.view)
})
it('retains edits after a failed save and retries the same source before proceeding',async()=>{
 const f=setup(),hook=renderHook(()=>useDnaAlignmentTask('STU-project'))
 await waitFor(()=>expect(hook.result.current.ready).toBe(true))
 f.controller.update.mockRejectedValueOnce(new Error('Connection lost'))
 act(()=>hook.result.current.patch({label:'Retained value'}, {fasta:'>retained\nACGT',sourceRows:[]}))
 await act(async()=>{await expect(hook.result.current.flush()).rejects.toThrow('Connection lost')})
 expect(hook.result.current.error).toBe('Connection lost')
 await act(async()=>{await hook.result.current.flush()})
 expect(f.controller.update).toHaveBeenCalledTimes(2);expect(f.action.workingValues.fields.label).toBe('Retained value');expect(hook.result.current.error).toBe('')
})
it('uses the explicit native Run boundary after persisting selected settings',async()=>{
 const f=setup(),hook=renderHook(()=>useDnaAlignmentTask('STU-project'))
 await waitFor(()=>expect(hook.result.current.ready).toBe(true))
 act(()=>hook.result.current.patch({endpoint:'EP-reviewed',parameters:{strategy:'globalpair',maxIterations:2}}))
 await act(async()=>{await hook.result.current.run(false)})
 expect(f.controller.update).toHaveBeenCalledTimes(1);expect(f.controller.saveInput).toHaveBeenCalledWith({operation:'execute-mafft'})
})
it('flushes the last typed input on page exit instead of waiting for the debounce timer',async()=>{
 const f=setup(),hook=renderHook(()=>useDnaAlignmentTask('STU-project'))
 await waitFor(()=>expect(hook.result.current.ready).toBe(true))
 act(()=>{hook.result.current.patch({label:'Last keystroke'});window.dispatchEvent(new Event('pagehide'))})
 await waitFor(()=>expect(f.controller.update).toHaveBeenCalledTimes(1))
 expect(f.action.workingValues.fields.label).toBe('Last keystroke')
})

it('keeps a historical alignment detached from a later unfinished native alignment action',async()=>{
 const f=setup(),hook=renderHook(()=>useDnaAlignmentTask('STU-project',true));expect(hook.result.current.owned).toBe(false);expect(hook.result.current.fields).toEqual({});expect(hook.result.current.collection).toBeUndefined();act(()=>hook.result.current.patch({label:'Historical edit'}));await act(async()=>{await hook.result.current.flush()});expect(f.controller.update).not.toHaveBeenCalled();expect(mocks.source).not.toHaveBeenCalled();
});
