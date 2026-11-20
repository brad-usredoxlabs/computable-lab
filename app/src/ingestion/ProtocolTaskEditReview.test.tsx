import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
const mocks=vi.hoisted(()=>({controller:null as any,update:vi.fn(),native:vi.fn(),authoring:vi.fn()}))
vi.mock('../agent/AgentTaskProvider',()=>({useAgentTask:()=>mocks.controller}))
vi.mock('../shared/api/client',()=>({apiClient:{updateProtocolAuthoring:mocks.authoring}}))
vi.mock('../event-editor/right-pane/ai/ChangesPanel',()=>({protocolEditDiffFrom:()=>({stepUpdates:[{}]}),ChangesPanel:({onApply,onDiscard}:{onApply:()=>void;onDiscard:()=>void})=><><button onClick={onApply}>Apply draft changes</button><button onClick={onDiscard}>Reject draft changes</button></>}))
import {ProtocolTaskEditReview} from './ProtocolTaskEditReview'
const draft={kind:'protocol',recordId:'PRT-working',title:'Selected procedure',steps:[{stepId:'stain',kind:'other',label:'Stain',description:'Original'}]}
const view:any={checkpoint:{recordId:'PSW-ONE'},token:'source-review-1',sourceToken:'document-1',source:{id:'VPDF-ONE'},preview:{draft},choices:{}}
beforeEach(()=>{
 vi.clearAllMocks();mocks.native.mockImplementation(work=>work({conversationId:'C',taskId:'T',actionId:'A',expectedActionRevision:0}));mocks.update.mockResolvedValue(undefined)
 mocks.controller={native:mocks.native,update:mocks.update,view:{state:{activeTaskId:'T',tasks:[{taskId:'T',currentActionId:'A',actions:[{actionId:'A',workingValues:{}}],turns:[{actionId:'A',sources:[{recordId:'PSW-ONE',revision:view.token}],delivery:{deliveryId:'reply-1',result:{protocolEdit:{protocolId:'PSW-ONE',ops:[{op:'step_update',stepId:'stain',description:'Revised'}]}}}}]}]}}}
 mocks.authoring.mockImplementation(async(_run,input)=>({...view,preview:{draft:input.draft}}))
});afterEach(cleanup)
it('restores the actual stored proposal and validates it without applying until native Accept',async()=>{
 const applied=vi.fn();render(<ProtocolTaskEditReview runId="RUN-ONE" view={view} blocked={false} onApplied={applied} />)
 await screen.findByRole('button',{name:'Apply draft changes'});expect(mocks.authoring).toHaveBeenCalledTimes(1);expect(mocks.authoring.mock.calls[0]![1]).toMatchObject({operation:'preview-edit',expectedToken:view.token,draft:{steps:[{stepId:'stain',description:'Revised'}]}});expect(mocks.update).not.toHaveBeenCalled();expect(applied).not.toHaveBeenCalled()
 fireEvent.click(screen.getByRole('button',{name:'Apply draft changes'}));await waitFor(()=>expect(applied).toHaveBeenCalled());expect(mocks.authoring.mock.calls[1]![1].operation).toBe('edit');expect(mocks.update).toHaveBeenCalledWith({pendingDraft:null,proposalDisposition:{deliveryId:'reply-1',status:'applied'}})
})
it('rejects a proposal durably without writing a working draft',async()=>{
 render(<ProtocolTaskEditReview runId="RUN-ONE" view={view} blocked={false} onApplied={vi.fn()} />);fireEvent.click(await screen.findByRole('button',{name:'Reject draft changes'}));expect(mocks.authoring).toHaveBeenCalledTimes(1);expect(mocks.update).toHaveBeenCalledWith({proposalDisposition:{deliveryId:'reply-1',status:'rejected'}})
})
it('refuses a changed source checkpoint without rebasing or exposing Apply',async()=>{
 render(<ProtocolTaskEditReview runId="RUN-ONE" view={{...view,token:'changed'}} blocked={false} onApplied={vi.fn()} />);await screen.findByText(/draft changed since this proposal/i);expect(mocks.authoring).not.toHaveBeenCalled();expect(screen.queryByRole('button',{name:'Apply draft changes'})).toBeNull()
})
it('never resurrects a rejected proposal on cold mount',()=>{
 mocks.controller.view.state.tasks[0].actions[0].workingValues.proposalDisposition={deliveryId:'reply-1',status:'rejected'};render(<ProtocolTaskEditReview runId="RUN-ONE" view={view} blocked={false} onApplied={vi.fn()} />);expect(mocks.authoring).not.toHaveBeenCalled();expect(screen.queryByTestId('protocol-task-edit-review')).toBeNull()
})
