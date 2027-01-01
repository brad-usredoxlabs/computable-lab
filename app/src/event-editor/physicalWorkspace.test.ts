import { describe, it, expect } from 'vitest'
import { workspaceScope, workspaceAt, workspaceInventory, planMove } from './physicalWorkspace'
import { createLabware } from '../types/labware'
import type { EventEditorState } from './EventEditorContext'

function editor() {
  const plate = { ...createLabware('plate_96', 'Plate'), labwareId: 'plate' }
  const state = {
    runId: 'run',
    platformId: 'robot',
    variantId: 'v',
    platforms: [
      {
        id: 'robot',
        variants: [
          {
            id: 'v',
            slots: [
              { id: 'A', kind: 'standard' },
              { id: 'X', kind: 'trash' },
            ],
            sideLawn: { widthMm: 600, heightMm: 500 },
          },
        ],
      },
    ],
    labwares: { plate },
    equipments: { unit: { equipmentId: 'unit', recordId: 'EQP-1', name: 'Reader' } },
    placements: [
      {
        labwareId: 'plate',
        placementId: 'p',
        location: { kind: 'slot', slotId: 'A' },
        orientation: 'landscape',
      },
      {
        labwareId: 'unit',
        entityKind: 'equipment',
        placementId: 'u',
        location: { kind: 'lawn', surfaceId: 'side', xMm: 0, yMm: 0 },
        orientation: 'landscape',
      },
    ],
    events: [
      ...planMove('plate', 'slot:A', 'equipment:EQP-1').previewEvents,
      ...planMove('plate', 'equipment:EQP-1', 'side').previewEvents,
    ],
  }
  return state as unknown as EventEditorState
}

describe('physical workspace', () => {
  it('shares constraints and identifies equipment separately from labware', () => {
    const state = editor()
    expect(workspaceScope(state)).toMatchObject({
      existingLabwareIds: ['plate'],
      allowedSlots: ['A'],
      allowedSurfaces: ['slot', 'lawn'],
    })
    expect(workspaceInventory(state)).toEqual([
      { slotId: 'side', labwareId: 'plate' },
      { slotId: 'side', moduleId: 'EQP-1' },
    ])
  })
  it('retains identity through slot, equipment and supporting bench projections', () => {
    const state = editor()
    const snapshot = JSON.stringify(state)
    expect(workspaceAt(state, state.events, 0).placements[0]?.location).toEqual({ kind: 'slot', slotId: 'A' })
    expect(workspaceAt(state, state.events, 1).offBench[0]?.placementId).toBe('p')
    const final = workspaceAt(state, state.events)
    expect(final.errors).toEqual([])
    expect(final.placements.find((p) => p.placementId === 'p')?.location).toMatchObject({
      kind: 'lawn',
      surfaceId: 'side',
    })
    expect(JSON.stringify(state)).toEqual(snapshot)
  })
})
