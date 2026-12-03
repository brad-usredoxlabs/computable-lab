import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react'
import {ContextualQueryButton} from './ContextualGraphQuery'
import {capabilities,query,result} from './tests/fixtures'
import * as api from '../shared/api/graphSearchClient'
import {request} from '../shared/api/client'
import {setCurrentUserId} from '../shared/api/base'
vi.mock('../shared/api/graphSearchClient',()=>({graphQueryCapabilities:vi.fn(),planGraphQuestion:vi.fn(),graphQuery:vi.fn(),graphPlanSearch:vi.fn(),graphSearch:vi.fn()}))
vi.mock('../shared/api/client',()=>({request:vi.fn()}))
beforeEach(()=>{setCurrentUserId('USR-CONTEXT');sessionStorage.clear();vi.mocked(api.graphQueryCapabilities).mockResolvedValue(capabilities);vi.mocked(api.graphQuery).mockResolvedValue(result)})
afterEach(()=>{cleanup();vi.resetAllMocks();setCurrentUserId(null)})
it('reopens native query history through the same viewer over a mounted unsaved editor',async()=>{
 vi.mocked(request).mockResolvedValue({completeness:'complete',actions:[{queries:[{id:'q1',query,interpretation:'Recorded protocol question',observedAt:'2026-12-03T12:00:00Z'}]}]})
 render(<><input aria-label="Parent experiment title" defaultValue="Unsaved biological intent"/><ContextualQueryButton target={{kind:'action',id:'ACT-CONTEXT'}}/></>)
 const opener=screen.getByRole('button',{name:'Find lab information'});opener.focus();fireEvent.click(opener)
 fireEvent.click(await screen.findByText(/Recorded protocol question/));const dialog=screen.getByRole('dialog',{name:'Find lab information'});await within(dialog).findByRole('table',{name:'Query results'})
 expect(api.graphQuery).toHaveBeenCalledWith(query,expect.any(AbortSignal));expect(screen.getByLabelText('Parent experiment title')).toHaveValue('Unsaved biological intent');fireEvent.click(within(dialog).getByRole('button',{name:'Close'}));expect(screen.queryByRole('dialog')).toBeNull();expect(document.activeElement).toBe(opener)
})
it('drops private contextual history when the selected actor changes',async()=>{
 vi.mocked(request).mockResolvedValue({completeness:'complete',actions:[{queries:[{id:'private',query,interpretation:'Private original question',observedAt:'2026-12-03T12:00:00Z'}]}]})
 const view=render(<ContextualQueryButton target={{kind:'action',id:'ACT-PRIVATE'}}/>);fireEvent.click(screen.getByRole('button',{name:'Find lab information'}));await screen.findByText(/Private original question/);setCurrentUserId('USR-OTHER');view.rerender(<ContextualQueryButton target={{kind:'action',id:'ACT-PRIVATE'}}/>);expect(screen.queryByRole('dialog')).toBeNull();expect(screen.queryByText(/Private original question/)).toBeNull()
})
