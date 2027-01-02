import { it, expect } from 'vitest'
import { fixture } from './fixture.js'
import { snapshot } from './fixture.js'
import { compare, reading } from './compare.js'
import { object } from '../revisions/RecordRevisionService.js'
it('round trips a scalar and two independently scoped ranges through the Git store', async () => {
  const h = await fixture()
  try {
    expect((await h.ctx.store.get('MSR-TEST'))?.payload).toMatchObject({
      data: [{ value: 12, unit: 'mg/L' }],
    })
    for (const id of ['ASN-A', 'ASN-B'])
      expect((await h.ctx.store.get(id))?.payload).toMatchObject({
        scope: 'single_context',
        outcome: { referenceInterval: { lower: id === 'ASN-A' ? 8 : 9 } },
      })
  } finally {
    await h.close()
  }
}, 90000)
it('keeps purpose, access and applicability independent', async () => {
  const h = await fixture()
  try {
    const { get, view, map } = await snapshot(h)
    const r = await reading(get, 'MSR-TEST')
    const a = await compare(get, r, 'ASN-A')
    expect(a).toMatchObject({
      output: { relation: 'above', distance: 2 },
      scientific: { applicability: 'matched conditions' },
      control: { obligation: 'allow', authorized: false },
    })
    const b = await compare(get, r, 'ASN-B')
    expect(b).toMatchObject({
      output: { relation: 'within' },
      scientific: { applicability: 'incompatible' },
      control: a!.control,
    })
    const release = await compare(get, r, 'ASN-A', true)
    expect(release).toMatchObject({
      control: { authorized: false, obligation: 'review', decision: 'prohibited', authority: 'reviewer' },
      scientific: a!.scientific,
      stewardship: a!.stewardship,
    })
    const ev = object(map.get('EVD-ASN-A')!.payload)
    ev.assessment = 'inconclusive'
    expect(await compare(get, r, 'ASN-A')).toMatchObject({
      scientific: { applicability: 'uncertain' },
      output: a!.output,
      control: a!.control,
    })
    ev.assessment = 'supports'
    view.ids.delete('MSR-ASN-B')
    expect(await compare(get, r, 'ASN-B')).toBeUndefined()
    expect(await compare(get, r, 'ASN-A')).toEqual(a)
    object(map.get('EVD-ASN-A')!.payload).status = 'retracted'
    expect(await compare(get, r, 'ASN-A')).toBeUndefined()
    await expect(reading(get, 'MSR-ASN-A')).rejects.toThrow(/ROW/)
    delete r.value.unit
    await expect(reading(get, 'MSR-TEST')).rejects.toThrow(/unit/)
    object(r.definition.payload).aggregationLevel = 'group'
    await expect(reading(get, 'MSR-ASN-A', 1)).rejects.toThrow(/individual/)
  } finally {
    await h.close()
  }
}, 90000)
