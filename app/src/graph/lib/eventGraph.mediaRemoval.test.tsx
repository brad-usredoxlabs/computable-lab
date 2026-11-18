import {afterEach, expect, it} from 'vitest'
import {cleanup, render, screen} from '@testing-library/react'
import {computeLabwareStates, getWellEvents} from './eventGraph'
import {createLabware} from '../../types/labware'
import type {PlateEvent} from '../../types/events'
import {WellTooltip} from '../../event-editor/focus/WellTooltip'

afterEach(cleanup)
const plates = new Map([['plate', createLabware('plate_96', 'plate')], ['other', createLabware('plate_96', 'other')]])
function seed(mode: 'adherent'|'suspension'|'unknown' = 'adherent'): PlateEvent {
  return {eventId: 'seed', event_type: 'add_material', details: {
    labwareId: 'plate', wells: ['A2', 'H5'], volume: {value: 100, unit: 'uL'}, count: 10000,
    cell_growth_mode: mode, counter_density_origin: 'assumed', counter_density: {value: 100, unit: 'cells/uL', basis: 'count_per_volume'},
    composition_snapshot: [
      {componentRef: {kind: 'record', type: 'material', id: 'MAT-X', label: 'Culture X'}, role: 'cells', concentration: {value: 100, unit: 'cells/uL', basis: 'count_per_volume'}},
      {componentRef: {kind: 'record', type: 'material', id: 'MAT-liquid', label: 'Cell-named liquid'}, role: 'solvent'},
    ],
  }}
}
const incubate: PlateEvent = {eventId: 'incubate', event_type: 'incubate', details: {labwareId: 'plate', duration: '24 hours'}}
const aspirate = {eventId: 'aspirate', event_type: 'aspirate', details: {labwareId: 'plate', wells: ['A2', 'H5'], growth_assumption: {doublingTimeHours: 30, origin: 'assumed'}}} as PlateEvent
const washes = [1, 2].map(cycle => ({eventId: `wash-${cycle}`, event_type: 'wash', details: {labwareId: 'plate', wells: ['A2', 'H5'], buffer_ref: 'ALQ-PBS', buffer_label: 'PBS', cycles: 1, remove_after: true}} as PlateEvent))

it('removes liquid, retains explicitly adherent cells and labels projected growth without retaining removed media', () => {
  const events = [seed(), incubate, aspirate, ...washes]
  const state = computeLabwareStates(events, plates).get('plate')!.get('A2')!
  expect(state.volume_uL).toBe(0)
  expect(state.materials.map(row => row.materialRef)).toEqual(['Culture X'])
  expect(state.materials[0]!.count).toBeCloseTo(10000 * 2 ** (24 / 30), 8)
  expect(state.materials[0]!.volume_uL).toBe(0)
  expect(state.materials[0]!.concentration).toBeUndefined()
  expect(state.eventHistory.slice(-3)).toEqual(['aspirate', 'wash-1', 'wash-2'])
  expect(getWellEvents(events, 'plate', 'A2', plates).map(event => event.eventId)).toEqual(events.map(event => event.eventId))
  render(<WellTooltip wellId="A2" state={state} clientX={10} clientY={10}/>)
  const tooltip = screen.getByRole('tooltip')
  expect(tooltip).toHaveTextContent('17,411')
  expect(tooltip).toHaveTextContent('derived')
  expect(tooltip).toHaveTextContent('30 h')
  expect(tooltip).toHaveTextContent('assumed')
  expect(tooltip).not.toHaveTextContent('Cell-named liquid')
  expect(tooltip).not.toHaveTextContent('100 cells/uL')
})

it.each(['suspension', 'unknown'] as const)('does not retain %s cells merely because their material label contains cell', mode => {
  const state = computeLabwareStates([seed(mode), incubate, aspirate, ...washes], plates).get('plate')!.get('A2')!
  expect(state.materials).toEqual([])
  expect(state.volume_uL).toBe(0)
})

it('does not invent growth without an explicit assumption and respects a well subset', () => {
  const removal = {...aspirate, details: {labwareId: 'plate', wells: ['A2']}}
  const states = computeLabwareStates([seed(), incubate, removal], plates)
  expect(states.get('plate')!.get('A2')!.materials[0]!.count).toBe(10000)
  expect(states.get('plate')!.get('H5')!.volume_uL).toBe(100)
  expect(states.get('plate')!.get('H5')!.materials.find(row => row.role === 'cells')!.count).toBe(10000)
  expect(states.get('other')!.size).toBe(0)
})

it('does not double-apply the same incubation growth on repeated aspiration or count an incubation before seeding', () => {
  const events = [incubate, seed(), {...incubate, eventId: 'after-seed', details: {...incubate.details, duration: 'PT12H'}}, aspirate, {...aspirate, eventId: 'retry'}]
  const state = computeLabwareStates(events, plates).get('plate')!.get('A2')!
  expect(state.materials[0]!.count).toBeCloseTo(10000 * 2 ** (12 / 30), 8)
})

it('discloses unmodelled growth when an incubation duration is not quantitative', () => {
  const state = computeLabwareStates([seed(), {...incubate, details: {...incubate.details, duration: 'overnight'}}, aspirate], plates).get('plate')!.get('A2')!
  expect(state.materials[0]!.count).toBe(10000)
  render(<WellTooltip wellId="A2" state={state} clientX={10} clientY={10}/>)
  expect(screen.getByRole('tooltip')).toHaveTextContent('Growth not modelled')
})

it('does not apply a single age to cells from multiple additions', () => {
  const events = [seed(), incubate, {...seed(), eventId: 'second-seed'}, aspirate]
  const state = computeLabwareStates(events, plates).get('plate')!.get('A2')!
  expect(state.materials[0]!.count).toBe(20000)
  render(<WellTooltip wellId="A2" state={state} clientX={10} clientY={10}/>)
  expect(screen.getByRole('tooltip')).toHaveTextContent('Growth not modelled')
})
