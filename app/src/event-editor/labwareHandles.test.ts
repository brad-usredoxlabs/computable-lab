import { describe, expect, it } from 'vitest'
import { createLabware } from '../types/labware'
import { visibleLabwares, assignVisibleLabwareHandle, findLabwareNameConflict } from './labwareHandles'

describe('labwareHandles', () => {
  it('defaults generic plate and reservoir names to prompt-friendly handles', () => {
    const plate = assignVisibleLabwareHandle(createLabware('plate_96'), [])
    const reservoir = assignVisibleLabwareHandle(createLabware('reservoir_12'), [plate])

    expect(plate.name).toBe('96-Well Plate')
    expect(reservoir.name).toBe('12-Well Reservoir')
  })

  it('increments handles for multi-plate decks', () => {
    const plate1 = assignVisibleLabwareHandle(createLabware('plate_96'), [])
    const plate2 = assignVisibleLabwareHandle(createLabware('plate_96'), [plate1])

    expect(plate1.name).toBe('96-Well Plate')
    expect(plate2.name).toBe('96-Well Plate 2')
  })

  it('labels legacy placeholders without mutating them or colliding with new flasks', () => {
    const old = createLabware('flask_t25', 'labware1')
    const items = visibleLabwares({old})
    expect(items.old?.name).toBe('T25 Flask')
    expect(old.name).toBe('labware1')
    expect(assignVisibleLabwareHandle(createLabware('flask_t25'), [old]).name).toBe('T25 Flask 2')
    expect(assignVisibleLabwareHandle(createLabware('flask_t75'), [old]).name).toBe('T75 Flask')
    expect(assignVisibleLabwareHandle(createLabware('tube', 'Reference tube'), []).name).toBe('Reference tube')
  })

  it('preserves an explicit user name', () => {
    const named = assignVisibleLabwareHandle(createLabware('plate_96', 'assay plate'), [])

    expect(named.name).toBe('assay plate')
  })
})

describe('findLabwareNameConflict', () => {
  it('finds case-insensitive, whitespace-trimmed collisions', () => {
    const bob = createLabware('plate_96', 'bob')
    expect(findLabwareNameConflict('BOB', [bob])).toBe(bob)
    expect(findLabwareNameConflict('  bob ', [bob])).toBe(bob)
    expect(findLabwareNameConflict('alice', [bob])).toBeNull()
  })

  it('excludes the labware being renamed so a self case-change is allowed', () => {
    const bob = createLabware('plate_96', 'bob')
    expect(findLabwareNameConflict('Bob', [bob], bob.labwareId)).toBeNull()
  })

  it('treats empty names as non-conflicting', () => {
    const bob = createLabware('plate_96', 'bob')
    expect(findLabwareNameConflict('   ', [bob])).toBeNull()
  })
})
