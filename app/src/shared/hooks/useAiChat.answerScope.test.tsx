import {beforeEach, expect, it, vi} from 'vitest'
import {act, renderHook, waitFor} from '@testing-library/react'
import {useAiChat} from './useAiChat'
import {streamAssist} from '../api/aiClient'
import type {AiClarificationAnswer} from '../../types/ai'

vi.mock('../api/aiClient', () => ({streamAssist: vi.fn(), getAiHealth: vi.fn().mockResolvedValue({available: true})}))
vi.mock('../api/aiThreadClient', () => ({getThread: vi.fn().mockRejectedValue(new Error('No saved test thread')), appendThreadMessage: vi.fn().mockResolvedValue(undefined)}))
vi.mock('../api/client', () => ({apiClient: {getRecord: vi.fn(), getPromptTemplate: vi.fn().mockResolvedValue({error: 'not found'})}}))

beforeEach(() => {
  vi.mocked(streamAssist).mockClear()
  vi.mocked(streamAssist).mockImplementation(async function* () {
    yield {type: 'done', result: {success: false, error: 'Transport fixture; no proposal'}} as never
  })
})
it('retains answers in history while sending only the active instruction answers to the compiler', async () => {
  const {result} = renderHook(() => useAiChat({aiContext: {surface: 'event-editor', summary: 'Contract scope', surfaceContext: {}}, onAcceptEvent: vi.fn()}))
  const old: AiClarificationAnswer = {requestId: 'old-source', label: 'Earlier source'}
  const current: AiClarificationAnswer = {requestId: 'wash-source', label: 'Selected buffer'}
  const wells: AiClarificationAnswer = {requestId: 'wash-wells', label: 'A2:H5'}
  async function send(prompt: string, answers?: AiClarificationAnswer[]) {
    const before = vi.mocked(streamAssist).mock.calls.length
    await act(async () => {await result.current.sendPrompt(prompt, undefined, answers ? {clarificationAnswers: answers} : {})})
    await waitFor(() => {expect(streamAssist).toHaveBeenCalledTimes(before + 1); expect(result.current.isStreaming).toBe(false)})
  }
  await send('Use the old source.', [old])
  await send('Aspirate and wash twice.')
  expect(vi.mocked(streamAssist).mock.calls.at(-1)![7]).toEqual([])
  await send('Use the selected buffer.', [current])
  expect(vi.mocked(streamAssist).mock.calls.at(-1)![7]).toEqual([current])
  await send('Use these wells.', [wells])
  expect(vi.mocked(streamAssist).mock.calls.at(-1)![7]).toEqual([current, wells])
  expect(result.current.messages.some(message => message.clarificationAnswers?.some(answer => answer.requestId === old.requestId))).toBe(true)
})

it('shows the accepted ontology identity in the transcript while sending the verbatim original instruction and typed return', async () => {
  const {result} = renderHook(() => useAiChat({aiContext: {surface: 'event-editor', summary: 'Material return', surfaceContext: {}}, onAcceptEvent: vi.fn()}))
  const checkpoint = {checkpointId:'cp:material', endpoint:'event-editor', threadId:'thread1'}
  const binding = {checkpoint, materialId:'MAT-dmem', materialRevision:'r1'}
  const answer: AiClarificationAnswer = {requestId:'material-fact', label:"Dulbecco's Modified Eagle Medium (NCIT:C185409)", ref:{kind:'record',type:'material',id:'MAT-dmem'}}
  await act(async () => {await result.current.sendPrompt('add 100ul of DMEM',undefined,{clarificationAnswers:[answer],materialReturn:binding})})
  await waitFor(() => expect(result.current.isStreaming).toBe(false))
  expect(vi.mocked(streamAssist).mock.calls[0][0]).toBe('add 100ul of DMEM')
  expect(vi.mocked(streamAssist).mock.calls[0][7]).toEqual([answer])
  expect(result.current.messages.some(message=>message.role==='user'&&message.materialSelectionLabel?.includes('NCIT:C185409'))).toBe(true)
  expect(result.current.messages.find(message=>message.role==='user')?.content).toBe('add 100ul of DMEM')
})
