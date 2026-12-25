import { it, expect } from 'vitest'
import {
  parseShorthandForChat,
  compileShorthandDeterministically,
  composeLabwareHintLookupWithDeck,
  bindShorthandEventsToDeck,
} from '../ai/shorthandChat.js'
import type { RecordStore } from '../store/types.js'
import { projectLocations } from './locations.js'
import '../compiler/biology/verbs/simpleVerbs.js'

const anchors = [
  { labwareId: 'a', location: { kind: 'lawn' } },
  { labwareId: 'b', location: { kind: 'slot', slotId: 'B' } },
]
const scope = {
  labware: new Set(['a', 'b']),
  equipment: new Set(['EQP-1']),
  surfaces: new Set(['bench', 'slot:B', 'side']),
}
const move = (from: string, to: string) => ({
  eventId: from + to,
  event_type: 'move_labware',
  details: { labwareId: 'a', from, to },
})
it('replays locations at event boundaries without moving layout anchors', () => {
  const events = [move('equipment:EQP-1', 'bench'), move('bench', 'side')]
  expect([0, 1, 2].map((i) => projectLocations(anchors, events, scope, i).positions.get('a'))).toEqual([
    'equipment:EQP-1',
    'bench',
    'side',
  ])
  expect(projectLocations(anchors, [], scope).positions.get('a')).toBe('bench')
})
it('rejects occupied slots, unavailable locations and discontinuous moves', () => {
  for (const to of ['slot:B', 'slot:C', 'equipment:missing', 'unknown', 'bench']) {
    expect(projectLocations(anchors, [move('bench', to)], scope).errors).toHaveLength(1)
  }
  expect(
    projectLocations(anchors, [move('bench', 'side'), move('bench', 'equipment:EQP-1')], scope).errors,
  ).toHaveLength(1)
})
it('compiles a move of an existing vessel through the chat compiler', async () => {
  const doc = parseShorthandForChat(
    'intentId: relocate\nactions: [{action: move_labware, labware: plate1, from: bench, to: "equipment:EQP-1"}]',
  )
  const deck = [{ labwareId: 'a', name: 'plate1', labwareType: 'plate_96' }]
  const result = await compileShorthandDeterministically(doc, {
    store: { get: async () => null, list: async () => [] } as unknown as RecordStore,
    searchLabwareByHint: composeLabwareHintLookupWithDeck(deck, undefined),
  })
  expect(result?.outcome, JSON.stringify(result)).toBe('complete')
  const bound = bindShorthandEventsToDeck(
    result!.terminalArtifacts.events,
    deck,
    result!.terminalArtifacts.resolvedLabwares,
  )
  expect(bound.unboundRefs).toEqual([])
  expect(bound.events[0]).toMatchObject({
    event_type: 'move_labware',
    details: { labwareId: 'a', from: 'bench', to: 'equipment:EQP-1' },
  })
})

import { validateMoves } from './validateMoves.js'
import { buildShorthandPrompt } from '../ai/systemPrompt.js'
import type { EditorContext } from '../ai/types.js'

it('keeps a fixed platform separate from the inventory in the controller prompt', () => {
  const text = buildShorthandPrompt({
    labwares: [],
    eventSummary: '',
    availableVerbs: [],
    vocabPackId: 'general',
    activeDeckScope: {
      locked: true,
      platformId: 'manual',
      variantId: 'free',
      allowedSlots: [],
      allowedSurfaces: ['lawn'],
      existingLabwareIds: ['a'],
    },
  } as EditorContext)
  expect(text).toContain('Propose additional labware and equipment')
  expect(text).toContain('move_labware')
  expect(text).not.toContain('allowed labware ids')
})

it('uses the recorded seat compatibility and capacity on graph writes', async () => {
  const constraints = { seat: 'bay', capacity: 1, accepts: { mode: 'open' } }
  const store = {
    list: async ({ kind }: { kind: string }) => {
      if (kind === 'equipment') return [{ payload: { id: 'EQP-1', name: 'Unit' } }]
      if (kind === 'equipment-capability')
        return [
          {
            payload: {
              status: 'active',
              id: 'ECP-1',
              equipmentRef: { id: 'EQP-1' },
              capabilities: [{ verbRef: { id: 'VERB-READ' }, constraints }],
            },
          },
        ]
      return []
    },
  } as unknown as RecordStore
  const graph = {
    labwares: [{ labwareId: 'a' }, { labwareId: 'b' }],
    editorLayout: { placements: anchors, equipments: [{ recordId: 'EQP-1' }] },
    events: [move('bench', 'equipment:EQP-1')],
  }
  expect(await validateMoves(graph, store)).toBeUndefined()
  const other = move('slot:B', 'equipment:EQP-1')
  other.details.labwareId = 'b'
  expect(await validateMoves({ ...graph, events: [...graph.events, other] }, store)).toMatch(/capacity/)
  constraints.accepts.mode = 'none'
  expect(await validateMoves(graph, store)).toMatch(/cannot/)
})
it('binds a new named equipment endpoint via the instrument resolver', async () => {
  const doc = parseShorthandForChat(
    'intentId: relocate\nactions: [{action: move_labware, labware: plate1, instrument: Room 2 reader 071, from: equipment, to: bench}]',
  )
  const equipment = {
    recordId: 'EQP-1',
    schemaId: 'https://computable-lab.com/schema/computable-lab/equipment.schema.yaml',
    payload: { kind: 'equipment', id: 'EQP-1', name: 'Room 2 reader 071' },
  }
  const store = {
    get: async (id: string) => (id === equipment.recordId ? equipment : null),
    list: async (q: { kind?: string }) => (q?.kind === 'equipment' ? [equipment] : []),
  } as unknown as RecordStore
  const result = await compileShorthandDeterministically(doc, {
    store,
    searchLabwareByHint: composeLabwareHintLookupWithDeck(
      [{ labwareId: 'a', name: 'plate1', labwareType: 'plate_96' }],
      undefined,
    ),
  })
  expect(result?.outcome, JSON.stringify(result)).toBe('complete')
  expect(result!.terminalArtifacts.events[0]!.details).toMatchObject({
    instrument: 'EQP-1',
    from: 'equipment:EQP-1',
    to: 'bench',
  })
})

it('checks the seeded incubator rule on the first origin and rejects unrelated vessels', async () => {
  const { readFileSync } = await import('node:fs')
  const { parse } = await import('yaml')
  const load = (path: string) => ({ payload: parse(readFileSync(new URL('../../../records/seed/' + path + '.yaml', import.meta.url), 'utf8')) })
  const store = { list: async ({ kind }: { kind: string }) =>
    kind === 'equipment' ? [load('equipment/eqp-incubator')] :
    kind === 'equipment-capability' ? [load('equipment-capability/ecp-incubator')] : []
  } as unknown as RecordStore
  const graph = {
    labwares: [{ labwareId: 'a', definitionId: 'flask_t25' }],
    editorLayout: { placements: anchors, equipments: [{ recordId: 'EQP-INCUBATOR' }] },
    events: [move('equipment:EQP-INCUBATOR', 'bench')],
  }
  expect(await validateMoves(graph, store)).toBeUndefined()
  graph.labwares[0]!.definitionId = 'other'
  expect(await validateMoves(graph, store)).toMatch(/flask/)
})
