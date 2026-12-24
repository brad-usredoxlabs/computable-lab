import {act,cleanup,fireEvent,render,screen} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {MemoryRouter} from 'react-router-dom'
import {OpenTabsProvider,useOpenTabs,type OpenTabsContextValue} from '../shared/shell/OpenTabsContext'
import {WorkspaceTabStrip} from '../shared/shell/WorkspaceTabStrip'
import {SessionConversationSync} from './SessionConversationSync'
import type {UseAiChatReturn} from '../shared/hooks/useAiChat'

afterEach(()=>{cleanup();window.localStorage.clear();window.sessionStorage.clear()})
const options={endpoint:'event-editor' as const,scope:'EVG-1',aiContext:{surface:'event-editor' as const,summary:'Run',surfaceContext:{}}}
let tabs:OpenTabsContextValue
function Probe({chat,retained=false}:{chat:UseAiChatReturn;retained?:boolean}){tabs=useOpenTabs();return <SessionConversationSync chat={chat} options={options} enabled={!retained} retained={retained}/>}
function mount(chat:UseAiChatReturn,retained=false){return render(<OpenTabsProvider><MemoryRouter initialEntries={[retained?'/settings':'/runs/RUN-1']}><Probe chat={chat} retained={retained}/></MemoryRouter></OpenTabsProvider>)}
const conversation={endpoint:'event-editor',scope:'EVG-1',threadId:'remote-thread'}
function seed(){window.localStorage.setItem('cl-open-tabs',JSON.stringify({tabs:[{tab:{id:'run:RUN-1',kind:'run',runId:'RUN-1',title:'Run'},activeRightPaneMode:'ai',conversation}],activeTabId:'run:RUN-1'}))}

it('restores a remotely selected thread through the existing chat switch and tab map',()=>{
 seed();const switchThread=vi.fn();mount({threadId:'local-thread',switchThread,isStreaming:false} as unknown as UseAiChatReturn)
 expect(switchThread).toHaveBeenCalledWith('remote-thread', 'workspace')
 expect(window.sessionStorage.getItem('cl.ai-thread-tab-ids')).toContain('remote-thread')
 expect(tabs.state.tabs[0]!.conversation?.threadId).toBe('remote-thread')
})

it('persists a deliberate local thread change after the remote binding has settled',()=>{
 seed();let chat={threadId:'remote-thread',switchThread:vi.fn(),isStreaming:false} as unknown as UseAiChatReturn
 const view=mount(chat)
 chat={...chat,threadId:'new-thread'}
 act(()=>view.rerender(<OpenTabsProvider><MemoryRouter initialEntries={['/runs/RUN-1']}><Probe chat={chat}/></MemoryRouter></OpenTabsProvider>))
 expect(tabs.state.tabs[0]!.conversation?.threadId).toBe('new-thread')
 expect(chat.switchThread).not.toHaveBeenCalled()
})
it('restores the retained conversation on a page without the original editor',()=>{
 seed();const switchThread=vi.fn();mount({threadId:'local-thread',switchThread,isStreaming:false} as unknown as UseAiChatReturn,true)
 expect(switchThread).toHaveBeenCalledWith('remote-thread', 'workspace')
})
it('publishes a newly selected local thread while its response is still streaming',()=>{
 seed();const chat={threadId:'remote-thread',switchThread:vi.fn(),isStreaming:false} as unknown as UseAiChatReturn
 const view=mount(chat)
 act(()=>view.rerender(<OpenTabsProvider><MemoryRouter initialEntries={['/runs/RUN-1']}><Probe chat={{...chat,threadId:'streaming-thread',isStreaming:true}}/></MemoryRouter></OpenTabsProvider>))
 expect(tabs.state.tabs[0]!.conversation?.threadId).toBe('streaming-thread')
})

it('reserves a distinct blank thread for each explicit tab and keeps it on re-registration', () => {
  seed()
  const chat = {threadId:'remote-thread', switchThread:vi.fn(), isStreaming:false} as unknown as UseAiChatReturn
  render(<OpenTabsProvider><MemoryRouter initialEntries={['/runs/RUN-1']}>
    <WorkspaceTabStrip /><Probe chat={chat} />
  </MemoryRouter></OpenTabsProvider>)
  fireEvent.click(screen.getByTestId('workspace-tab-add'))
  const launcher = tabs.state.tabs[1]!.tab
  const first = tabs.state.tabs[1]!.conversation!
  expect(first.endpoint).toBe('browser')
  expect(first.threadId).toBeTruthy()
  expect(first.threadId).not.toBe(conversation.threadId)
  act(() => tabs.openTab({...launcher,id:'new-b'}, true, undefined, 'fresh'))
  expect(tabs.state.tabs[2]!.conversation?.threadId).not.toBe(first.threadId)
  act(() => tabs.openTab(launcher))
  expect(tabs.state.tabs[1]!.conversation).toEqual(first)
  expect(tabs.state.tabs[0]!.conversation).toEqual(conversation)
})
