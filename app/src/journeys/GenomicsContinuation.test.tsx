import {render,screen,fireEvent,waitFor} from '@testing-library/react'
import {MemoryRouter} from 'react-router-dom'
import {it,expect,vi} from 'vitest'
import {GenomicsContinuation} from './GenomicsContinuation'
import type {AgentTaskView} from '../types/agentTask'
const mocks=vi.hoisted(()=>({api:vi.fn(),observe:vi.fn()}))
vi.mock('../agent/AgentTaskProvider',()=>({useAgentTask:()=>({observe:mocks.observe})}))
vi.mock('../sequences/api',()=>({sequenceApi:mocks.api}))
it('inspects dependencies without starting work and sends one typed native continuation only on explicit choice',async()=>{
 const view={state:{conversationId:'CNV',revision:12,activeTaskId:null,tasks:[{taskId:'TASK',status:'completed',actions:[{actionId:'regions',adapterId:'sequence-regions',status:'consumed'}]}]},projection:{taskId:'TASK'}} as unknown as AgentTaskView
 const graph={steps:[{actionId:'regions',next:[{adapterId:'primer-design',label:'Design primers and probes'}],affected:[]}]};mocks.api.mockResolvedValueOnce(graph).mockResolvedValueOnce(view)
 render(<MemoryRouter><GenomicsContinuation view={view}/></MemoryRouter>);expect(mocks.api).not.toHaveBeenCalled();fireEvent.click(screen.getByText('Continue or review scientific dependencies'));await screen.findByRole('button',{name:'Design primers and probes'});expect(mocks.api).toHaveBeenCalledTimes(1);expect(mocks.observe).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'Design primers and probes'}));await waitFor(()=>expect(mocks.observe).toHaveBeenCalledWith(view));expect(mocks.api).toHaveBeenLastCalledWith('/journey/CNV/continue',{taskId:'TASK',actionId:'regions',expectedRevision:12,adapterId:'primer-design'})
})
