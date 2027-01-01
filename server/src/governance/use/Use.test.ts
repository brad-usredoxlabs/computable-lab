import { describe, it, expect, afterEach } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Fastify from 'fastify'
import type { AppContext } from '../../server.js'
import { contentHash } from '../../revisions/RecordRevisionService.js'
import { memoryStore } from '../../revisions/testStore.js'
import { AuthorizationService } from '../../security/AuthorizationService.js'
import { hashPassword } from '../../security/CredentialStore.js'
import { PolicyBundleService } from '../../policy/PolicyBundleService.js'
import { UseJournal, verifyHistory } from './Journal.js'
import { registerUse } from './Routes.js'
import { Reliance } from './Reliance.js'
import { runGate, suggestions, checkWrite } from './Gate.js'
import { retrieve } from './Retrieval.js'
import { compileSource, requirements } from './Compiler.js'

const clean: Array<() => void> = []
afterEach(() => {
  while (clean.length) clean.pop()!()
})
const A = 'USR-A',
  B = 'USR-B',
  C = 'USR-C',
  D = 'USR-D'
const passage = 'The indicated difference in the example is two units'
async function world() {
  const dir = mkdtempSync(join(tmpdir(), 'cl-use-')),
    root = join(dir, 'private')
  writeFileSync(join(dir, 'roles.json'), JSON.stringify({ [B]: ['reviewer', 'auditor'], [C]: ['approver'] }))
  execFileSync(process.execPath, ['qms-init.mjs', root, join(dir, 'roles.json')])
  const journal = new UseJournal(dir, 'test', root)
  const { store, put, records } = memoryStore()
  const add = (kind: string, recordId: string, fields: object) =>
    put({ schemaId: kind, recordId, payload: { kind, recordId, ...fields } })
  for (const userId of [A, B, C, D]) add('user', userId, { status: 'active' })
  add('role-grant', 'GRANT-B', { userId: B, roles: ['reviewer', 'admin'] })
  add('role-grant', 'GRANT-C', { userId: C, roles: ['approver'] })
  const auth = new AuthorizationService(store)
  const dest = add('planned-run', 'PLAN', { title: 'Method', createdBy: A, studyId: 'P' })
  const run = add('run', 'RUN', {
    intendedUse: 'Validation',
    status: 'planned',
    plannedRunRef: { id: 'PLAN' },
    studyId: 'P',
  })
  for (const r of [
    dest,
    run,
    add('study', 'P', { title: 'Project' }),
    add('controlled-document', 'DOC-OK', {
      state: 'effective',
      title: 'Work instruction',
      body: 'Follow the reviewed instruction.',
    }),
  ]) {
    const acl = await auth.ensureOwnerPolicy(r, A)
    put({
      ...acl!,
      payload: {
        ...(acl!.payload as object),
        grants: [B, C].map((principalId) => ({ principalType: 'user', principalId, role: 'viewer' })),
      },
    })
  }
  const password = hashPassword('valid')
  const ctx = {
    store,
    authorizationService: auth,
    sessionStore: { resolve: async (t: string) => t },
    credentialStore: { getVerifier: async () => password },
    policyBundleService: new PolicyBundleService(),
    boundary: {},
  } as unknown as AppContext
  ctx.policyBundleService.loadFromDir('../schema/core/policy-bundles')
  const service = new Reliance(ctx, journal)
  const app = Fastify()
  registerUse(app, service)
  clean.push(() => {
    void app.close()
    journal.close()
    rmSync(dir, { recursive: true, force: true })
  })
  function post(user: string, body: object) {
    return app.inject({
      method: 'POST',
      url: '/governance/library',
      payload: body,
      headers: { 'x-cl-session': user },
    })
  }
  function get(user: string, q = '') {
    return app.inject({ url: '/governance/library' + q, headers: { 'x-cl-session': user } })
  }
  const data = {
    title: 'Sample reference',
    originNote: 'lab',
    documentType: 'scientific_paper',
    rights: 'Distribution evidence',
    text: passage,
  }
  const id = (await post(A, { action: 'acquire', data })).json().id
  const rights = (await get(B)).json().rights[0]
  async function release() {
    expect(
      (
        await post(B, {
          action: 'rights',
          id,
          base: rights.base,
          reason: 'Reviewed',
          password: 'valid',
          model: true,
          approve: true,
        })
      ).statusCode,
    ).toBe(200)
  }
  const input = {
    source: id,
    destination: 'PLAN',
    destination_field: 'acceptance_criterion',
    purpose: 'validation',
    passage,
  }
  async function propose(use = input) {
    const plan = (await post(A, { action: 'preview', input: use })).json()
    const saved = await post(A, { action: 'associate', input: use, id: plan.id, reason: 'for method' })
    expect(saved.statusCode, saved.body).toBe(200)
    return saved.json()
  }
  const decision = (id: string) => ({
    action: 'review',
    id,
    base: contentHash(journal.read().associations.get(id)),
    outcome: 'accepted',
    reason: 'verified',
    password: 'valid',
  })
  return {
    service,
    get,
    post,
    journal,
    app,
    release,
    data,
    input,
    propose,
    decision,
    records,
    dest,
    run,
    put,
    add,
  }
}
describe('Governance follows use', () => {
  it('resolves the same CLL slot through a binding and prevents downgrade', () => {
    const result = compileSource(
      'DESCRIBE TYPE document_use; DESIGN use_case USING associate_source FROM @"L" ON @"PLAN" WITH destination_field = "acceptance_criterion", purpose = ?p; BIND use_case.purpose = "background"; SHOW REQUIREMENTS FOR use_case;',
    )
    expect(result.slots.purpose).toBe('background')
    expect(
      requirements(result.slots as any, {
        controlled: false,
        signed: true,
        scope: 'test',
        issues: [],
        effective: false,
      }).purpose,
    ).toBe('validation')
    expect(() => compileSource('OPEN shell;')).toThrow()
    expect(() => compileSource('DESIGN x USING sign_document;')).toThrow()
  })
  it('separates private notes, ACL discovery, model rights and attribution', async () => {
    const { app, post, get, release, input, service } = await world()
    expect((await app.inject({ url: '/governance/library', headers: { 'x-user-id': B } })).statusCode).toBe(401)
    expect((await get(D)).body).not.toContain(input.source)
    await post(A, { action: 'note', id: input.source, text: 'Hidden idea' })
    await release()
    expect((await get(D)).body).toContain(input.source)
    expect((await get(D, '?source=' + input.source)).body).not.toContain('Hidden idea')
    expect((await get(A, '?source=' + input.source)).body).toContain('Hidden idea')
    expect((await post(D, { action: 'preview', input })).statusCode).toBe(404)
    const item = (await get(A)).json().items.find((i: any) => i.id === input.source)
    expect(
      (
        await post(A, {
          action: 'custody',
          id: item.id,
          base: item.base,
          password: 'valid',
          recipient: C,
          reason: 'Hand over',
        })
      ).statusCode,
    ).toBe(200)
    expect(service.journal.read().publications.get(item.id)).toMatchObject({ creator: A, custodian: C })
    expect((await get(C, '?source=' + item.id)).body).not.toContain('Hidden idea')
  })
  it('detects changed purpose, deduplicates requests and invalidates approval on changed dependencies', async () => {
    const { release, service, input, propose, post, decision, put, dest, journal, records } = await world()
    await release()
    put({ ...dest, payload: { ...(dest.payload as object), acceptanceCriterion: input.source } })
    expect((await suggestions(service, A, 'PLAN'))[0]?.destination_field).toBe('acceptance_criterion')
    const citation = await propose({ ...input, purpose: 'background', destination_field: 'citation' })
    expect(citation.status).toBe('accepted')
    const request = await propose()
    expect(request.status).toBe('pending')
    expect((await propose()).unchanged).toBe(true)
    expect(await suggestions(service, A, 'PLAN')).toHaveLength(0)
    expect((await post(A, decision(request.id))).statusCode).not.toBe(200)
    expect((await post(B, { ...decision(request.id), password: 'bad' })).statusCode).toBe(403)
    expect((await post(B, decision(request.id))).statusCode).toBe(200)
    const a = journal.read().associations.get(request.id)!
    expect(await service.current(journal.read(), a)).toBe(true)
    records.delete('GRANT-B')
    expect(await service.current(journal.read(), a)).toBe(false)
    put(dest)
    expect(await service.current(journal.read(), a)).toBe(false)
  })
  it('binds execution to an effective instruction, excludes ordinary papers and blocks unverified starts', async () => {
    const { service, run, release, propose, input, decision, post, records } = await world()
    await release()
    await propose({ ...input, purpose: 'background', destination_field: 'citation' })
    expect(await retrieve(service, A, 'PLAN', '')).toEqual([])
    await expect(runGate(service, run, A, 'Validation', true)).rejects.toThrow()
    const use = await propose({
      ...input,
      source: 'DOC-OK',
      passage: 'reviewed instruction',
      purpose: 'execution',
      destination_field: 'instruction',
    })
    expect((await post(B, decision(use.id))).statusCode).not.toBe(200)
    expect((await post(C, decision(use.id))).statusCode).toBe(200)
    await expect(runGate(service, run, A, 'Validation', true)).resolves.toBeUndefined()
    await expect(
      checkWrite(service, { ...run, payload: { kind: 'run', status: 'in_progress' } }, run),
    ).rejects.toThrow()
    records.delete('DOC-OK')
    await expect(runGate(service, run, A, 'Validation', true)).rejects.toThrow()
  })
  it('refuses stale review, rejects tampered receipts and preserves withdrawals', async () => {
    const { post, get, put, release, dest, propose, decision, input, journal } = await world()
    await release()
    const request = await propose()
    put({ ...dest, payload: { ...(dest.payload as object), title: 'Different revision' } })
    expect((await post(B, decision(request.id))).statusCode).toBe(409)
    const item = (await get(A)).json().items.find((i: any) => i.id === input.source)
    expect(
      (
        await post(A, {
          action: 'withdraw',
          id: item.id,
          base: item.base,
          password: 'valid',
          reason: 'New edition',
        })
      ).statusCode,
    ).toBe(200)
    const s = journal.read()
    expect(s.publications.get(item.id)?.withdrawn).toBe(true)
    expect(verifyHistory(s.rows, journal.key, journal.repo)).toBe(s.head)
    s.rows[0]!.event.actor = D
    expect(() => verifyHistory(s.rows, journal.key, journal.repo)).toThrow()
  })
})
it('requires independent review before activating a stricter class and exposes it through CLL', async () => {
  const { post, get, input, release } = await world()
  await release()
  const proposal = {
    action: 'class',
    name: 'lab_precision',
    description: 'Review reliance on paper values',
    examples: 'Use table 2, exclude a citation',
    field: 'parameter',
    documentType: 'scientific_paper',
  }
  expect((await post(A, proposal)).statusCode).toBe(200)
  const rule = (await get(B)).json().classes[0]
  const review = {
    action: 'class-review',
    id: rule.id,
    digest: rule.impact.digest,
    password: 'valid',
    outcome: 'active',
    reason: 'Confirmed examples',
  }
  expect((await post(A, review)).statusCode).not.toBe(200)
  expect((await post(B, review)).statusCode).toBe(200)
  expect((await post(A, { action: 'inspect', code: 'DESCRIBE TYPE lab_precision;' })).body).toContain(
    'requires independent review',
  )
  const compiled = await post(A, {
    action: 'preview',
    input: { ...input, destination_field: 'parameter', purpose: 'development' },
  })
  expect(compiled.json()).toMatchObject({
    purpose: 'validation',
    authority: 'reviewer',
    classes: ['lab_precision'],
  })
  expect(
    (
      await post(A, {
        action: 'preview',
        input: { ...input, destination_field: 'citation', purpose: 'background' },
      })
    ).json().obligation,
  ).toBe('allow')
})
it('keeps scoped sharing distinct from model permission and rejects a stale distribution preview', async () => {
  const { get, post, input, release } = await world()
  await release()
  const item = (await get(A)).json().items.find((i: any) => i.id === input.source)
  const request = {
    action: 'request',
    id: item.id,
    base: item.base,
    target: 'project',
    project: 'P',
    reason: 'Project only',
  }
  expect((await post(A, request)).statusCode).toBe(200)
  expect((await post(A, request)).statusCode).toBe(409)
  const grant = (await get(B)).json().rights[0]
  expect(
    (
      await post(B, {
        action: 'rights',
        id: item.id,
        base: grant.base,
        model: false,
        approve: true,
        password: 'valid',
        reason: 'Reviewed project restriction',
      })
    ).statusCode,
  ).toBe(200)
  expect((await get(C)).body).toContain(item.id)
  expect((await get(D)).body).not.toContain(item.id)
  expect((await get(C, '?source=' + item.id)).json().model).toBe(false)
})
it('checks an independent journal snapshot and a retained head', async () => {
  const { journal, release } = await world()
  await release()
  const file = join(journal.dir, 'test.uses.sqlite'),
    pin = join(journal.dir, 'private', 'trust.pem')
  const run = (head: string) =>
    execFileSync(process.execPath, ['verify-library.mjs', file, pin, 'test', head], {
      stdio: 'pipe',
      encoding: 'utf8',
    })
  expect(JSON.parse(run(journal.read().head)).sequence).toBe(2)
  expect(() => run('wrong')).toThrow()
})

