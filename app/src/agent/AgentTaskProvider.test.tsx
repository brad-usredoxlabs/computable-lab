import {act,cleanup,fireEvent,render,renderHook,screen,waitFor} from '@testing-library/react'
import {MemoryRouter,useLocation} from 'react-router-dom'
import {afterEach,expect,it,vi} from 'vitest'
import {AgentTaskProvider,useAgentTask} from './AgentTaskProvider'
import {OpenTabsProvider,useOpenTabs} from '../shared/shell/OpenTabsContext'
import {agentTaskApi} from '../shared/api/agentTaskClient'
vi.mock('../shared/api/agentTaskClient',()=>({agentTaskApi:{workingAnalysis:vi.fn(),performOperation:vi.fn(),composition:vi.fn(),compileReview:vi.fn(),rejectReview:vi.fn(),nativeReview:vi.fn(),attach:vi.fn(),start:vi.fn(),get:vi.fn(),update:vi.fn(),advance:vi.fn(),select:vi.fn(),save:vi.fn(),settle:vi.fn()}}))
afterEach(()=>{cleanup();vi.resetAllMocks();vi.unstubAllGlobals()})
const view={state:{conversationId:'CNV-test',revision:2,activeTaskId:'TASK-test',binding:{endpoint:'event-editor' as const,threadId:'original-thread',scope:'RUN-test'},tasks:[{taskId:'TASK-test',status:'waiting',context:{},currentActionId:'action-test',actions:[{actionId:'action-test',status:'pending' as const,input:{},workingValues:{query:'Saved query'}}]}]},projection:{route:'/ingestion/materials?agentConversation=CNV-test&agentTask=TASK-test',originRoute:'/runs/RUN-test',taskId:'TASK-test',binding:{endpoint:'event-editor' as const,threadId:'original-thread',scope:'RUN-test'}}}
function Probe(){const task=useAgentTask(),location=useLocation();return <><output data-testid="route">{location.pathname}{location.search}</output><output>{task?.view?.state.binding.threadId}</output><output>{String(task?.interaction?.workingValues.query??'')}</output><button onClick={()=>task?.detach()}>Leave task</button><button onClick={()=>void task?.launch('/ingestion/materials?taskAdapter=material-acquisition&pendingCheckpoint='+encodeURIComponent(JSON.stringify({checkpointId:'cp-original',endpoint:'event-editor',threadId:'original-thread'}))+'&clarificationRequest=fact-one&door=add-from-vendor-or-ontology')}>Open interaction</button></>}
it('sends explicit planning commands over HTTP when crypto.randomUUID is unavailable, preserving the original task',async()=>{
 const getRandomValues=crypto.getRandomValues.bind(crypto)
 vi.stubGlobal('crypto',{getRandomValues})
 const plan={id:'plan',revision:1,reviewHash:'review-hash',status:'proposed' as const,instruction:'Original mixture',steps:[],compilation:{diagnostics:[]}}
 const planned={...view,state:{...view.state,tasks:[{...view.state.tasks[0],composition:plan}]}}
 vi.mocked(agentTaskApi.get).mockResolvedValue(planned)
 vi.mocked(agentTaskApi.composition).mockResolvedValue(planned)
 const hook=renderHook(()=>useAgentTask(),{wrapper:({children})=><MemoryRouter initialEntries={[view.projection.route]}><AgentTaskProvider>{children}</AgentTaskProvider></MemoryRouter>})
 await waitFor(()=>expect(hook.result.current?.view).toBeTruthy())
 for(const operation of ['compile','start','reject'] as const){await act(async()=>{await hook.result.current!.compose(operation,operation==='compile'?'Original mixture':undefined)})}
 expect(agentTaskApi.composition).toHaveBeenCalledTimes(3)
 const commands=vi.mocked(agentTaskApi.composition).mock.calls
 expect(new Set(commands.map(call=>call[2].commandId)).size).toBe(3)
 for(const [id,,payload] of commands){expect(id).toBe(view.state.conversationId);expect(payload.taskId).toBe('TASK-test');expect(payload.commandId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)}
 expect(commands[0][2].instruction).toBe('Original mixture')
 expect(commands[1][2].reviewHash).toBe('review-hash')
})
it('persists the interaction before projecting the page and restores its original conversation',async()=>{
 let finish:(value:typeof view)=>void=()=>{};vi.mocked(agentTaskApi.start).mockReturnValue(new Promise(resolve=>{finish=resolve}));vi.mocked(agentTaskApi.get).mockResolvedValue(view)
 render(<MemoryRouter initialEntries={['/runs/RUN-test']}><AgentTaskProvider><Probe/></AgentTaskProvider></MemoryRouter>)
 fireEvent.click(screen.getByRole('button',{name:'Open interaction'}));expect(screen.getByTestId('route').textContent).toBe('/runs/RUN-test')
 finish(view);await waitFor(()=>expect(screen.getByTestId('route').textContent).toContain('agentConversation=CNV-test'))
 expect(await screen.findByText('original-thread')).toBeTruthy()
})
it('cold-loads server working values using only task identity',async()=>{
 vi.mocked(agentTaskApi.get).mockResolvedValue(view)
 render(<MemoryRouter initialEntries={[view.projection.route]}><AgentTaskProvider><Probe/></AgentTaskProvider></MemoryRouter>)
 expect(await screen.findByText('Saved query')).toBeTruthy();expect(screen.getByText('original-thread')).toBeTruthy()
})
it('restores the controller-selected protocol on an already-open original run route',async()=>{
 const route='/runs/RUN-test?agentConversation=CNV-test&agentTask=TASK-test',completed={...view,state:{...view.state,activeTaskId:null,tasks:[{...view.state.tasks[0]!,status:'completed',currentActionId:undefined,actions:[]}]},projection:{...view.projection,route:route+'&protocol=PRT-reviewed'}}
 vi.mocked(agentTaskApi.get).mockResolvedValue(completed)
 render(<MemoryRouter initialEntries={[route]}><AgentTaskProvider><Probe/></AgentTaskProvider></MemoryRouter>)
 await waitFor(()=>expect(screen.getByTestId('route').textContent).toContain('protocol=PRT-reviewed'))
})

