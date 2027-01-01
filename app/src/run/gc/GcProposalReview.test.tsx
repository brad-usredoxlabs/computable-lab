import {afterEach,expect,it,vi} from 'vitest'
import {cleanup,fireEvent,render,screen} from '@testing-library/react'
import {FormProposalProvider} from '../../shared/ai/FormProposal'
import {GcProposalReview,gcParameterChanges} from './GcProposalReview'

afterEach(cleanup)
const schema={properties:{timed_events:{title:'Timed integration events',items:{properties:{at_min:{title:'Time (min)'},integration:{title:'Integration'},area_reject_pa_min:{title:'Minimum peak area from here (pA·min)'},peak_width_s:{title:'Expected peak width from here (s)'}}}}}}
const before={area_reject_pa_min:1.666667,manual_splits:[{at_min:44.907}],timed_events:[{at_min:4.22,integration:'off'},{at_min:6.85,integration:'on'},{at_min:40,integration:'on',peak_width_s:15,area_reject_pa_min:2}]}
const after={...before,timed_events:before.timed_events.map(event=>event.at_min===40?{...event,area_reject_pa_min:0.5}:event)}
it('explains the reported change without dumping unchanged settings or JSON, and offers one acceptance action',()=>{
 const accept=vi.fn(),reject=vi.fn(),edit=vi.fn()
 render(<FormProposalProvider baseline={{'gc.parameters':before}} active operation="integrate-gc" review={{label:'Accept',busy:false,canAccept:true,onAccept:accept,onReject:reject}}><GcProposalReview parameters={after} parameterSchema={schema} onEdit={edit}/></FormProposalProvider>)
 expect(screen.getByText('From 40 min · Minimum peak area from here (pA·min)')).toBeVisible()
 expect(screen.getByText('2 → 0.5')).toBeVisible()
 expect(screen.queryByText(/1.666667|44.907|"timed_events"/)).toBeNull()
 expect(screen.getAllByRole('button',{name:'Accept and re-integrate'})).toHaveLength(1)
 expect(accept).not.toHaveBeenCalled()
 fireEvent.click(screen.getByRole('button',{name:'Edit settings'}));expect(edit).toHaveBeenCalledOnce();expect(accept).not.toHaveBeenCalled()
 fireEvent.click(screen.getByRole('button',{name:'Accept and re-integrate'}));expect(accept).toHaveBeenCalledOnce()
 fireEvent.click(screen.getByRole('button',{name:'Reject changes'}));expect(reject).toHaveBeenCalledOnce()
})
it('keeps blocked proposals unacceptable and gives long execution visible progress',()=>{
 const review={label:'Accept',busy:false,canAccept:false,onAccept:vi.fn(),onReject:vi.fn(),diagnostics:[{message:'The producing source changed. Review it again.'}]}
 const {rerender}=render(<FormProposalProvider baseline={{'gc.parameters':before}} active operation="integrate-gc" review={review}><GcProposalReview parameters={after} parameterSchema={schema} onEdit={vi.fn()}/></FormProposalProvider>)
 expect(screen.getByRole('button',{name:'Accept and re-integrate'})).toBeDisabled();expect(screen.getByRole('alert')).toHaveTextContent('producing source changed')
 rerender(<FormProposalProvider baseline={{'gc.parameters':before}} active operation="integrate-gc" review={{...review,busy:true,canAccept:true}}><GcProposalReview parameters={after} parameterSchema={schema} onEdit={vi.fn()}/></FormProposalProvider>)
 expect(screen.getByRole('button',{name:'Accepting and integrating…'})).toBeDisabled()
 expect(screen.getByRole('button',{name:'Reject changes'})).toBeDisabled()
})
it('matches timed events by declared time so an added window does not misrepresent later unchanged settings',()=>{
 const changes=gcParameterChanges(before,{...before,timed_events:[...before.timed_events.slice(0,2),{at_min:30,integration:'on',area_reject_pa_min:1},before.timed_events[2]]},schema)
 expect(changes.length).toBeGreaterThan(0);expect(changes.every(change=>change.label.startsWith('From 30 min'))).toBe(true)
})
