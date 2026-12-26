import { expect, it } from 'vitest'
import { offerStepCalculations, groundEquipment, equipmentSteps, proposeEquipment, passageDuration } from './protocolEquipment.js'
import {
  clarificationsFromUnresolvedFacts,
  parseShorthandForChat,
  foldAnswersIntoShorthand,
} from './shorthandChat.js'
import { demoteUnstatedQuantities } from './demoteUnstatedQuantities.js'
import type { AgentResult, EditorContext } from './types.js'

const context = { runId: 'RUN-1', activeDeckScope: { runId: 'RUN-1', allowedSurfaces: ['lawn'] } } as EditorContext
const roleId = 'eq-device'
const protocol = {
  roles: { instrumentRoles: [{ roleId, description: 'bench device' }] },
  steps: [{ stepId: 's1', kind: 'incubate', intent: { materialNeeds: [{ need: roleId }] } }],
}
const sourceText = 'Use bench device at 23C'
const candidate = { steps: [{ id: 's1', sourceText }] }
const verified = {
  protocolId: 'PRT-1',
  revision: 'REV-1',
  steps: equipmentSteps(protocol, candidate, sourceText + '\n2. Set 29C'),
}
const doc = parseShorthandForChat(
  'intentId: test\nactions:\n  - incubate:\n      instrument: eq-device\n      temperatureC: 23',
)
const fact = {
  reason: 'unknown-noun' as const,
  label: 'bench device',
  actionLocation: { action: 'incubate', actionIndex: 0, argument: 'instrument' },
}
it('offers a provisional bench placement and an equipment picker for the unresolved role', () => {
  const g = groundEquipment(context, doc, verified)!
  expect(g.doc.actions[0]).toMatchObject({ instrument: 'bench device' })
  expect(demoteUnstatedQuantities(g.doc, g.role.quote).doc.actions[0]).toMatchObject({ temperatureC: 23 })
  const result: AgentResult = {
    success: true,
    events: [],
    clarificationRequests: clarificationsFromUnresolvedFacts([fact]),
  }
  expect(result.clarificationRequests?.[0]).toMatchObject({
    kind: 'equipment',
    menuProvider: '/e',
    allowCreateLocal: false,
  })
  proposeEquipment({ ...context, runId: 'RUN-2' }, g, result)
  expect(result.recordCreations).toBeUndefined()
  proposeEquipment(context, g, result)
  expect(result.recordCreations).toMatchObject([{ handle: roleId, name: 'bench device', kind: 'equipment' }])
  expect(result.alsoPlace).toEqual({ surface: 'lawn' })
  expect(result.events).toEqual([])
  expect(
    foldAnswersIntoShorthand({ doc: g.doc, clarifications: [fact] } as never, [
      {
        requestId: result.clarificationRequests![0]!.id,
        label: 'Create a local term called Device',
        value: 'Create a local term called Device',
      },
    ]),
  ).toBeNull()
})
it('rejects ambiguous role matches and ignores unverified quantities', () => {
  expect(
    groundEquipment(context, doc, { ...verified, steps: [...verified.steps, ...verified.steps] }),
  ).toBeUndefined()
  const g = groundEquipment(context, doc, {
    ...verified,
    steps: equipmentSteps(protocol, candidate, 'Unrelated passage at 29C'),
  })!
  expect(demoteUnstatedQuantities(g.doc, g.role.quote).doc.actions[0]).not.toHaveProperty('temperatureC')
  expect(groundEquipment({ ...context, ...{ evidence: verified } }, doc)).toBeUndefined()
})

it('distinguishes similar vocabulary concepts from selectable inventory', () => {
  const g = groundEquipment(context, doc, verified)!
  const result: AgentResult = {
    success: true,
    clarificationRequests: clarificationsFromUnresolvedFacts([
      { ...fact, reason: 'ambiguous-noun', candidates: [{ label: 'device', ref: 'EQP-1' }] },
    ]),
  }
  proposeEquipment(context, g, result)
  expect(result.recordCreations).toBeUndefined()
  const candidates = [{ label: 'related concept', referentLevel: 'concept' }]
  result.clarificationRequests = clarificationsFromUnresolvedFacts([
    { ...fact, reason: 'ambiguous-noun', candidates },
  ])
  proposeEquipment(context, g, result)
  expect(result.alsoPlace).toEqual({ surface: 'lawn' })
})

it('looks up roles by declared domain on a pinned procedure even when the step kind differs', async () => {
  const { vi } = await import('vitest')
  const view = await import('../protocol/RunProtocolView.js')
  const { loadProtocolEquipment, describeProtocolRoles } = await import('./protocolEquipment.js')
  const revisionRef = {id:'REV-1'}
  const ctx: EditorContext = {...context, attachedProtocol: { recordId:'PRT-1', revisionRef, steps:[],
    labwareRoles:[{roleId:'lw-vessel',description:'untrusted'}] }}
  const move = parseShorthandForChat(`intentId: move
actions:
  - move_labware: {labware: lw-vessel, instrument: device, from: equipment:device, to: bench}
  - move_labware: {labware: duplicate, instrument: lw-vessel, from: bench, to: equipment}`)
  expect(describeProtocolRoles(ctx,move)).toBe(move)
  const spy = vi.spyOn(view,'readRunProtocolView').mockResolvedValue({
    protocolId:'PRT-1',revisionRef,protocol:{payload:{
      steps:[{kind:'other'}],
      roles:{labwareRoles:[{roleId:'lw-vessel',description:'T25 flask'},
        {roleId:'duplicate',description:'one'},{roleId:'duplicate',description:'two'}],
        instrumentRoles:[{roleId:'device',description:'bench device'}]},
    }},
  } as never)
  try {
    await loadProtocolEquipment({} as never,'actor',ctx)
    expect(describeProtocolRoles(ctx,move).actions).toMatchObject([
      {labware:'T25 flask',instrument:'bench device',from:'equipment',to:'bench'},
      {labware:'duplicate',instrument:'lw-vessel'},
    ])
    ctx.attachedProtocol!.revisionRef = {id:'another'}
    expect(describeProtocolRoles(ctx,move)).toBe(move)
  } finally { spy.mockRestore() }
})