function ChatEntryProbe(){const task=useAgentTask(),location=useLocation();return <><output data-testid="route">{location.pathname}{location.search}</output><output>{task?.view?.state.revision}</output><button onClick={()=>void task?.connect(view.state.binding)}>Attach thread</button><button onClick={()=>task?.observe(view)}>Observe turn</button><button onClick={()=>task?.observe({...view,state:{...view.state,revision:1}})}>Observe older frame</button></>}
it('discovers an existing pending task from the conversation without needing a URL bookmark',async()=>{
 vi.mocked(agentTaskApi.attach).mockResolvedValue({view});vi.mocked(agentTaskApi.get).mockResolvedValue(view)
 render(<MemoryRouter initialEntries={['/runs/RUN-test']}><AgentTaskProvider><ChatEntryProbe/></AgentTaskProvider></MemoryRouter>)
 fireEvent.click(screen.getByRole('button',{name:'Attach thread'}));await waitFor(()=>expect(screen.getByTestId('route').textContent).toContain('/ingestion/materials?agentConversation=CNV-test'))
})
it('adopts streamed ownership and ignores a late older frame',async()=>{
 vi.mocked(agentTaskApi.get).mockResolvedValue(view)
 render(<MemoryRouter initialEntries={['/runs/RUN-test']}><AgentTaskProvider><ChatEntryProbe/></AgentTaskProvider></MemoryRouter>)
 fireEvent.click(screen.getByRole('button',{name:'Observe turn'}));await waitFor(()=>expect(screen.getByTestId('route').textContent).toContain('agentConversation=CNV-test'))
 fireEvent.click(screen.getByRole('button',{name:'Observe older frame'}));expect(screen.getByText('2')).toBeTruthy()
})
it('does not reclaim the page when an old launch finishes after leaving its thread',async()=>{
 let finish:(value:typeof view)=>void=()=>{};vi.mocked(agentTaskApi.start).mockReturnValue(new Promise(resolve=>{finish=resolve}))
 render(<MemoryRouter initialEntries={['/runs/RUN-test']}><AgentTaskProvider><Probe/></AgentTaskProvider></MemoryRouter>)
 fireEvent.click(screen.getByRole('button',{name:'Open interaction'}));fireEvent.click(screen.getByRole('button',{name:'Leave task'}));await act(async()=>finish(view))
 await waitFor(()=>expect(screen.getByTestId('route').textContent).toBe('/runs/RUN-test'));expect(screen.queryByText('original-thread')).toBeNull()
})
it('waits for native form edits before binding chat, and chat metadata cannot discard that edit',async()=>{
 vi.mocked(agentTaskApi.get).mockResolvedValue(view)
 const {result}=renderHook(()=>useAgentTask(),{wrapper:({children})=><MemoryRouter initialEntries={[view.projection.route]}><AgentTaskProvider>{children}</AgentTaskProvider></MemoryRouter>})
 await waitFor(()=>expect(result.current?.interaction).toBeTruthy())
 let finish:(value:typeof view)=>void=()=>{}
 vi.mocked(agentTaskApi.update).mockReturnValue(new Promise(resolve=>{finish=resolve}))
 let write:Promise<void>,prepared:Promise<unknown>,settled=false
 act(()=>{result.current!.beginEdit();write=result.current!.update({query:'Edited grade 98%'});prepared=result.current!.prepareTurn(view.state.binding,'revise').then(value=>{settled=true;return value})})
 await waitFor(()=>expect(agentTaskApi.update).toHaveBeenCalled());expect(settled).toBe(false)
 act(()=>result.current!.observe({...view,state:{...view.state,revision:3}}))
 const saved={...view,state:{...view.state,revision:4,tasks:[{...view.state.tasks[0],actions:[{...view.state.tasks[0].actions[0],revision:1,workingValues:{query:'Edited grade 98%'}}]}]}}
 await act(async()=>{finish(saved);await write!})
 expect(await prepared!).toEqual({conversationId:'CNV-test',taskId:'TASK-test',actionId:'action-test',purpose:'revise',expectedRevision:4})
 expect(result.current!.interaction?.workingValues.query).toBe('Edited grade 98%')
})

