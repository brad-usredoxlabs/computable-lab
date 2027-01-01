/**
 * Lawn physics must use the RESOLVED physical footprint (stamped
 * `physicalFootprintMm`, definition vendor dims, or pitch derivation — see
 * types/labwareFootprint.ts), not the legacy 127×85 SBS constant.
 *
 * Spec: definition-driven-labware-placement, decision 3. The stamped
 * 220×77 mm 5×16 rack must clamp against its real size: near the right edge
 * of the 1200 mm bench the legacy math would allow x=1056.5 (1200−127−127/2…
 * centers included below), the footprint math must stop at 980 (1200−220).
 */
import { MemoryRouter } from "react-router-dom"
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EventEditorState } from '../EventEditorContext'
import { createLabware } from '../../types/labware'
import { EMPTY_HISTORY } from '../editorHistory'
import { LawnSurface } from './LawnSurface'

const mocks = vi.hoisted(() => ({
  state: null as EventEditorState | null,
  movePlacement: vi.fn(),
  placeNewLabware: vi.fn(),
  removePlacement: vi.fn(),
}))

vi.mock('../EventEditorContext', () => ({
  useEventEditor: () => ({
    state: mocks.state,
    actions: {
      movePlacement: mocks.movePlacement,
      placeNewLabware: mocks.placeNewLabware,
      removePlacement: mocks.removePlacement,
    },
  }),
}))

function makeState(overrides: Partial<EventEditorState> = {}): EventEditorState {
  return {
    loadState: 'ready',
    loadError: null,
    platforms: [{
      id: 'manual',
      label: 'Manual',
      allowedVocabIds: ['liquid-handling/v1', 'animal-handling/v1'],
      defaultVariant: 'manual_freeform',
      toolTypeIds: ['pipette_1ch'],
      modules: [],
      variants: [{
        id: 'manual_freeform',
        title: 'Manual Bench (freeform)',
        slots: [],
        surface: { kind: 'lawn', widthMm: 1200, heightMm: 800 },
        sideLawn: { widthMm: 600, heightMm: 400, label: 'Labware lawn' },
      }],
    }],
    platformId: 'manual',
    variantId: 'manual_freeform',
    vocabPackId: 'liquid-handling/v1',
    toolTypeId: null,
    assistPipetteId: null,
    runId: null,
    eventGraphId: null,
    eventGraphSave: null,
    labwares: {},
    placements: [],
    focusPlacementId: null,
    selection: null,
    events: [],
    tipState: { kind: 'empty' },
    equipments: {},
    preview: null,
    graphLemurSource: null,
    runDeck: null,
    fixIt: {
      isOpen: false,
      seed: null,
      chat: [],
      streaming: false,
      stage: 'chatting',
      error: null,
      spec: null,
      applyStage: null,
      applyProgress: [],
      applyReasoning: '',
      applyResult: null,
      fixHistory: [],
      pendingRetryPrompt: null,
    },
    plateRail: {},
    history: EMPTY_HISTORY,
    ...overrides,
  }
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

beforeEach(() => {
  if (typeof (globalThis as Record<string, unknown>).ResizeObserver !== 'function') {
    ;(globalThis as Record<string, unknown>).ResizeObserver = class {
      observe() {}
      disconnect() {}
    }
  }
  mocks.movePlacement.mockReset()
})

describe('lawn clamp physics (footprint, not legacy SBS)', () => {
  it('clamps a stamped 220x77 rack against its REAL footprint when dragged near the bench edge', () => {
    // A labware carrying a vendor-sheet footprint override (what the
    // definition-driven factory stamps). Its legacy enum type must be
    // irrelevant — resolution order is stamp → definition → derivation → legacy.
    const rack = {
      ...createLabware('plate_96', '5x16 Rack'),
      labwareId: 'rack-1',
      physicalFootprintMm: { length: 220, width: 77 },
    }
    mocks.state = makeState({
      labwares: { 'rack-1': rack },
      placements: [{
        placementId: 'pl-1',
        labwareId: 'rack-1',
        location: { kind: 'lawn', xMm: 10, yMm: 10, surfaceId: 'primary' },
        orientation: 'landscape',
      }],
    })

    render(
      <MemoryRouter><LawnSurface widthMm={1200} heightMm={800} title="Manual Bench (freeform)" primary surfaceId="primary" /></MemoryRouter>,
    )
    const surface = document.querySelector<HTMLDivElement>('.lawn__surface')
    expect(surface).toBeTruthy()

    // jsdom getBoundingClientRect is 0×0 at (0,0): xMm = clientX × 1.6 (primary scale).
    // clientX 700 → 1120 mm, clientY 100 → 160 mm (the drop POINT, tile-centre).
    const drop = new MouseEvent('drop', { bubbles: true, cancelable: true, clientX: 700, clientY: 100 })
    Object.defineProperty(drop, 'dataTransfer', {
      value: {
        types: ['application/x-event-editor-placement'],
        getData: () => 'pl-1',
        effectAllowed: 'move',
      },
    })
    surface!.dispatchEvent(drop)

    const call = mocks.movePlacement.mock.calls[0]
    expect(call).toBeTruthy()
    // Top-left = point − size/2, clamped into [0, 1200−220] × [0, 800−77]:
    //   x = min(980, 1120−110=1010) → 980   (legacy 127 tile would give 1056.5)
    //   y = min(723, 160−38.5=121.5) → 121.5 (legacy 85 tile would give 117.5)
    expect(call?.[1].xMm).toBe(980)
    expect(call?.[1].yMm).toBe(121.5)
  })
})
