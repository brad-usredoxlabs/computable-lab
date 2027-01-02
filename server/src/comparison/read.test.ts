import { it, expect } from 'vitest'
import { fixture, snapshot } from './fixture.js'
import { chatRead } from '../cll/chatRead.js'
it('discovers readable intervals, pins only their sources and accepts explicit selection', async () => {
  const h = await fixture()
  try {
    const { view, reads } = await snapshot(h)
    const outsider = await reads.view({ userId: 'USR-OTHER' })
    expect(outsider.ids.has('DEF-CONCENTRATION')).toBe(false)
    const denied = await chatRead(
      'SHOW COMPARISONS FOR @"MSR-TEST";',
      10,
      async () => outsider,
      async () => {},
    )
    expect(denied.rows).toHaveLength(0)
    expect(JSON.stringify(denied)).not.toContain('ASN-')
    const pins: string[] = []
    const query = 'SHOW COMPARISONS FOR @"MSR-TEST" ROW 1'
    const read = (suffix = '') =>
      chatRead(
        query + suffix + ';',
        100,
        async () => view,
        async (sources) => {
          pins.push(...sources.map((s) => s.recordId))
        },
      )
    const all = await read()
    expect(all.error).toBeUndefined()
    expect(all.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          rangePlot: expect.objectContaining({
            label: expect.stringContaining('12 mg/L above [8, 10] mg/L'),
            chart: expect.stringContaining('▲'),
          }),
        }),
        expect.objectContaining({
          rangePlot: expect.objectContaining({ caption: expect.stringContaining('instrument mismatch') }),
        }),
      ]),
    )
    expect(all.rows).toHaveLength(2)
    expect((await read(' AGAINST @"ASN-A" AS CRITERION')).rows).toMatchObject([
      { control: { obligation: 'review' } },
    ])
    pins.length = 0
    view.ids.delete('EVD-ASN-B')
    const one = await read()
    expect(one.rows).toHaveLength(1)
    expect(JSON.stringify({ one, pins })).not.toContain('ASN-B')
    expect(await read(' AGAINST @"ASN-B"')).toEqual(await read(' AGAINST @"unknown"'))
  } finally {
    await h.close()
  }
}, 90000)
