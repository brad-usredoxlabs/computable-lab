import { it, expect } from 'vitest'
import { calculateSeries, seriesVolumes } from './draftComposition'
import { readPlates } from './draftSources'

const recipe = {
  medium: 'DMEM',
  supplement: 'FBS',
  percent: '10',
  solvent: 'DMSO',
  vehiclePercent: '',
  stockMm: '2',
  prefill: '100',
  transfer: '10',
}
it('propagates both mixtures from the first point through trace amounts without manufacturing history', () => {
  const series = calculateSeries(recipe, { name: 'Reference' }, 8)
  expect(series).toHaveLength(8)
  series.forEach((state, i) => {
    expect(state.volume_uL).toBeCloseTo(100)
    expect(state.eventHistory).toEqual([])
    expect(state.components).toHaveLength(4)
    expect(state.materials).toHaveLength(4)
    const concentrations = Object.fromEntries(state.materials.map((m) => [m.materialRef, m.concentration!]))
    const fraction = 11 ** (-i - 1)
    expect(concentrations.Reference.unit).toBe('mM')
    expect(concentrations.Reference.value).toBeCloseTo(2 * fraction, 6)
    expect(concentrations.Reference.value).toBeGreaterThan(0)
    expect(concentrations.DMSO.value).toBeCloseTo(100 * fraction, 6)
    expect(concentrations.DMEM.value).toBeCloseTo(90 * (1 - fraction), 6)
    expect(concentrations.FBS.value).toBeCloseTo(10 * (1 - fraction), 6)
  })
})
it('keeps an unknown stock distinct from an unused source well', () => {
  expect(calculateSeries(recipe, { name: '' }, 8)).toEqual([])
  const series = calculateSeries({ ...recipe, stockMm: '' }, { name: 'Reference' }, 8)
  expect(series[7].materials.find((m) => m.materialRef === 'Reference')).toMatchObject({
    concentrationUnknown: true,
  })
  expect(calculateSeries({ ...recipe, percent: '120' }, { name: 'Reference' }, 8)).toEqual([])
})
it('indexes wells by plate and page, preserving unused entries and refusing duplicates', () => {
  const pages = [{ pageNumber: 3, text: '1 A1 Unused\n1 A2 Ursolic Acid 10072\n2 A2 Other 12345' }]
  const plates = readPlates('doc', 'Library', pages)
  expect(plates[0].wells.get('A1')?.name).toBe('')
  expect(plates[0].wells.get('A2')).toEqual({ name: 'Ursolic Acid', page: 3 })
  expect(plates[1].wells.get('A2')?.name).toBe('Other')
  expect(() => readPlates('doc', 'Library', [...pages, ...pages])).toThrow(/Duplicate/)
})

it('scales the first mixture and holds solvent, serum and medium constant while only the solute falls', () => {
  const fixed = { ...recipe, vehiclePercent: '1' }
  expect(seriesVolumes(fixed)).toEqual({
    prefill: 100,
    transfer: 10,
    mixed: 110,
    firstMedium: 108.9,
    stock: 1.1,
    otherMedium: 99,
    vehicle: 1,
  })
  const series = calculateSeries(fixed, { name: 'Reference' }, 8)
  expect(series).toHaveLength(8)
  series.forEach((well, i) => {
    expect(well.volume_uL).toBeCloseTo(100)
    expect(well.materials).toHaveLength(4)
    const c = Object.fromEntries(well.materials.map((m) => [m.materialRef, m.concentration!]))
    expect(c.DMSO.value).toBeCloseTo(1, 7)
    expect(well.materials.find((m) => m.materialRef === 'DMSO')?.volume_uL).toBeCloseTo(1)
    expect(well.materials.find((m) => m.materialRef === 'DMEM')?.volume_uL).toBeCloseTo(89.1)
    expect(well.materials.find((m) => m.materialRef === 'FBS')?.volume_uL).toBeCloseTo(9.9)
    expect(c.FBS.value).toBeCloseTo(9.9, 7)
    expect(c.DMEM.value).toBeCloseTo(89.1, 7)
    expect(c.Reference.value / (0.02 / 11 ** i)).toBeCloseTo(1, 5)
    expect(c.Reference.unit).toBe('mM')
  })
})
