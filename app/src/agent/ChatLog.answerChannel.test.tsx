/**
 * ANSWER-CHANNEL — the clarification answer must reach the server as DATA, not
 * only as prose.
 *
 * The regression (measured live on :3093, 6 consecutive answer turns): the
 * universal pane handed the pure-sentence callback (`clarificationAnswerPrompt`)
 * to the next turn and DROPPED the structured `{requestId, label, mentionToken,
 * ref}`. The server therefore never saw an answer, re-drafted the ambiguous noun
 * from the sentence, re-derived the same ambiguity and re-asked forever (the
 * "add 100ul of DMEM" loop — "DMEM", then "Thermo DMEM", never binding
 * MAT-thermo-dmem-1vq1).
 *
 * This pins the client half: the sentence STAYS the first argument (it is the
 * visible transcript turn), and the structured answer + its request ride the
 * same callback so the host can put them on the wire.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AiClarificationRequest, ChatMessage } from '../types/ai'
import { ChatLog } from './ChatLog'

// ChatLog's import graph reaches pdfjs-dist; mock it so jsdom does not crash on
// DOMMatrix (the ChatLog.test.tsx precedent).
vi.mock('pdfjs-dist', () => ({
  getDocument: vi.fn(() => ({ promise: Promise.resolve({ numPages: 0, fingerprints: [''], getPage: () => Promise.resolve(null), destroy: () => undefined }), destroy: () => undefined })),
  GlobalWorkerOptions: { workerSrc: '' },
  TextLayer: class { render() { return Promise.resolve() } },
}))

afterEach(cleanup)

const props = { isStreaming: false, prompt: '', onPromptChange: vi.fn(), onSend: vi.fn(), onCancel: vi.fn() }

const REQUEST: AiClarificationRequest = {
  id: 'unresolved-c-77b31b815b',
  kind: 'material',
  prompt: 'The draft names "DMEM" and the lab spine could not bind it (ambiguous-noun). Choose what it is, or create a local term.',
  entityType: 'material',
  menuProvider: '/m',
  options: [
    {
      id: 'opt-thermo-dmem',
      label: 'Thermo DMEM',
      ref: { kind: 'record', id: 'MAT-thermo-dmem-1vq1', type: 'material', label: 'Thermo DMEM' },
    },
  ],
}

function cardMessage(): ChatMessage {
  return {
    id: 'msg-card-1',
    role: 'assistant',
    content: REQUEST.prompt,
    timestamp: 0,
    clarificationRequests: [REQUEST],
  }
}

describe('ANSWER-CHANNEL: the structured clarification answer rides the turn', () => {
  it('option pick carries (sentence, structured answer, request) — the ref is not flattened away', () => {
    const onClarificationPick = vi.fn()
    render(<ChatLog {...props} messages={[cardMessage()]} onClarificationPick={onClarificationPick} />)

    fireEvent.click(screen.getByRole('button', { name: /Thermo DMEM/ }))

    expect(onClarificationPick).toHaveBeenCalledTimes(1)
    const [sentence, answer, request] = onClarificationPick.mock.calls[0]!
    // 1. the human sentence names the chosen RECORD (u2refcarry): the ref's
    //    identity rides the visible transcript turn, so the server never
    //    re-resolves the ambiguous label and re-asks.
    expect(sentence).toBe('Use Thermo DMEM (MAT-thermo-dmem-1vq1) for material.')
    // 2. the structured answer survives — this is what the server folds, and
    //    its `ref` is what narrows the ambiguous noun to the chosen record.
    expect(answer).toMatchObject({ requestId: REQUEST.id, label: 'Thermo DMEM' })
    expect(answer.ref).toEqual({ kind: 'record', id: 'MAT-thermo-dmem-1vq1', type: 'material', label: 'Thermo DMEM' })
    // 3. the request rides along so the host can log/attribute the answer
    expect(request).toBe(REQUEST)
  })

  it('a card without an answer callback offers no pick (no silent dead control)', () => {
    render(<ChatLog {...props} messages={[cardMessage()]} />)
    expect(screen.queryByRole('button', { name: /Thermo DMEM/ })).toBeNull()
  })
})

it('renders a restored CLL draft and retains the compiler report without offering Apply', () => {
  const message: ChatMessage = {
    id:'draft', role:'assistant', timestamp:1, restored:true, content:'Compiler details',
    cllDesign:{version:1, applied:false, source:'DESIGN draft USING read;', sourceDigest:'fixture',
      statement:{kind:'design', name:'draft', operation:{name:'read'}},
      bindings:[{slot:'mode'}],
      decisions:[{objective:'draft', field:'target', reason:'Explicit unknown.'}], diagnostics:[]},
  }
  render(<ChatLog {...props} messages={[message]} />)
  expect(screen.getByLabelText('CLL design draft').textContent).toContain('Open decisions · target')
  expect(screen.getByLabelText('CLL design draft').textContent).toContain('1 answer bound · 1 decision open')
  expect(screen.getByText('Compiler details').closest('details')).toBeTruthy()
  expect(screen.queryByRole('button',{name:'Apply'})).toBeNull()
})

it('allows partial CLL answers and shows one remaining decision after reload', () => {
  const submit = vi.fn()
  const questions: AiClarificationRequest[] = ['plate','mode'].map(field=>({
    id:'cll-revision-'+field, kind:'parameter', menuProvider:'choice', options:[],
    cllDecision:{revision:'revision',field}, entityType:field, prompt:'Choose '+field,
  }))
  const message: ChatMessage = {id:'draft',role:'assistant',timestamp:1,content:'Report',clarificationRequests:questions}
  const log=(messages:ChatMessage[]) => <ChatLog {...props} messages={messages} onClarificationSubmit={submit} />
  const {rerender}=render(log([message]))
  const button=screen.getByTestId('chat-clarification-submit') as HTMLButtonElement
  expect(button.disabled).toBe(true)
  fireEvent.change(screen.getByLabelText('Choose mode'),{target:{value:'alpha'}})
  fireEvent.click(button)
  expect(submit).toHaveBeenCalledWith('Use alpha for mode.',[{requestId:'cll-revision-mode',value:'alpha',label:'alpha'}],questions)
  rerender(log([message,{id:'reply',role:'user',timestamp:2,content:'Use alpha for mode.'},
    {...message,id:'remaining',restored:true,timestamp:3,content:'Choose plate',clarificationRequests:questions.slice(0,1)}]))
  expect(screen.getAllByRole('textbox').filter(el=>el.hasAttribute('aria-label') && el.getAttribute('aria-label')?.startsWith('Choose'))).toHaveLength(1)
  fireEvent.change(screen.getByLabelText('Choose plate'),{target:{value:'assay'}})
  fireEvent.click(screen.getByRole('button',{name:'Submit answers'}))
  expect(submit.mock.calls[1]?.[1]).toEqual([{requestId:'cll-revision-plate',value:'assay',label:'assay'}])
})

it('offers deck names, definition search and editable stages without auto-answering or binding records', async () => {
  const { apiClient } = await import('../shared/api/client')
  const search = vi.spyOn(apiClient, 'searchLabwareDefinitions').mockResolvedValue({
    hits: [{ recordId: 'definition-id', label: 'Study format', kind: 'labware-definition' }], total: 1,
  })
  const submit = vi.fn()
  const questions: AiClarificationRequest[] = [
    { id:'destination', kind:'parameter', menuProvider:'choice', options:[], prompt:'Which plate?', cllDecision:{
      revision:'revision', field:'destination', expected:'labware', suggestions:['Deck plate'],
    }},
    { id:'when', kind:'parameter', menuProvider:'choice', options:[], prompt:'When?', cllDecision:{
      revision:'revision', field:'when', expected:'milestone', suggestions:['At review'],
    }},
  ]
  try {
    render(<ChatLog {...props} messages={[{id:'choices',role:'assistant',content:'Design',timestamp:1,
      clarificationRequests:questions}]} onClarificationSubmit={submit} />)
    const button = screen.getByTestId('chat-clarification-submit') as HTMLButtonElement
    expect(button.disabled).toBe(true)
    fireEvent.click(screen.getByText('Deck plate'))
    const plate = screen.getByLabelText('Which plate?') as HTMLInputElement
    expect(plate.value).toBe('Deck plate')
    fireEvent.change(plate, {target:{value:'Study'}})
    fireEvent.click(await screen.findByText('Study format'))
    fireEvent.click(screen.getByText('At review'))
    fireEvent.change(screen.getByLabelText('When?'),{target:{value:'At another stage'}})
    expect(submit).not.toHaveBeenCalled()
    fireEvent.click(button)
    expect(submit.mock.calls[0]?.[1]).toEqual([
      {requestId:'destination',value:'Study format',label:'Study format'},
      {requestId:'when',value:'At another stage',label:'At another stage'},
    ])
  } finally { search.mockRestore() }
})

it('groups CLL decisions with one summary, searchable text labels and revision-scoped errors',async()=>{
 const {apiClient}=await import('../shared/api/client')
 const search=vi.spyOn(apiClient,'searchLabwareDefinitions').mockResolvedValue({hits:[{recordId:'def',kind:'labware-definition',label:'Study plate'}],total:1})
 const submit=vi.fn()
 const requests:AiClarificationRequest[]=[
   {id:'when',kind:'parameter',menuProvider:'choice',options:[],prompt:'When should each well contain 30,000 HepG2 cells?',cllDecision:{revision:'r',field:'when',group:'cells',expected:'milestone',suggestions:['At review']}},
   {id:'target',kind:'parameter',menuProvider:'choice',options:[],prompt:'Long contextual prompt',cllDecision:{revision:'r',field:'plate',expected:'text',labwareLabel:true,label:'Destination plate'}},
   {id:'factor',kind:'parameter',menuProvider:'choice',options:[],prompt:'Long contextual factor',cllDecision:{revision:'r',field:'scale',expected:'factor',label:'Dilution factor',error:'Enter a valid ratio.'}},
 ]
 try {
  render(<ChatLog {...props} onClarificationSubmit={submit} messages={[{id:'draft',role:'assistant',timestamp:1,content:'Report',clarificationRequests:requests,
   cllDesign:{version:1,applied:false,source:'DESIGN demo',sourceDigest:'fixture',statement:{kind:'design',name:'demo',operation:{name:'serial_dilution'}},decisions:[],diagnostics:[],form:{title:'Serial dilution · Collection',details:['manual bench','RPMI']}}}]}/>)
  expect(screen.getByText('Serial dilution · Collection')).toBeTruthy()
  expect(screen.getByText('manual bench · RPMI')).toBeTruthy()
  expect(screen.queryByText('Long contextual prompt')).toBeNull()
  expect(screen.getByRole('group',{name:'Cell requirements'}).textContent).toContain('30,000 HepG2')
  expect(screen.getByRole('alert').textContent).toContain('valid ratio')
  fireEvent.change(screen.getByLabelText('Destination plate'),{target:{value:'Study'}})
  fireEvent.click(await screen.findByText('Study plate'))
  fireEvent.click(screen.getByText('At review'))
  fireEvent.click(screen.getByText('Save answers and continue'))
  expect(submit.mock.calls[0]?.[1]).toEqual([{requestId:'when',value:'At review',label:'At review'},{requestId:'target',value:'Study plate',label:'Study plate'}])
 }finally{search.mockRestore()}
})

it('keeps new plate formats separate from existing plate labels and clears stale choices', async () => {
 const { CllDecisionInput } = await import('./CllDecisionInput')
 const change = vi.fn()
 render(<CllDecisionInput label="Destination plate format" disabled={false} onChange={change}
   decision={{field:'targetFormat',role:'targetFormat',revision:'r',expected:'text',
     suggestions:['96-well','384-well'],existingTarget:{slot:'target',expected:'labware'},deckNames:['Study plate']}} />)
 expect(change).not.toHaveBeenCalled()
 expect(screen.queryByText('Study plate')).toBeNull()
 fireEvent.click(screen.getByText('96-well'))
 expect(change).toHaveBeenLastCalledWith('96-well')
 fireEvent.click(screen.getByText('Use existing plate'))
 expect(change).toHaveBeenLastCalledWith('')
 fireEvent.click(screen.getByText('Study plate'))
 expect(change).toHaveBeenLastCalledWith('Existing plate: Study plate')
 fireEvent.click(screen.getByText('New plate'))
 expect(change).toHaveBeenLastCalledWith('')
 fireEvent.change(screen.getByLabelText('Destination plate format'),{target:{value:'Custom format'}})
 expect(change).toHaveBeenLastCalledWith('Custom format')
})

it('offers a separate optional inventory action only on the current design',()=>{
 const submit=vi.fn()
 const message:ChatMessage={id:'plate',role:'assistant',content:'Draft',timestamp:1,restored:true,
  cllDesign:{version:1,applied:false,source:'DESIGN d',sourceDigest:'fixture',statement:{kind:'design',name:'d',operation:{name:'serial_dilution'}},decisions:[],diagnostics:[],
    review:{resources:[{id:'d.target',field:'target',requirement:'targetFormat',kind:'labware',status:'hypothetical',format:'96-well'}]},
    inventory:{requestId:'inventory-request',resourceId:'d.target',plates:[{recordId:'LWI-1',label:'Plate A'}]}}}
 const view=render(<ChatLog {...props} messages={[message]} onClarificationSubmit={submit}/>)
 expect(screen.getByText(/Hypothetical destination/)).toBeTruthy()
 fireEvent.click(screen.getByText(/Link physical plate/))
 fireEvent.change(screen.getByLabelText('Destination inventory'),{target:{value:'LWI-1'}})
 expect(submit).not.toHaveBeenCalled()
 fireEvent.click(screen.getByText('Link plate'))
 expect(submit).toHaveBeenCalledWith('Link destination plate LWI-1.',[{requestId:'inventory-request',value:'LWI-1',label:'Plate A'}],[])
 view.rerender(<ChatLog {...props} messages={[message,{id:'later',role:'user',content:'Next',timestamp:2}]} onClarificationSubmit={submit}/>)
 expect(screen.queryByLabelText('Destination inventory')).toBeNull()
})

it('keeps the inspection question visible and submits the map selected in the editor', () => {
  const prompt = 'Which map should supply the names?'
  const options = Array.from({length: 22}, (_, i) => ({id: 'map-'+i, label: 'Map '+i}))
  const request: AiClarificationRequest = {
    id: 'inspection-test', kind: 'parameter', inspectionChoice: 'sourceMap',
    menuProvider: 'choice', entityType: 'source map', prompt, options,
  }
  const messages = [{ ...cardMessage(), content: prompt, clarificationRequests: [request] }]
  const pick = vi.fn()
  const plates = options.map(o => ({id: o.id, title: o.label, wells: new Map()}))
  const update = vi.fn()
  const renderChoice = (index: number) => <ChatLog {...props} messages={messages} onClarificationPick={pick}
    sourceMixture={{plates, plate: plates[index], update}} />
  const view = render(renderChoice(-1))
  expect(screen.getAllByText(prompt)).toHaveLength(1)
  fireEvent.click(screen.getByText('Continue'))
  expect(pick).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('Source map'), {target: {value: 'map-21'}})
  expect(update).toHaveBeenCalledWith({plateId:'map-21'})
  view.rerender(renderChoice(21))
  fireEvent.click(screen.getByText('Continue'))
  expect(pick).toHaveBeenCalledWith('Use Map 21 for source map.',
    {requestId: request.id, optionId: 'map-21', label: 'Map 21'}, request)
})