it('waits for a native rejection before compiling the next review against its new controller revision',async()=>{
 vi.mocked(agentTaskApi.get).mockResolvedValue(view as any);let finish:(next:any)=>void=()=>{};vi.mocked(agentTaskApi.rejectReview).mockReturnValue(new Promise(resolve=>{finish=resolve}));const next={...view,state:{...view.state,revision:3}};vi.mocked(agentTaskApi.compileReview).mockResolvedValue({view:next,compiled:{draftId:'DRAFT-next'}} as any);
 const wrapper=({children}:{children:React.ReactNode})=><MemoryRouter initialEntries={['/ingestion/materials?agentConversation=CNV-test']}><AgentTaskProvider>{children}</AgentTaskProvider></MemoryRouter>;
 const hook=renderHook(()=>useAgentTask(),{wrapper});await waitFor(()=>expect(hook.result.current?.interaction).toBeTruthy());
 let rejected:Promise<void>,compiled:Promise<unknown>;act(()=>{rejected=hook.result.current!.draftTransport.reject();compiled=hook.result.current!.draftTransport.compile({adapter:'gc-review',intent:{operation:'attach-gc-package'}})});await waitFor(()=>expect(agentTaskApi.rejectReview).toHaveBeenCalled());expect(agentTaskApi.compileReview).not.toHaveBeenCalled();await act(async()=>{finish(next);await rejected;await compiled});expect(agentTaskApi.compileReview).toHaveBeenCalledWith('CNV-test',expect.objectContaining({expectedRevision:3}));
})

it('waits for queued rejection before preparing a follow-up and refuses rejection during an active AI response',async()=>{
 vi.mocked(agentTaskApi.get).mockResolvedValue(view as any);let finish!:(next:any)=>void;vi.mocked(agentTaskApi.rejectReview).mockReturnValue(new Promise(resolve=>{finish=resolve}));
 const wrapper=({children}:{children:React.ReactNode})=><MemoryRouter initialEntries={[view.projection.route]}><AgentTaskProvider>{children}</AgentTaskProvider></MemoryRouter>;
 const hook=renderHook(()=>useAgentTask(),{wrapper});await waitFor(()=>expect(hook.result.current?.interaction).toBeTruthy());
 let rejected!:Promise<void>,prepared!:ReturnType<NonNullable<typeof hook.result.current>['prepareTurn']>;let ready=false;
 act(()=>{rejected=hook.result.current!.draftTransport.reject();prepared=hook.result.current!.prepareTurn(view.state.binding);void prepared.then(()=>{ready=true})});
 await waitFor(()=>expect(agentTaskApi.rejectReview).toHaveBeenCalledOnce());expect(ready).toBe(false);
 await act(async()=>{finish({...view,state:{...view.state,revision:3}});await rejected;expect((await prepared)?.expectedRevision).toBe(3)});
 const running=structuredClone(view) as any;running.state.revision=4;running.state.tasks[0].turns=[{phase:'compiling',messageId:'running'}];
 act(()=>hook.result.current!.observe(running));expect(hook.result.current!.chatPending).toBe(true);
 await expect(hook.result.current!.draftTransport.reject()).rejects.toThrow(/current AI response/);expect(agentTaskApi.rejectReview).toHaveBeenCalledOnce();
});

