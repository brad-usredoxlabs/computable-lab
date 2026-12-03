import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {StrictMode as ReactStrictMode} from 'react'
import {cleanup,render,screen} from '@testing-library/react'
import {MemoryRouter} from 'react-router-dom'
import {GraphSearchPage} from './GraphSearchPage'
import {GraphQueryWorkspace} from './GraphQueryWorkspace'
import * as api from '../shared/api/graphSearchClient'
import {capabilities,query,result} from './tests/fixtures'
vi.mock('../shared/shell',()=>({AppShell:({leftPane}:{leftPane:React.ReactNode})=><main>{leftPane}</main>}))
vi.mock('../shared/shell/WorkspaceTabStrip',()=>({WorkspaceTabStrip:()=>null}))
vi.mock('../shared/api/graphSearchClient',()=>({graphQueryCapabilities:vi.fn(),planGraphQuestion:vi.fn(),graphQuery:vi.fn(),graphPlanSearch:vi.fn(),graphSearch:vi.fn()}))
beforeEach(()=>{sessionStorage.clear();vi.mocked(api.graphQueryCapabilities).mockResolvedValue(capabilities);vi.mocked(api.planGraphQuestion).mockResolvedValue({queryVersion:2,status:'ready',planningId:'ACT-PAGE',resolutions:[],query,explain:'Protocols',deterministic:true,result})})
afterEach(()=>{cleanup();vi.resetAllMocks()})
it('uses the original global/splash question from the routed Find URL',async()=>{render(<MemoryRouter initialEntries={['/find?q=Find%20protocols']}><GraphSearchPage/></MemoryRouter>);await screen.findByRole('table',{name:'Query results'});expect(screen.getByLabelText('Question')).toHaveValue('Find protocols');expect(api.planGraphQuestion).toHaveBeenCalledTimes(1)})
it('recovers mount replay without an aborted search leaving the surface empty',async()=>{render(<ReactStrictMode><GraphQueryWorkspace initialQuestion="Find protocols"/></ReactStrictMode>);await screen.findByRole('table',{name:'Query results'});expect(screen.queryByText('Finding matching lab information…')).toBeNull()})
