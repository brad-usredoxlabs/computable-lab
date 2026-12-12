import {render,screen,waitFor,fireEvent,cleanup} from '@testing-library/react'
import {it,expect,vi,afterEach} from 'vitest'
import {NativeJourneyMap} from './NativeJourneyMap'
import {request} from '../shared/api/client'
vi.mock('../shared/api/client',()=>({request:vi.fn()}))
afterEach(()=>{cleanup();vi.resetAllMocks()})
it('opens a server-projected board without saving or running and keeps draft changes distinct',async()=>{
 vi.mocked(request).mockResolvedValue({id:'gc:test',title:'Original question',definitionId:'gc-review',definitionVersion:1,status:'active',currentStepId:'integrate',lanes:[{id:'main',label:'GC',steps:[{id:'integrate',label:'Integrate trace',description:'Inspect original evidence',board:'gc-integrate',completion:'saved',execution:'failed',freshness:'needs-review',pendingChanges:0,status:'completed',canOpen:true,sources:[],attention:'Latest attempt failed; saved evidence retained.'}]}]})
 render(<><NativeJourneyMap definition="gc-review" context={{measurementId:'MSR'}} pendingChanges={2}/><details data-journey-board="gc-integrate" tabIndex={-1}><summary>Settings</summary></details></>);await screen.findByText('Latest attempt failed; saved evidence retained.');expect(screen.getByText(/2 unsaved identity/)).toBeVisible();fireEvent.click(screen.getByRole('button',{name:'Integrate trace Done'}));fireEvent.click(screen.getByRole('button',{name:'Open Integrate trace'}));expect(document.querySelector('details[data-journey-board]')).toHaveAttribute('open');expect(request).toHaveBeenCalledTimes(1);expect(vi.mocked(request).mock.calls[0]![1]).toMatchObject({signal:expect.any(AbortSignal)})
})
it('refuses to invent progress after a projection error and permits an explicit retry',async()=>{
 vi.mocked(request).mockRejectedValueOnce(new Error('Pinned evidence unavailable')).mockResolvedValueOnce({id:'gc:test',title:'GC',lanes:[],status:'active'});render(<NativeJourneyMap definition="gc-review" context={{measurementId:'MSR'}}/>);await screen.findByRole('alert');expect(screen.queryByText('Done')).toBeNull();fireEvent.click(screen.getByRole('button',{name:'Refresh journey evidence'}));await waitFor(()=>expect(request).toHaveBeenCalledTimes(2))
})
