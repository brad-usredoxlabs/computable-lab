import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {AgentPlanCard} from './AgentPlanCard'
import type {AgentPlan} from '../types/agentTask'

afterEach(cleanup)

it('runs one phase and only continues after the checkpoint was saved',async()=>{
  const run=vi.fn()
  const update=vi.fn().mockRejectedValueOnce(new Error('Stale plan')).mockResolvedValue(undefined)
  const plan:AgentPlan={status:'active',steps:[{title:'Inspect',status:'pending'},{title:'Summarize',status:'pending'}]}
  const props={run,update,plan,busy:false}
  const view=render(<AgentPlanCard {...props}/>)
  fireEvent.click(screen.getByText('Run phase 1'))
  expect(run).toHaveBeenCalledWith(0)
  plan.steps[0]!.status='review'
  view.rerender(<AgentPlanCard {...props}/>)
  fireEvent.click(screen.getByText('Confirm and continue'))
  expect(await screen.findByRole('alert')).toHaveTextContent('Stale plan')
  expect(run).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByText('Confirm and continue'))
  await waitFor(()=>expect(run).toHaveBeenLastCalledWith(1))
})

it('edits only unfinished phases and distinguishes a capability blocker',async()=>{
  const update=vi.fn().mockResolvedValue(undefined)
  render(<AgentPlanCard plan={{status:'active',steps:[{title:'Inspect',status:'completed'},
    {title:'Summarize',status:'blocked',reason:'Unavailable here'}]}} busy={false} run={vi.fn()} update={update}/>)
  expect(screen.getByText('Unavailable here')).toBeVisible()
  expect(screen.queryByText(/Confirm phase/)).toBeNull()
  fireEvent.click(screen.getByText('Edit plan'))
  const input=screen.getByRole('textbox')
  expect(input).toHaveValue('Summarize')
  fireEvent.change(input,{target:{value:'Read\nReport'}})
  fireEvent.click(screen.getByText('Save plan'))
  await waitFor(()=>expect(update).toHaveBeenCalledWith('edit',['Read','Report']))
})
