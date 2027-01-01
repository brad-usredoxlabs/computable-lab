import {act,cleanup,fireEvent,render,screen} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {useJourneyView} from './useJourneyView'
import {request} from '../shared/api/client'
vi.mock('../shared/api/client',()=>({request:vi.fn()}))
afterEach(()=>{cleanup();vi.useRealTimers();vi.resetAllMocks()})
function Probe(){const result=useJourneyView('controller',{conversationId:'CNV',taskId:'TASK'},1);return <><input aria-label="Unfinished field" defaultValue="retained edit"/><output>{result.error??result.view?.title??'Loading'}</output></>}
it('refreshes changed or revoked evidence on focus without a task revision or remounting unfinished fields',async()=>{
 vi.useFakeTimers();vi.mocked(request).mockResolvedValueOnce({title:'Original evidence'}).mockResolvedValueOnce({title:'Inputs need review'}).mockRejectedValueOnce(new Error('Evidence access denied'))
 render(<Probe/>);await act(async()=>{await vi.advanceTimersByTimeAsync(201)})
 fireEvent.change(screen.getByLabelText('Unfinished field'),{target:{value:'scientist edits'}})
 fireEvent(window,new Event('focus'));await act(async()=>{await vi.advanceTimersByTimeAsync(201)})
 expect(screen.getByText('Inputs need review')).toBeVisible();expect(screen.getByLabelText('Unfinished field')).toHaveValue('scientist edits')
 fireEvent(window,new Event('cl:records-changed'));await act(async()=>{await vi.advanceTimersByTimeAsync(201)})
 expect(screen.getByText('Evidence access denied')).toBeVisible();expect(screen.queryByText('Inputs need review')).toBeNull();expect(screen.getByLabelText('Unfinished field')).toHaveValue('scientist edits')
 expect(vi.mocked(request).mock.calls.every(([,options])=>options?.signal instanceof AbortSignal)).toBe(true)
});

it('keeps the map during edits but clears it when the current form changes',async()=>{
 vi.useFakeTimers()
 vi.mocked(request).mockResolvedValue({title:'Current form'})
 function MapProbe({revision,action}:{revision:number;action:string}){
  const {view}=useJourneyView('controller',{conversationId:'CNV',taskId:'TASK'},revision,action)
  return <output>{view?.title??'Loading'}</output>
 }
 const {rerender}=render(<MapProbe revision={1} action="a"/>)
 await act(async()=>{await vi.advanceTimersByTimeAsync(201)})
 rerender(<MapProbe revision={2} action="a"/>)
 expect(screen.getByText('Current form')).toBeVisible()
 rerender(<MapProbe revision={3} action="b"/>)
 expect(screen.getByText('Loading')).toBeVisible()
})