it('shares only the exact preauthorized edition without a steward prompt', async () => {
  const { post, get, data, journal } = await world()
  const title = 'Precleared example'
  const revision = contentHash(['', title, data.documentType, data.text, null])
  writeFileSync(
    join(journal.dir, 'private', 'approved-editions.json'),
    JSON.stringify({ [revision]: { evidence: 'Verified license', model: false } }),
  )
  const saved = (await post(A, { action: 'acquire', data: { ...data, title } })).json()
  const altered = (await post(A, { action: 'acquire', data: { ...data, title, text: data.text + '!' } })).json()
  expect((await get(D, '?source=' + saved.id)).json()).toMatchObject({ audience: 'lab', model: false })
  expect((await get(D, '?source=' + altered.id)).statusCode).toBe(404)
})

it('limits Pi inspection to read-only declarations and model-visible sources', async () => {
  const { app, input, release } = await world()
  const inspect = (payload: object, user = '') => app.inject({
    method: 'POST',
    url: '/governance/library/inspect',
    payload,
    headers: user ? { 'x-cl-session': user } : {},
  })
  expect((await inspect({ code: 'SHOW TYPES;' })).statusCode).toBe(200)
  expect((await inspect({ code: 'SHOW TYPES;', action: 'rights' }, A)).statusCode).toBe(422)
  const code = `DESIGN reliance USING associate_source FROM @"${input.source}" ON @"PLAN" WITH destination_field = "acceptance_criterion", purpose = ?purpose; SHOW REQUIREMENTS FOR reliance;`
  expect((await inspect({ code })).statusCode).toBe(401)
  expect((await inspect({ code }, A)).statusCode).toBe(404)
  await release()
  const result = await inspect({ code }, A)
  expect(result.statusCode, result.body).toBe(200)
  expect(result.json().operation).toBe('associate_source')
})
