import {afterEach,expect,it,vi} from 'vitest'
import {cleanup,render,screen,waitFor,act} from '@testing-library/react'
import {EventEditorProvider,useEventEditor} from './EventEditorContext'
const mocks=vi.hoisted(()=>({load:vi.fn()}))
vi.mock('../shared/api/client',()=>({apiClient:{getPlatforms:async()=>[],getRecord:async()=>({payload:{}})}}))
vi.mock('./eventGraphPersistence',async importOriginal=>({...await importOriginal<typeof import('./eventGraphPersistence')>(),loadAcceptedEventGraph:mocks.load}))
afterEach(()=>{cleanup();vi.clearAllMocks()})
it('holds controller delivery until the exact saved graph has loaded, even after platforms are ready',async()=>{
 let finish!:(graph:any)=>void;mocks.load.mockImplementation(()=>new Promise(resolve=>{finish=resolve}))
 function Probe(){const {ready,state}=useEventEditor();return <p data-testid="ready">{String(ready)}:{state.loadState}:{state.eventGraphId}</p>}
 render(<EventEditorProvider eventGraphId="EVG-SAVED"><Probe/></EventEditorProvider>)
 await waitFor(()=>expect(screen.getByTestId('ready').textContent).toBe('false:ready:'))
 await act(async()=>finish({eventGraphId:'EVG-SAVED',events:[],labwares:{},equipments:{},placements:[]}))
 await waitFor(()=>expect(screen.getByTestId('ready').textContent).toBe('true:ready:EVG-SAVED'))
})
