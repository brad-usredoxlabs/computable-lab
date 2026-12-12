import {useEffect,useState} from 'react'
import {act,cleanup,render,screen,fireEvent} from '@testing-library/react'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {MemoryRouter,Route,Routes,useLocation,useParams} from 'react-router-dom'
import {OpenTabsProvider,useOpenTabs} from '../shell/OpenTabsContext'
import {HomeRedirect} from '../shell/HomeRedirect'
import {TabUrlSync} from '../shell/TabUrlSync'
import {SessionSyncProvider,useVerifiedSessionRoute} from './SessionSyncProvider'
import {SESSION_URL_STATE} from './sessionNavigation'

const {getSession,putSession}=vi.hoisted(()=>({getSession:vi.fn(),putSession:vi.fn()}))
vi.mock('../api/client',()=>({apiClient:{getSession,putSession}}))
const row=(id:string,date='2026-11-19T12:00:00Z')=>({session:{tabs:[{kind:'run',runId:id,title:id,activeRightPaneMode:'ai'}],activeTabId:'run:'+id,updatedAt:date,route:'/runs/'+id}})
function Page(){const {id}=useParams(),{openTab}=useOpenTabs();useEffect(()=>{openTab({id:'run:'+id,kind:'run',runId:id!,title:id!})},[id,openTab]);return <h1>{id}</h1>}
function Location(){const value=useLocation();return <output data-testid="location">{value.pathname}{value.search}</output>}
function mount(path='/',state?:object){return render(<OpenTabsProvider><MemoryRouter initialEntries={[{pathname:path.split('?')[0],search:path.includes('?')?'?'+path.split('?')[1]:'',state}]}><SessionSyncProvider><TabUrlSync/><Location/><Routes><Route path="/" element={<HomeRedirect/>}/><Route path="/runs/:id" element={<Page/>}/></Routes></SessionSyncProvider></MemoryRouter></OpenTabsProvider>)}
const flush=()=>act(async()=>{await Promise.resolve()})
const advance=()=>act(async()=>{await vi.advanceTimersByTimeAsync(600)})
beforeEach(()=>{vi.useFakeTimers();window.localStorage.clear();window.history.replaceState(null,'','/');getSession.mockReset();putSession.mockReset();putSession.mockResolvedValue(row('RUN-LOCAL','2026-11-19T11:00:00Z'))})
afterEach(()=>{cleanup();vi.useRealTimers()})
function seed(){window.localStorage.setItem('cl-open-tabs',JSON.stringify({tabs:[{tab:{id:'run:RUN-LOCAL',kind:'run',runId:'RUN-LOCAL',title:'RUN-LOCAL'},activeRightPaneMode:'ai'}],activeTabId:'run:RUN-LOCAL'}))}

it('waits at startup and restores the server route before the stale local page can register itself',async()=>{
 seed();let finish!:(value:ReturnType<typeof row>)=>void
 getSession.mockImplementation(()=>new Promise(resolve=>{finish=resolve}));mount()
 await advance();expect(screen.queryByRole('heading',{name:'RUN-LOCAL'})).not.toBeInTheDocument();expect(putSession).not.toHaveBeenCalled()
 await act(async()=>{finish(row('RUN-REMOTE'));await Promise.resolve()})
 expect(screen.getByRole('heading').textContent).toBe('RUN-REMOTE')
 expect(getSession).toHaveBeenCalledTimes(1)
})

it('navigates an already-open device to the active remote run on focus',async()=>{
 seed();mount('/runs/RUN-LOCAL?ws=run:RUN-LOCAL&wsa=run:RUN-LOCAL');await flush();await advance()
 expect(getSession).not.toHaveBeenCalled()
 getSession.mockResolvedValue(row('RUN-REMOTE'))
 await act(async()=>{window.dispatchEvent(new Event('focus'));await Promise.resolve()})
 expect(screen.getByRole('heading').textContent).toBe('RUN-REMOTE')
 expect(screen.getByTestId('location').textContent).toContain('/runs/RUN-REMOTE')
})

it('restores an automatically written URL on a later load instead of treating it as a pinned share',async()=>{
 seed();getSession.mockResolvedValue(row('RUN-REMOTE'))
 mount('/runs/RUN-LOCAL?ws=run:RUN-LOCAL&wsa=run:RUN-LOCAL',{[SESSION_URL_STATE]:true});await flush()
 expect(getSession).toHaveBeenCalledTimes(1)
 expect(screen.getByRole('heading').textContent).toBe('RUN-REMOTE')
})

it('only shares a controller-verified GC bookmark, including when the browser hides the page',async()=>{
 function Bookmark(){
  const [valid,setValid]=useState(false);
  useVerifiedSessionRoute(valid);
  return <button onClick={()=>setValid(true)}>Verify action</button>;
 }
 const path='/runs/R1/analysis?agentConversation=C&agentTask=T&agentAction=A';
 getSession.mockResolvedValue({session:{tabs:[]}});
 render(<OpenTabsProvider><MemoryRouter initialEntries={[path]}><SessionSyncProvider><Bookmark/></SessionSyncProvider></MemoryRouter></OpenTabsProvider>);
 await flush();await advance();
 act(()=>window.dispatchEvent(new Event('pagehide')));
 expect(putSession).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'Verify action'}));await advance();
 expect(putSession).toHaveBeenCalledWith(expect.objectContaining({route:path}));
})
