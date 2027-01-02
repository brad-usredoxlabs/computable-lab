import { it, expect } from 'vitest'
import { installedBundles } from '../compiler/bundles.js'
const operation = 'bundle_reference_comparison'
const inputs = {
  reading: 12,
  unit: 'mg/L',
  range_unit: 'mg/L',
  lower: 8,
  upper: 10,
  include_lower: true,
  include_upper: true,
}
const preview = (values = {}, revision?: string) =>
  installedBundles().request({ operation, inputs: { ...inputs, ...values }, revision })
it('compares before rounding and respects open endpoints', async () => {
  for (const [values, relation, distance] of [
    [{}, 'above', 2],
    [{ reading: 0 }, 'below', 8],
    [{ reading: -1 }, 'below', 9],
    [{ reading: 8 }, 'within', 0],
    [{ reading: 10 }, 'within', 0],
    [{ reading: 8, include_lower: false }, 'below', 0],
    [{ reading: 10, include_upper: false }, 'above', 0],
    [{ reading: 0.01, unit: 'g/L' }, 'within', 0],
    [{ reading: 10000, unit: 'µg/L' }, 'within', 0],
    [{ reading: 10.00001 }, 'above', 10.00001 - 10],
  ] as const)
    expect(await preview(values)).toMatchObject({
      executionAuthorized: false,
      output: { relation, distance },
    })
})
it('fails closed on invalid data or stale rules', async () => {
  for (const data of [
    { lower: 11 },
    { unit: 'unstated' },
    { unit: 'mmol/L' },
    { reading: NaN },
    { reading: Infinity },
    { qualifier: 'less' },
  ])
    expect(await preview(data)).toHaveProperty('diagnostics')
  expect(await preview({}, '0'.repeat(64))).toMatchObject({ diagnostics: [{ code: 'stale_revision' }] })
})