it('keeps a saved inspection open while loading or refreshing a completed task',async()=>{
 const completed=structuredClone(view) as any;completed.state.activeTaskId=null;completed.state.tasks[0].status='completed';delete completed.state.tasks[0].currentActionId
 vi.mocked(agentTaskApi.get).mockResolvedValue(completed)
 const inspect='/sequences/oligo-comparison/ANR-saved?agentConversation=CNV-test&agentInspect=action-test'
 function InspectProbe(){const task=useAgentTask(),location=useLocation();return <><output data-testid="inspected-route">{location.pathname}{location.search}</output><button onClick={()=>void task?.refresh()}>Refresh saved evidence</button></>}
 render(<MemoryRouter initialEntries={[inspect]}><AgentTaskProvider><InspectProbe/></AgentTaskProvider></MemoryRouter>)
 await waitFor(()=>expect(agentTaskApi.get).toHaveBeenCalled());expect(screen.getByTestId('inspected-route').textContent).toBe(inspect)
 fireEvent.click(screen.getByRole('button',{name:'Refresh saved evidence'}));await waitFor(()=>expect(agentTaskApi.get).toHaveBeenCalledTimes(2));expect(screen.getByTestId('inspected-route').textContent).toBe(inspect)
 expect(agentTaskApi.advance).not.toHaveBeenCalled();expect(agentTaskApi.save).not.toHaveBeenCalled()
})

it('keeps an explicitly bookmarked GC analysis on its own route while another action is current',async()=>{
 const bookmark='/runs/RUN-test/analysis?agentConversation=CNV-test&agentTask=TASK-test&agentAction=earlier'
 vi.mocked(agentTaskApi.get).mockResolvedValue(view)
 const wrapper=({children}:{children:React.ReactNode})=><MemoryRouter initialEntries={[bookmark]}><AgentTaskProvider>{children}</AgentTaskProvider></MemoryRouter>
 const hook=renderHook(()=>({controller:useAgentTask(),location:useLocation()}),{wrapper})
 await waitFor(()=>expect(hook.result.current.controller?.view?.state.revision).toBe(2))
 await act(async()=>{await hook.result.current.controller?.refresh()})
 expect(hook.result.current.location.pathname+hook.result.current.location.search).toBe(bookmark)
 expect(agentTaskApi.advance).not.toHaveBeenCalled()
})

it('coalesces overlapping task refreshes and starts a fresh read after completion',async()=>{
 vi.mocked(agentTaskApi.get).mockResolvedValueOnce(view)
 const hook=renderHook(()=>useAgentTask(),{wrapper:({children})=><MemoryRouter initialEntries={[view.projection.route]}><AgentTaskProvider>{children}</AgentTaskProvider></MemoryRouter>})
 await waitFor(()=>expect(hook.result.current?.view?.state.revision).toBe(2))
 let finish!:(value:typeof view)=>void
 vi.mocked(agentTaskApi.get).mockReturnValueOnce(new Promise(resolve=>{finish=resolve}))
 const before=vi.mocked(agentTaskApi.get).mock.calls.length
 let first!:ReturnType<NonNullable<typeof hook.result.current>['refresh']>,second!:typeof first
 act(()=>{first=hook.result.current!.refresh();second=hook.result.current!.refresh()})
 expect(agentTaskApi.get).toHaveBeenCalledTimes(before+1)
 const updated={...view,state:{...view.state,revision:3}}
 await act(async()=>{finish(updated);const replies=await Promise.all([first,second]);expect(replies.map(v=>v?.state.revision)).toEqual([3,3])})
 vi.mocked(agentTaskApi.get).mockResolvedValueOnce(updated)
 await act(async()=>{await hook.result.current!.refresh()})
 expect(agentTaskApi.get).toHaveBeenCalledTimes(before+2)
})