it('uses a single verified step volume on new and restored drafts without borrowing from another step', async () => {
  const {vi} = await import('vitest')
  const view = await import('../protocol/RunProtocolView.js')
  const {requestedPassage,withProtocolVolume,loadProtocolEquipment} = await import('./protocolEquipment.js')
  const {loadShorthandDraftingPolicy} = await import('./shorthandDrafting.js')
  const pattern = loadShorthandDraftingPolicy()?.protocolStepRequest
  const recordId = 'PRT-example', revisionRef = {id:'REV-example'}
  const text = 'Add 2ml of blue dye'
  const material = {roleId:'mat-blue',description:'Blue dye'}
  const step = {stepId:'step-a',ordinal:4,kind:'add_material',intent:{materialNeeds:[{need:material.roleId}],
    constraints:[{class:'volume',bindingKind:'vendor_default',bound:{dimension:'volume',value:2,unit:'mL'}}]}}
  const payload = {steps:[step],roles:{materialRoles:[material]},source:{ingestion:{candidateId:'CAN-test'}}}
  const spy = vi.spyOn(view,'readRunProtocolView').mockResolvedValue({
    protocol:{recordId,payload},protocolId:recordId,revisionRef,sourceContext:{text},
  } as never)
  try {
    const ctx = {...context,attachedProtocol:{recordId,revisionRef,steps:[]}}
    const candidate = {payload:{steps:[{id:'step-a',sourceText:text,actions:[{}]}]}}
    const services={store:{get:async()=>candidate},authorizationService:{canAccess:async()=>true}}
    expect(requestedPassage(ctx,'implement step 4',pattern)).toBeUndefined()
    await loadProtocolEquipment(services as never,'actor',ctx)
    const {pinnedFormulaSource}=await import('./protocolEquipment.js')
    const pin={protocolId:recordId,revisionId:revisionRef.id,stepId:step.stepId}
    expect(await pinnedFormulaSource(services as never,'actor','RUN-1',pin)).toBe(text)
    expect(await pinnedFormulaSource(services as never,'actor','RUN-1',{...pin,revisionId:'stale'})).toBeUndefined()
    const passage=requestedPassage(ctx,'implement step 4\n',pattern)
    expect(passage).toMatchObject({quote:text,volumeUl:2000})
    const questions=clarificationsFromUnresolvedFacts([{label:'volumeUl',reason:'missing-required-argument',
      actionLocation:{action:'add_material',argument:'volumeUl',actionIndex:0}}])
    const result={success:true,events:[],clarificationRequests:questions}
    const plan={...ctx,editorMode:'plan',focusedProtocolStepId:'another'}
    offerStepCalculations(plan,'implement step 3',result)
    offerStepCalculations({...plan,editorMode:'execute'} as EditorContext,'implement step 4',result)
    expect(questions[0]?.clarifyControl).not.toHaveProperty('calculation')
    offerStepCalculations(plan,'implement step 4',result)
    expect(questions[0]?.clarifyControl).toMatchObject({calculation:{run:ctx.runId,step:{stepId:'step-a',protocolId:recordId,revisionId:revisionRef.id}}})
    expect(questions[0]?.prompt).toContain('pending')
    const draft=parseShorthandForChat('intentId: example\nactions:\n  - action: add_material\n    material: blue dye\n    labware: dish')
    expect(withProtocolVolume(draft,passage).actions[0]?.volumeUl).toBe(2000)
    expect(requestedPassage(ctx,'implement step 3',pattern)).toBeUndefined()
    expect(requestedPassage(ctx,'implement step 4 with changes',pattern)).toBeUndefined()
    for (const change of [{material:'different dye'},{volumeUl:15}]) {
      const other={...draft,actions:[{...draft.actions[0]!,...change}]}
      expect(withProtocolVolume(other,passage)).toBe(other)
    }
    candidate.payload.steps[0]!.sourceText='different source'
    await loadProtocolEquipment(services as never,'actor',ctx)
    expect(requestedPassage(ctx,'implement step 4',pattern)).toBeUndefined()
  } finally {spy.mockRestore()}
})

it('keeps the literal interval and declines ambiguous durations', () => {
  expect(passageDuration('Incubate 2 minutes in 37 degree incubator', 'incubate')).toBe('2 minutes')
  expect(passageDuration('Hold at 23C for 1.5h', 'hold')).toBe('1.5h')
  expect(passageDuration('Hold at 23C', 'hold')).toBeUndefined()
  for (const text of ['Wait 1–2 minutes', 'Wait 1 to 2 minutes', 'Hold for at least 2 min',
    'Hold 3 min then 1 hour', 'Wait 0 seconds', 'Do not hold for 3 minutes']) {
    expect(passageDuration(text, text.split(' ')[0]!.toLowerCase())).toBeNull()
  }
})
