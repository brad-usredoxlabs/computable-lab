import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
const task=vi.hoisted(()=>({interaction:{status:'pending'},loading:false,draftTransport:{restore:vi.fn(),compile:vi.fn(),reject:vi.fn()},saveReview:vi.fn(),refresh:vi.fn()}))
vi.mock('../agent/AgentTaskProvider',()=>({useAgentTask:()=>task}))
import {ProtocolTaskAcceptance} from './ProtocolTaskAcceptance'
const compiled={draftId:'DRAFT-native',revision:1,reviewHash:'a'.repeat(64),canAccept:true,diagnostics:[],result:{familyTitle:'Source family',familyStepCount:4,procedureTitle:'Reviewed branch',procedureStepCount:2,summary:'Attach reviewed branch to original run.'}}
beforeEach(()=>{vi.clearAllMocks();task.draftTransport.restore.mockResolvedValue(null);task.draftTransport.compile.mockResolvedValue(compiled);task.saveReview.mockResolvedValue(undefined)})
afterEach(cleanup)
it('compiles the actual source review and delegates acceptance and navigation to the controller',async()=>{
 render(<ProtocolTaskAcceptance workbenchToken="wb-current" blocked={false} />)
 const review=await screen.findByRole('button',{name:'Review save'});expect((review as HTMLButtonElement).disabled).toBe(true)
 fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(review)
 fireEvent.click(await screen.findByRole('button',{name:'Accept and save'}))
 await waitFor(()=>expect(task.saveReview).toHaveBeenCalledWith(compiled))
 expect(task.draftTransport.compile).toHaveBeenCalledWith(expect.objectContaining({intent:{workbenchToken:'wb-current',reviewedSourceContext:true}}))
})
it('restores the exact linked attachment review without compiling or accepting on mount',async()=>{
 const restored={...compiled,result:{...compiled.result,summary:'Workstate proposal: 1 tab(s), active run:RUN-one.',sessionDocument:{tabs:[{title:'Origin run'}]}}}
 task.draftTransport.restore.mockResolvedValue({adapter:'workstate',compiled:restored})
 render(<ProtocolTaskAcceptance handoff blocked={false} />)
 await screen.findByText('Attach the saved procedure to Origin run. Existing methods and events stay in place.')
 expect(screen.queryByText(/Workstate proposal/)).toBeNull()
 fireEvent.click(await screen.findByRole('button',{name:'Attach and return'}));await waitFor(()=>expect(task.saveReview).toHaveBeenCalledWith(restored));expect(task.draftTransport.compile).not.toHaveBeenCalled()
})
it('keeps native diagnostics visible and disables saving a blocked or invalid draft',async()=>{
 task.draftTransport.restore.mockResolvedValue({adapter:'protocol-workbench',compiled:{...compiled,canAccept:false,diagnostics:[{severity:'error',message:'Edited lab methods require a local protocol.'}]}})
 render(<ProtocolTaskAcceptance blocked />)
 expect(await screen.findByRole('alert')).toHaveProperty('textContent','Edited lab methods require a local protocol.')
 expect((screen.getByRole('button',{name:'Accept and save'}) as HTMLButtonElement).disabled).toBe(true)
 expect(task.saveReview).not.toHaveBeenCalled()
})
it('sends the reviewed local method through the same native acceptance boundary',async()=>{
 const localMethod={rationale:'Use the lab formulation',substitutions:[]}
 render(<ProtocolTaskAcceptance workbenchToken="wb-current" blocked={false} localMethod={localMethod} />)
 fireEvent.click(await screen.findByRole('checkbox'));fireEvent.click(screen.getByRole('button',{name:'Review save'}))
 await screen.findByRole('button',{name:'Accept and save'});expect(task.draftTransport.compile).toHaveBeenCalledWith(expect.objectContaining({intent:{workbenchToken:'wb-current',reviewedSourceContext:true,localMethod}}));expect(task.saveReview).not.toHaveBeenCalled()
})