it('flushes component working edits before preparing an AI turn and refuses a failed flush',async()=>{
 vi.mocked(agentTaskApi.get).mockResolvedValue(view as any);const next={...view,state:{...view.state,revision:3}};vi.mocked(agentTaskApi.update).mockResolvedValue(next as any);
 const hook=renderHook(()=>useAgentTask(),{wrapper:({children})=><MemoryRouter initialEntries={[view.projection.route]}><AgentTaskProvider>{children}</AgentTaskProvider></MemoryRouter>});await waitFor(()=>expect(hook.result.current?.interaction).toBeTruthy());
 let dispose!:()=>void;act(()=>{dispose=hook.result.current!.registerWorkingFlush(async()=>{await hook.result.current!.update({query:'Unflushed component edit'})})});
 await act(async()=>{expect((await hook.result.current!.prepareTurn(view.state.binding))?.expectedRevision).toBe(3)});expect(agentTaskApi.update).toHaveBeenCalledWith('CNV-test',expect.objectContaining({workingValues:expect.objectContaining({query:'Unflushed component edit'})}));
 dispose();const fail=hook.result.current!.registerWorkingFlush(async()=>{throw new Error('Working source conflict')});await expect(hook.result.current!.prepareTurn(view.state.binding)).rejects.toThrow(/Working source conflict/);fail();
});

it('returns the newer adopted native revision when an earlier polling read finishes during compilation',async()=>{
 vi.mocked(agentTaskApi.get).mockResolvedValueOnce(view)
 const hook=renderHook(()=>useAgentTask(),{wrapper:({children})=><MemoryRouter initialEntries={[view.projection.route]}><AgentTaskProvider>{children}</AgentTaskProvider></MemoryRouter>})
 await waitFor(()=>expect(hook.result.current?.view?.state.revision).toBe(2))
 let finish!:(value:typeof view)=>void;vi.mocked(agentTaskApi.get).mockReturnValueOnce(new Promise(resolve=>{finish=resolve}))
 let polling!:ReturnType<NonNullable<typeof hook.result.current>['refresh']>;act(()=>{polling=hook.result.current!.refresh()})
 act(()=>hook.result.current!.observe({...view,state:{...view.state,revision:4}}))
 await act(async()=>{finish(view);expect((await polling)?.state.revision).toBe(4)})
 expect(hook.result.current!.view!.state.revision).toBe(4)
})

it('keeps saved input inspection open when chat hydration observes the same active owner',async()=>{
 vi.mocked(agentTaskApi.get).mockResolvedValue(view)
 const url='/agent/inspect/CNV-test/TASK-test/producer?agentConversation=CNV-test&agentTask=TASK-test&agentInspect=producer'
 function Probe(){const task=useAgentTask(),location=useLocation();return <><output data-testid="inspect-hydration-route">{location.pathname}{location.search}</output><button onClick={()=>task?.observe({...view,state:{...view.state,revision:3}})}>Hydrate chat</button></>}
 render(<MemoryRouter initialEntries={[url]}><AgentTaskProvider><Probe/></AgentTaskProvider></MemoryRouter>)
 await waitFor(()=>expect(agentTaskApi.get).toHaveBeenCalled());fireEvent.click(screen.getByRole('button',{name:'Hydrate chat'}));expect(screen.getByTestId('inspect-hydration-route').textContent).toBe(url)
 expect(agentTaskApi.save).not.toHaveBeenCalled()
})

it('returns the receipt from the actual native save response even when a newer observed frame prevents adoption',async()=>{
 vi.mocked(agentTaskApi.get).mockResolvedValue(view)
 const hook=renderHook(()=>useAgentTask(),{wrapper:({children})=><MemoryRouter initialEntries={[view.projection.route]}><AgentTaskProvider>{children}</AgentTaskProvider></MemoryRouter>})
 await waitFor(()=>expect(hook.result.current?.interaction).toBeTruthy());let finish!:(v:any)=>void;vi.mocked(agentTaskApi.save).mockReturnValue(new Promise(resolve=>{finish=resolve}));
 const review={draftId:'DRAFT-real',revision:1,reviewHash:'native'},saved=structuredClone(view) as any;saved.state.revision=3;saved.state.tasks[0].actions[0].workingValues.lastAccepted={review,result:{analysisRunId:'ANR-explicitly-reviewed'}};
 let pending!:Promise<any>;act(()=>{pending=hook.result.current!.draftTransport.accept(review)});await waitFor(()=>expect(agentTaskApi.save).toHaveBeenCalledOnce());
 act(()=>hook.result.current!.observe({...view,state:{...view.state,revision:4}}));
 await act(async()=>{finish(saved);expect(await pending).toMatchObject({analysisRunId:'ANR-explicitly-reviewed'})});expect(hook.result.current!.view!.state.revision).toBe(4)
})

