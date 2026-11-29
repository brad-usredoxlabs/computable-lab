import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
const mocks=vi.hoisted(()=>({read:vi.fn(),continue:vi.fn(async()=>{}),resume:vi.fn(async()=>{}),current:vi.fn(async()=>{}),chatPending:false}))
vi.mock('../../shared/api/agentTaskClient',()=>({agentTaskApi:{continuation:mocks.read}}))
vi.mock('../../agent/AgentTaskProvider',()=>({useAgentTask:()=>({view:{state:{conversationId:'CNV',revision:3,activeTaskId:'TASK',tasks:[{taskId:'TASK',currentActionId:'standard',actions:[{actionId:'standard',adapterId:'gc-review'}]}]},projection:{taskId:'TASK'}},continueComponent:mocks.continue,resumeComponent:mocks.resume,returnToCurrent:mocks.current,chatPending:mocks.chatPending})}))
import {GcStandardContinuation} from './GcStandardContinuation'
import {GcGroupEditor} from './GcGroupEditor'
afterEach(()=>{cleanup();vi.resetAllMocks();mocks.chatPending=false})
const context={source:{taskId:'TASK',actionId:'standard'},lifecycle:{pendingReview:null,acceptedOutputs:{annotatedStandard:{status:'ready',value:{id:'GCSTD-existing',revisionRef:{id:'REV-frozen'}}}},destinations:[{id:'compare-multiple-samples',status:'ready',transitionSupported:true}]},resumeAvailable:false}
it('opens the declared multi-sample owner with the saved version even when no review is pending',async()=>{
 mocks.read.mockResolvedValue(context);render(<GcStandardContinuation/>);expect(await screen.findByText('REV-frozen')).toBeTruthy();const button=screen.getByRole('button',{name:'Compare multiple samples'});expect(button).toBeEnabled();fireEvent.click(button);await waitFor(()=>expect(mocks.continue).toHaveBeenCalledWith(context,'compare-multiple-samples'));expect(mocks.resume).not.toHaveBeenCalled()
})
it('keeps legacy reviews without an annotated artifact explicit instead of publishing during navigation',async()=>{
 mocks.read.mockResolvedValue({...context,lifecycle:{...context.lifecycle,acceptedOutputs:{annotatedStandard:{status:'missing'}},destinations:[{id:'compare-multiple-samples',status:'missing',transitionSupported:true,diagnostic:'An explicit publication review is required.'}]}});render(<GcStandardContinuation/>);expect(await screen.findByText('An explicit publication review is required.')).toBeTruthy();expect(screen.getByRole('button',{name:'Compare multiple samples'})).toBeDisabled();expect(mocks.continue).not.toHaveBeenCalled()
})
it('explains the pending AI response and enables the saved-standard button when it finishes',async()=>{
 mocks.chatPending=true;mocks.read.mockResolvedValue(context);mocks.continue.mockResolvedValue(undefined)
 const page=render(<GcStandardContinuation/>);expect(await screen.findByText('REV-frozen')).toBeTruthy()
 const button=screen.getByRole('button',{name:'Compare multiple samples'});expect(button).toBeDisabled();expect(screen.getByRole('status').textContent).toContain('Preparing AI response')
 fireEvent.click(button);expect(mocks.continue).not.toHaveBeenCalled()
 mocks.chatPending=false;page.rerender(<GcStandardContinuation/>);expect(button).toBeEnabled();expect(screen.queryByRole('status')).toBeNull()
 fireEvent.click(button);await waitFor(()=>expect(mocks.continue).toHaveBeenCalledWith(context,'compare-multiple-samples'))
})
it('declares a provisional unresolved group without inventing fractions; declared fractions require a complete unit sum',async()=>{
 const add=vi.fn(),library={id:'fixture',candidates:[{compoundId:'FAME-LOCAL:a',name:'A'},{compoundId:'FAME-LOCAL:b',name:'B'}]} as any;render(<GcGroupEditor library={library} peak={1} disabled={false} onAdd={add}/>);fireEvent.click(screen.getByRole('button',{name:'Declare a co-eluting group…'}));fireEvent.click(screen.getByLabelText('A'));fireEvent.click(screen.getByLabelText('B'));fireEvent.change(screen.getByLabelText('Allocation basis'),{target:{value:'declared-fraction'}});fireEvent.click(screen.getByRole('button',{name:'Add group to the review'}));expect(screen.getByRole('alert').textContent).toContain('sum to 1');expect(add).not.toHaveBeenCalled();fireEvent.change(screen.getByLabelText('Allocation basis'),{target:{value:'unresolved'}});fireEvent.click(screen.getByRole('button',{name:'Add group to the review'}));expect(add).toHaveBeenCalledWith(expect.objectContaining({basis:'unresolved',members:[{compoundRef:expect.objectContaining({id:'FAME-LOCAL:a'})},{compoundRef:expect.objectContaining({id:'FAME-LOCAL:b'})}]}))
})
