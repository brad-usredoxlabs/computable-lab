import { installedBundles } from '../compiler/bundles.js'
import { object } from '../revisions/RecordRevisionService.js'
import { it, expect, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { fixture, snapshot } from './fixture.js'
import { InsertReviewService } from '../agent-runtime/InsertReviewService.js'
import { author, installedContext } from '../cll/author.js'
import { reading, compare } from './compare.js'
import { proposal } from './read.js'
import { knowledgeDependencyIds } from '../security/knowledgeDependencies.js'
it('rechecks the original inputs on reviewed save and pins the receipt', async () => {
  const h = await fixture()
  try {
    const { get } = await snapshot(h)
    const r = (await compare(get, await reading(get, 'MSR-TEST'), 'ASN-A'))!
    const actor = 'USR-CONTRACT'
    const service = new InsertReviewService(h.ctx, actor, async () => actor)
    const source = proposal(r)!
    const report = await author({ kind: 'source', source }, installedContext(false), () => undefined)
    const prepare = (text = source) =>
      service.prepare({
        source: text,
        revision: report.document.revision,
        requestKey: randomUUID(),
        attested: false,
      })
    const cancelled = await prepare()
    await service.decide({ ...cancelled.review, decision: 'discard' })
    expect(await h.ctx.store.get(cancelled.writes[0]!.recordId)).toBeFalsy()
    const pending = await prepare()
    const id = pending.writes[0]!.recordId
    const approve = () => service.decide({ ...pending.review, decision: 'approve' })
    const auth = h.ctx.authorizationService
    const can = auth.canAccess.bind(auth)
    const spy = vi
      .spyOn(auth, 'canAccess')
      .mockImplementation((a, b, c) => (c.recordId === 'MSR-ASN-A' ? Promise.resolve(false) : can(a, b, c)))
    await expect(approve()).rejects.toThrow()
    spy.mockRestore()
    expect(await h.ctx.store.get(id)).toBeFalsy()
    await expect(approve()).resolves.toMatchObject({ status: 'committed' })
    const saved = await h.ctx.store.get(id)
    expect(saved?.payload).toMatchObject({
      createdBy: actor,
      outcome: { referenceComparison: { digest: r.digest, output: r.output } },
    })
    const { operation, revision, inputs, output } = object(object(object(saved?.payload).outcome).referenceComparison)
    expect(await installedBundles().request({ operation, revision, inputs })).toMatchObject({ output, executionAuthorized: false })
    const { reads } = await snapshot(h)
    expect((await reads.view({ userId: 'USR-OTHER' })).ids.has(id)).toBe(false)
    expect(knowledgeDependencyIds(saved?.payload)).toContain('MSR-ASN-A')
    expect(await h.ctx.authorizationService.canAccess('USR-OTHER', 'read', saved!)).toBe(false)
    await expect(approve()).resolves.toMatchObject({ recordId: id })
    expect((await h.ctx.store.list({})).filter((x) => x.recordId === id)).toHaveLength(1)
    const stale = await prepare()
    const original = (await h.ctx.store.get('MSR-TEST'))!
    const update = await h.ctx.store.update({
      envelope: { ...original, payload: { ...(original.payload as object), title: 'New edition' } },
    })
    expect(update.success).toBe(true)
    await expect(service.decide({ ...stale.review, decision: 'approve' })).rejects.toThrow()
    expect(await h.ctx.store.get(stale.writes[0]!.recordId)).toBeFalsy()
  } finally {
    await h.close()
  }
}, 90000)
