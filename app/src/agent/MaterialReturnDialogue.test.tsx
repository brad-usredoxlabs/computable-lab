import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { AiPanelProvider } from '../shared/context/AiPanelContext'
import { SurfaceChatSessionProvider } from './SurfaceChatSession'
import { useSurfaceChat } from './useSurfaceChat'
import { HarnessChatPane } from './HarnessChatPane'
import { streamAssist } from '../shared/api/aiClient'
import { appendThreadMessage } from '../shared/api/aiThreadClient'

const state = vi.hoisted(() => ({ saved: [] as any[] }))
const checkpoint = { checkpointId:'cp:phone-material',endpoint:'event-editor',threadId:'thread-phone',scope:'RUN-phone' }
const request = { id:'material-fact',kind:'material',prompt:'Which DMEM?',menuProvider:'/m',options:[],journey:{journeyId:'journey-noun-create',checkpointRef:'cp-journey-noun-create',candidateLabel:'DMEM',createdType:'material',doors:[]},absence:{mention:'DMEM',reason:'DMEM is not a local term'},pendingCheckpoint:checkpoint }
vi.mock('../shared/api/aiClient', () => ({ getAiHealth:vi.fn().mockResolvedValue({available:true}),streamAssist:vi.fn() }))
vi.mock('../shared/ai/useWorkstateProposalFlow', () => ({ useWorkstateProposalFlow:()=>({card:null}) }))
vi.mock('../shared/api/client', () => ({apiClient:{getRecord:vi.fn().mockResolvedValue({recordId:'MAT-dmem',schemaId:'material',payload:{kind:'material',name:"Dulbecco's Modified Eagle Medium",class:[{kind:'ontology',namespace:'NCIT',id:'NCIT:C185409'}]},meta:{contentSha:'mat-r1'}}),getPromptTemplate:vi.fn().mockResolvedValue({error:'not found'})}}))
vi.mock('../shared/api/aiThreadClient', () => ({setThreadTabId:vi.fn(),getThread:vi.fn(async()=>({messages:state.saved})),appendThreadMessage:vi.fn(async(_endpoint:any,message:any)=>{state.saved.push({...message.message,createdAt:new Date().toISOString()})}),listThreads:vi.fn().mockResolvedValue({threads:[]})}))
vi.mock('../shared/surfaces/registry', () => ({loadSurfaceRegistry:async()=>[],useSurfaceRegistry:()=>[]}))
afterEach(()=>{cleanup();sessionStorage.clear();vi.clearAllMocks();history.replaceState(null,'','/')})
function Host(){useSurfaceChat({aiContext:{surface:'run-workspace',summary:'Phone run',surfaceContext:{runId:'RUN-phone'}},endpoint:'event-editor',scope:'RUN-phone',onAcceptEvent:vi.fn()});return <HarnessChatPane/>}
it('returns the accepted ontology answer to the dialogue and preserves its visible receipt after reloading',async()=>{
  sessionStorage.setItem('cl.ai-thread-tab-ids',JSON.stringify({'RUN-phone':'thread-phone'}))
  const binding={checkpoint,materialId:'MAT-dmem',materialRevision:'mat-r1'}
  const query=new URLSearchParams({materialReturn:JSON.stringify(binding),materialReturnRequest:request.id})
  history.replaceState(null,'',`/runs/RUN-phone?${query}`)
  state.saved=[{role:'user',content:'add 100ul of DMEM',createdAt:'2026-11-19T01:00:00Z'},{role:'assistant',content:'Which DMEM?',createdAt:'2026-11-19T01:00:01Z',metadata:{clarificationTurnId:'clarify-phone',clarificationRequests:[request]}}]
  vi.mocked(streamAssist).mockImplementation(async function*(){yield {type:'done',result:{success:false,error:'Which wells?',clarificationRequests:[{id:'wells-fact',kind:'parameter',prompt:'Which wells?',options:[],menuProvider:'choice'}]}} as never})
  const mount=()=>render(<AiPanelProvider><MemoryRouter><SurfaceChatSessionProvider><Host/></SurfaceChatSessionProvider></MemoryRouter></AiPanelProvider>)
  const view=mount()
  await waitFor(()=>expect(streamAssist).toHaveBeenCalledTimes(1))
  const call=vi.mocked(streamAssist).mock.calls[0]
  expect(call[0]).toBe('add 100ul of DMEM')
  expect(call[7]).toEqual([expect.objectContaining({requestId:'material-fact',label:expect.stringContaining('NCIT:C185409'),ref:{kind:'record',type:'material',id:'MAT-dmem'}})])
  await waitFor(()=>expect(appendThreadMessage).toHaveBeenCalledWith('event-editor',expect.objectContaining({message:expect.objectContaining({role:'user',metadata:expect.objectContaining({materialSelectionLabel:expect.stringContaining('NCIT:C185409')})})}),expect.anything()))
  expect(screen.getByTestId('chat-material-selection')).toBeDefined()
  view.unmount()
  mount()
  await screen.findByTestId('chat-material-selection')
  expect(streamAssist).toHaveBeenCalledTimes(1)
})
