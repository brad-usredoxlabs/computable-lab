import {act,cleanup,renderHook} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {useTaskDecision} from './useTaskDecision'
const native=vi.hoisted(()=>({compile:vi.fn(),accept:vi.fn(),flushWorkingEdits:vi.fn(async()=>{})}))
vi.mock('../agent/AgentTaskProvider',()=>({useAgentTask:()=>({flushWorkingEdits:native.flushWorkingEdits,draftTransport:native})}))
afterEach(()=>{cleanup();vi.resetAllMocks()})
it('uses the reviewed native compiler and accepted tuple once for duplicate clicks',async()=>{
 let finish:(value:unknown)=>void=()=>{}
 native.compile.mockReturnValue(new Promise(resolve=>{finish=resolve}));native.accept.mockResolvedValue({analysisRunId:'ANR-existing'})
 const {result}=renderHook(()=>useTaskDecision('gc-review'))
 const intent={operation:'integrate-gc',measurementId:'MSR'}
 let first:Promise<unknown>,duplicate:Promise<unknown>
 // The hook flushes working edits before compiling, so compile lands one
 // microtask later; drain it inside act before asserting the dedupe.
 await act(async()=>{first=result.current(intent);duplicate=result.current(intent)})
 expect(native.compile).toHaveBeenCalledTimes(1);expect(native.accept).not.toHaveBeenCalled()
 await act(async()=>{finish({draftId:'DRAFT',revision:3,reviewHash:'reviewed',canAccept:true,diagnostics:[]});await first!;await duplicate!})
 expect(native.accept).toHaveBeenCalledTimes(1)
 expect(native.accept).toHaveBeenCalledWith({draftId:'DRAFT',revision:3,reviewHash:'reviewed'})
})
it('retains native validation refusal and never accepts missing scientific inputs',async()=>{
 native.compile.mockResolvedValue({canAccept:false,diagnostics:[{message:'Choose the original acquisition.'}]})
 const {result}=renderHook(()=>useTaskDecision('gc-review'))
 await expect(result.current({operation:'integrate-gc'})).rejects.toThrow('Choose the original acquisition.')
 expect(native.accept).not.toHaveBeenCalled()
})