it('preserves an explicit historical inspection when initial chat hydration arrives before the owner read',async()=>{
 let resolve!:(value:any)=>void;vi.mocked(agentTaskApi.get).mockReturnValue(new Promise(r=>{resolve=r}));const url='/runs/RUN/gc-analysis?agentConversation=CNV-test&agentTask=TASK-test&agentInspect=completed-consumer';
 function Probe(){const task=useAgentTask(),location=useLocation();return <><output data-testid="initial-history-route">{location.pathname}{location.search}</output><button onClick={()=>task?.observe(view)}>Hydrate owner</button></>}
 render(<MemoryRouter initialEntries={[url]}><AgentTaskProvider><Probe/></AgentTaskProvider></MemoryRouter>);fireEvent.click(screen.getByRole('button',{name:'Hydrate owner'}));expect(screen.getByTestId('initial-history-route').textContent).toBe(url);await act(async()=>resolve(view));expect(screen.getByTestId('initial-history-route').textContent).toBe(url);expect(agentTaskApi.save).not.toHaveBeenCalled();
})

it.each([false,true])('recovers a server-side component transition by polling a bookmark without an action ID (inspection=%s)',async(inspecting)=>{
 const initial=structuredClone(view) as any;initial.state.tasks[0].turns=[{phase:'compiling',messageId:'pending'}]
 vi.mocked(agentTaskApi.get).mockResolvedValue(initial)
 const url=inspecting?view.projection.route+'&agentInspect=action-test':view.projection.route
 function Probe(){const task=useAgentTask(),location=useLocation();return <><output data-testid="poll-route">{location.pathname}{location.search}</output><output data-testid="chat-pending">{String(task?.chatPending)}</output><button onClick={()=>void task?.refresh()}>Poll task</button></>}
 render(<MemoryRouter initialEntries={[url]}><AgentTaskProvider><Probe/></AgentTaskProvider></MemoryRouter>)
 await waitFor(()=>expect(screen.getByTestId('chat-pending').textContent).toBe('true'))
 const next=structuredClone(initial);next.state.revision++;next.state.tasks[0].turns[0].phase='responded';next.state.tasks[0].currentActionId='consumer';next.state.tasks[0].actions.push({...next.state.tasks[0].actions[0],actionId:'consumer'});next.projection.route='/receiving-component?agentConversation=CNV-test&agentTask=TASK-test&agentAction=consumer'
 vi.mocked(agentTaskApi.get).mockResolvedValue(next)
 fireEvent.click(screen.getByRole('button',{name:'Poll task'}))
 await waitFor(()=>expect(screen.getByTestId('chat-pending').textContent).toBe('false'))
 expect(screen.getByTestId('poll-route').textContent).toBe(inspecting?url:next.projection.route)
 expect(agentTaskApi.save).not.toHaveBeenCalled();expect(agentTaskApi.update).not.toHaveBeenCalled()
})

