import { expect, it } from 'vitest'
import { groundEquipment, equipmentSteps, proposeEquipment } from './protocolEquipment.js'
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
