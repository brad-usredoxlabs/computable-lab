import { expect, it } from 'vitest'
import { createLabware } from '../../types/labware'
import { validateEventGraph } from './eventValidation'
import type { PlateEvent } from '../../types/events'

it('reports an unknown capacity when material is added without inventing a limit or overfill', () => {
  const plate = createLabware('plate_384', 'Unknown capacity plate')
  plate.geometry = {}
  const events: PlateEvent[] = [{ eventId: 'add', event_type: 'add_material', details: {
    labwareId: plate.labwareId, wells: ['A1'], material_ref: 'test-material', volume: { value: 100, unit: 'uL' },
  } }]
  const result = validateEventGraph(events, new Map([[plate.labwareId, plate]]))
  expect(result.errors).toContainEqual(expect.objectContaining({ code: 'UNKNOWN_WELL_CAPACITY', severity: 'warning', wellId: 'A1' }))
  expect(result.errors.some(error => error.code === 'OVERFILL')).toBe(false)
  expect(validateEventGraph([], new Map([[plate.labwareId, plate]])).errors.some(error => error.code === 'UNKNOWN_WELL_CAPACITY')).toBe(false)
})