it('applies a workspace projection once without replacing an existing tab or its local state',async()=>{
 const wrapper=({children}:{children:React.ReactNode})=><MemoryRouter initialEntries={['/runs/RUN-test']}><OpenTabsProvider userId="phase-two-tabs"><AgentTaskProvider>{children}</AgentTaskProvider></OpenTabsProvider></MemoryRouter>;
 const hook=renderHook(()=>({task:useAgentTask(),tabs:useOpenTabs()}),{wrapper});
 const original={id:'run:RUN-test',kind:'run',runId:'RUN-test',title:'My local title',protocolLibrary:{query:'Retain this local query'}} as any;
 act(()=>{hook.result.current.tabs.openTab(original);hook.result.current.tabs.setRightPaneMode(original.id,'ai')});
 const before=hook.result.current.tabs.state.tabs.find(t=>t.tab.id===original.id)!;
 const projected={...view,projection:{...view.projection,workspaceProjection:{key:'projection-key',sessionDocument:{version:1 as const,activeTabId:'gc-analysis:RUN-test',tabs:[{kind:'run',runId:'RUN-test',title:'Projection title'},{kind:'gc-analysis',runId:'RUN-test',title:'Inspect samples'}]}}}};
 vi.mocked(agentTaskApi.get).mockResolvedValue(projected)
 act(()=>hook.result.current.task!.observe(projected));
 await waitFor(()=>expect(hook.result.current.tabs.state.activeTabId).toBe('gc-analysis:RUN-test'));
 expect(hook.result.current.tabs.state.tabs.find(t=>t.tab.id===original.id)).toEqual(before);expect(hook.result.current.tabs.state.tabs.find(t=>t.tab.id==='gc-analysis:RUN-test')?.conversation?.threadId).toBe('original-thread');
 act(()=>hook.result.current.tabs.activateTab(original.id));
 act(()=>hook.result.current.task!.observe({...projected,state:{...projected.state,revision:3}}));
 expect(hook.result.current.tabs.state.activeTabId).toBe(original.id);expect(agentTaskApi.save).not.toHaveBeenCalled();
});

it('flushes edits before a direct working operation and retains the caller request identity for retry',async()=>{
 vi.mocked(agentTaskApi.get).mockResolvedValue(view);vi.mocked(agentTaskApi.update).mockResolvedValue({...view,state:{...view.state,revision:3}});
 const working={id:'WKA-test',version:1,checkpoint:2,state:'unreleased',configuration:{},sources:[],jobs:{},selectedResults:{}} as any;
 vi.mocked(agentTaskApi.performOperation).mockResolvedValue({view:{...view,state:{...view.state,revision:4}},working});
 const hook=renderHook(()=>useAgentTask(),{wrapper:({children})=><MemoryRouter initialEntries={[view.projection.route]}><AgentTaskProvider>{children}</AgentTaskProvider></MemoryRouter>});
 await waitFor(()=>expect(hook.result.current?.interaction).toBeTruthy());
 let flushed=false;hook.result.current!.registerWorkingFlush(async()=>{if(!flushed){flushed=true;await hook.result.current!.update({note:'Retained edit'})}});
 const intent={operation:'analyze-working-samples',expectedVersion:0};
 await act(async()=>{expect(await hook.result.current!.performOperation(intent,'stable-request')).toEqual(working)});
 expect(agentTaskApi.performOperation).toHaveBeenCalledWith('CNV-test',{taskId:'TASK-test',actionId:'action-test',expectedRevision:3,requestId:'stable-request',intent});
 await act(async()=>{await hook.result.current!.performOperation(intent,'stable-request')});
 expect(vi.mocked(agentTaskApi.performOperation).mock.calls[1]![1].requestId).toBe('stable-request');expect(agentTaskApi.save).not.toHaveBeenCalled();
});

it('attaches and polls the selected chat while a GC analysis keeps its own bookmark', async () => {
 const bookmark='/runs/RUN-test/analysis?agentConversation=CNV-gc&agentTask=TASK-gc&agentAction=working'
 const binding={...view.state.binding,threadId:'new-thread'}
 const reply={...view,state:{...view.state,conversationId:'CNV-chat',binding,
   tasks:[{...view.state.tasks[0],currentActionId:undefined,actions:[]}]},projection:{...view.projection,binding}}
 vi.mocked(agentTaskApi.attach).mockResolvedValue({view:reply} as any)
 vi.mocked(agentTaskApi.get).mockResolvedValue(reply as any)
 const wrapper=({children}:{children:React.ReactNode})=><MemoryRouter initialEntries={[bookmark]}>
   <AgentTaskProvider chatBinding={binding}>{children}<Probe/></AgentTaskProvider>
 </MemoryRouter>
 const {result}=renderHook(()=>useAgentTask(),{wrapper})
 expect(agentTaskApi.get).not.toHaveBeenCalled()
 await act(async()=>{await result.current!.connect(binding)})
 expect(result.current?.view?.state.conversationId).toBe('CNV-chat')
 await act(async()=>{await result.current!.refresh()})
 expect(agentTaskApi.get).toHaveBeenCalledWith('CNV-chat')
 act(()=>result.current!.observe({...reply,state:{...reply.state,revision:3}} as any))
 expect(await result.current!.prepareTurn(view.state.binding)).toBeUndefined()
 expect((await result.current!.prepareTurn(binding))?.conversationId).toBe('CNV-chat')
 expect(screen.getByTestId('route').textContent).toBe(bookmark)
})

