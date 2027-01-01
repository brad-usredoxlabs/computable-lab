import {expect,it,vi} from 'vitest'
import {render,screen,fireEvent} from '@testing-library/react'
import {CompositionCard} from './CompositionCard'

it('reviews the compiled order before invocation and submits explicit revisions without accepting scientific work',()=>{
 const start=vi.fn(),reject=vi.fn(),revise=vi.fn()
 render(<CompositionCard plan={{id:'plan',revision:1,reviewHash:'hash',status:'proposed',steps:[{id:'one',title:'Material acquisition',query:'first',status:'pending'},{id:'two',title:'Labware creation',query:'plate',status:'pending'}],compilation:{diagnostics:[]}}} busy={false} onStart={start} onReject={reject} onRevise={revise}/>);
 expect(screen.getByText(/first/)).toBeTruthy();fireEvent.click(screen.getByRole('button',{name:'Continue journey'}));expect(start).toHaveBeenCalledTimes(1)
 fireEvent.change(screen.getByRole('textbox',{name:'Revise journey'}),{target:{value:'Keep the current material review and resolve the plate next.'}});fireEvent.click(screen.getByRole('button',{name:'Revise journey'}));expect(revise).toHaveBeenCalledWith('Keep the current material review and resolve the plate next.')
 fireEvent.click(screen.getByRole('button',{name:'Discard journey'}));expect(reject).toHaveBeenCalledTimes(1)
})
it('shows compiler diagnostics and refuses invocation of a blocked plan',()=>{
 render(<CompositionCard plan={{id:'plan',revision:1,reviewHash:'hash',status:'blocked',steps:[],compilation:{diagnostics:[{severity:'error',message:'qPCR is not installed.'}]}}} busy={false} onStart={vi.fn()} onReject={vi.fn()} onRevise={vi.fn()}/>);
 expect(screen.getByText('qPCR is not installed.')).toBeTruthy();expect(screen.queryByRole('button',{name:'Continue journey'})).toBeNull()
})
it('lets a failed planner retry the original instruction without asking for a scientific revision',()=>{
 const revise=vi.fn()
 render(<CompositionCard plan={{id:'plan',revision:1,reviewHash:'hash',status:'blocked',instruction:'Resolve the original mixture',steps:[],compilation:{diagnostics:[{code:'COMPOSITION_PLANNER_UNAVAILABLE',severity:'error',message:'The planner is unavailable.'}]}}} busy={false} onStart={vi.fn()} onReject={vi.fn()} onRevise={revise}/>);
 expect(screen.queryByText('Journey · 0/0 resolved')).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'Retry planning'}))
 expect(revise).toHaveBeenCalledWith('Resolve the original mixture')
 expect(screen.queryByRole('button',{name:'Continue journey'})).toBeNull()
})
it('explains an unavailable origin without suggesting a revision could enable it',()=>{
 render(<CompositionCard plan={{id:'p',revision:1,reviewHash:'h',status:'blocked',steps:[{id:'one',title:'Review',query:'Item',status:'pending'}],compilation:{diagnostics:[{code:'COMPOSITION_ORIGIN_UNAVAILABLE',severity:'error',message:'internal diagnostic'}]}}} busy={false} onStart={vi.fn()} onReject={vi.fn()} onRevise={vi.fn()}/>)
 expect(screen.getByText('Blocked · 0 of 1 resolved')).toBeTruthy()
 expect(screen.getByRole('link',{name:'Open Runs in a new tab'}).getAttribute('href')).toBe('/runs')
 expect(screen.queryByRole('button',{name:'Revise journey'})).toBeNull()
 expect(screen.queryByRole('button',{name:'Continue journey'})).toBeNull()
})
it('rechecks a parked project plan separately from starting it and shows paired answers',()=>{
 const check=vi.fn(),start=vi.fn()
 render(<CompositionCard plan={{id:'saved',revision:1,reviewHash:'hash',status:'blocked',steps:[],compilation:{diagnostics:[{code:'COMPOSITION_ORIGIN_UNAVAILABLE',severity:'error',message:'old'}]}}} busy={false} onStart={start} onReject={vi.fn()} onRevise={vi.fn()} onRecheck={check} answers={[{question:'Width?',value:'32'}]}/>)
 fireEvent.click(screen.getByRole('button',{name:'Recheck journey'}))
 expect(check).toHaveBeenCalledOnce()
 expect(start).not.toHaveBeenCalled()
 fireEvent.click(screen.getByText('Your answers (1)'))
 expect(screen.getByText('Width?')).toBeVisible()
 expect(screen.getByText('32')).toBeVisible()
})