it('restores an active project task for answers without navigating off settings',async()=>{
 const binding={endpoint:'browser' as const,threadId:'retained',scope:'STU-test'}
 const reply={...view,state:{...view.state,binding,tasks:[{...view.state.tasks[0],currentActionId:undefined,actions:[]}]},
   projection:{...view.projection,binding,originRoute:'/project/STU-test',route:'/project/STU-test?agentConversation=CNV-test',turnPurpose:'revise'}}
 vi.mocked(agentTaskApi.attach).mockResolvedValue({view:reply} as any)
 const wrapper=({children}:{children:React.ReactNode})=><MemoryRouter initialEntries={['/settings']}>
   <AgentTaskProvider>{children}<Probe/></AgentTaskProvider>
 </MemoryRouter>
 const {result}=renderHook(()=>useAgentTask(),{wrapper})
 await act(async()=>{await result.current!.connect(binding,true)})
 expect(screen.getByTestId('route').textContent).toBe('/settings')
 expect(await result.current!.prepareTurn(binding)).toMatchObject({taskId:'TASK-test',purpose:'revise'})
 act(()=>result.current!.observe(reply as any))
 expect(screen.getByTestId('route').textContent).toBe('/settings')
})

it.each([true,false])('follows a saved return only from a bookmarked detour (detour=%s)',async detour=>{
 const route=detour?view.projection.route+'&agentAction=action-test':'/settings?agentConversation=CNV-test&agentTask=TASK-test'
 const returned={...view,state:{...view.state,activeTaskId:null,tasks:[{...view.state.tasks[0]!,status:'completed',currentActionId:undefined}]},
   projection:{...view.projection,route:'/runs/RUN-test?agentConversation=CNV-test&agentTask=TASK-test'}}
 vi.mocked(agentTaskApi.get).mockResolvedValue(returned)
 render(<MemoryRouter initialEntries={[route]}><AgentTaskProvider><Probe/></AgentTaskProvider></MemoryRouter>)
 expect(await screen.findByText('original-thread')).toBeTruthy()
 expect(screen.getByTestId('route').textContent).toBe(detour?returned.projection.route:route)
})

it('ignores both late and newly requested restores from the previous workspace tab', async () => {
  const wrapper = ({children}: {children: React.ReactNode}) => (
    <MemoryRouter initialEntries={['/splash']}>
      <OpenTabsProvider userId="new-tab-restore"><AgentTaskProvider>{children}</AgentTaskProvider></OpenTabsProvider>
    </MemoryRouter>
  )
  const {result} = renderHook(() => ({task: useAgentTask()!, tabs: useOpenTabs()}), {wrapper})
  act(() => {
    result.current.tabs.openTab({id:'original', kind:'run', runId:'RUN-test', title:'Original'})
    result.current.tabs.setConversation('original', view.state.binding)
  })
  let finish!: () => void
  vi.mocked(agentTaskApi.attach).mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({view} as Awaited<ReturnType<typeof agentTaskApi.attach>>)
  }))
  const pending = result.current.task.connect(view.state.binding, true)
  expect(agentTaskApi.attach).toHaveBeenCalledTimes(1)
  act(() => result.current.tabs.openTab({id:'blank',kind:'splash',title:'New Tab'}, true, undefined, 'fresh'))
  await act(async () => { finish(); await pending })
  expect(result.current.task.view).toBeNull()
  await act(async () => { await result.current.task.connect(view.state.binding, true) })
  expect(agentTaskApi.attach).toHaveBeenCalledTimes(1)
  expect(result.current.tabs.state.activeTabId).toBe('blank')
  act(() => result.current.tabs.activateTab('original'))
  vi.mocked(agentTaskApi.attach).mockResolvedValueOnce({view} as Awaited<ReturnType<typeof agentTaskApi.attach>>)
  await act(async () => { await result.current.task.connect(view.state.binding, true) })
  expect(result.current.task.view?.state.binding).toEqual(view.state.binding)
})
