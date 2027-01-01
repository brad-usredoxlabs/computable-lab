import { afterEach, describe, it, expect } from 'vitest'
import Fastify from 'fastify'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AuthorizationService } from '../security/AuthorizationService.js'
import { hashPassword } from '../security/CredentialStore.js'
import { PolicyBundleService } from '../policy/PolicyBundleService.js'
import { memoryStore } from '../revisions/testStore.js'
import type { AppContext } from '../server.js'
import { PolicyBook, activeRules } from './PolicyBook.js'
import { registerGovernance } from './Workspace.js'
import { resolveRunPolicy } from './RunPolicy.js'
import type { Rule } from './WorkspaceTypes.js'

const clean: Array<() => Promise<unknown>> = []
afterEach(async () => {
  while (clean.length) await clean.pop()!()
})
const rule: Rule = {
  type: 'sharing',
  project: '*',
  kind: 'run',
  target: 'user',
  principal: 'PI',
  mode: 'required',
}
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'policy-test-'))
  const book = new PolicyBook(dir)
  const { store, put } = memoryStore()
  function add(kind: string, recordId: string, fields: Record<string, unknown> = {}) {
    return put({ recordId, schemaId: kind, payload: { kind, recordId, ...fields } })
  }
  for (const u of ['QA', 'SECOND', 'PI', 'AUTHOR']) add('user', u, { status: 'active' })
  for (const u of ['QA', 'SECOND']) add('role-grant', 'GRANT-' + u, { userId: u, roles: ['admin'] })
  const auth = new AuthorizationService(store, undefined, book)
  const run = add('run', 'RUN-A', { title: 'Read protected', projectIds: ['P', 'Q'] })
  await auth.ensureOwnerPolicy(run, 'AUTHOR')
  const verifier = hashPassword('review-password')
  const ctx = {
    store,
    authorizationService: auth,
    localIdentityService: {
      resolveRequestUser: async (req: any) => ({ userId: req.headers['x-cl-session'] || 'QA' }),
    },
    sessionStore: { resolve: async (token: string) => token },
    credentialStore: { getVerifier: async () => verifier },
    lifecycleEngine: { contentLockedStates: () => undefined },
    policyBundleService: new PolicyBundleService(),
  } as unknown as AppContext
  const app = Fastify()
  registerGovernance(app, ctx)
  clean.push(async () => {
    await app.close()
    await rm(dir, { recursive: true, force: true })
  })
  function post(path: string, body: object, user = 'QA') {
    return app.inject({
      method: 'POST',
      url: '/governance/' + path,
      payload: body,
      headers: user ? { 'x-cl-session': user } : {},
    })
  }
  async function propose(change: Rule = rule) {
    const input = { base: 0, rule: change, reason: 'Review' }
    const preview = await post('preview', input)
    expect(preview.statusCode).toBe(200)
    const result = await post('propose', { ...input, fingerprint: preview.json().impact.fingerprint })
    expect(result.statusCode).toBe(200)
    return { id: result.json().id, reason: 'Checked', outcome: 'released', password: 'review-password' }
  }
  return { ctx, post, propose, app, book, add, auth, run }
}
describe('Quality workspace', () => {
  it('previews only for a verified admin and hides unreadable resources from lists and direct lookups', async () => {
    const { post, app } = await setup()
    for (const user of ['', 'PI']) expect((await post('preview', { rule, base: 0 }, user)).statusCode).toBe(403)
    for (const query of ['', '?id=RUN-A']) {
      const result = await app.inject({ url: '/governance' + query, headers: { 'x-cl-session': 'PI' } })
      expect(result.body).not.toContain('Read protected')
      expect(result.statusCode).toBe(query ? 404 : 200)
    }
  })
  it('requires reauthentication, independence and single publication, then grants read only', async () => {
    const { post, propose, book, auth, run } = await setup()
    const decision = await propose()
    expect(await auth.canAccess('PI', 'read', run)).toBe(false)
    expect((await post('review', decision)).statusCode).toBe(403)
    expect((await post('review', { ...decision, password: 'bad' }, 'SECOND')).statusCode).toBe(403)
    const results = await Promise.all([post('review', decision, 'SECOND'), post('review', decision, 'SECOND')])
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409])
    expect(activeRules(await book.read())).toEqual([rule])
    expect(await auth.canAccess('PI', 'read', run)).toBe(true)
    expect(await auth.canAccess('PI', 'write', run)).toBe(false)
    expect(await auth.canAccess('PI', 'admin', run)).toBe(false)
  })
  it('detects changed impact before release and supports rejection', async () => {
    const { post, propose, book, add } = await setup()
    const decision = await propose()
    add('run', 'RUN-B')
    expect((await post('review', decision, 'SECOND')).statusCode).toBe(409)
    expect((await post('review', { ...decision, outcome: 'rejected' }, 'SECOND')).statusCode).toBe(200)
    expect(activeRules(await book.read())).toEqual([])
  })
  it('stamps an editable default only on new records in the selected project', async () => {
    const { post, propose, auth, run, add } = await setup()
    add('study', 'Q')
    const decision = await propose({ ...rule, project: 'Q', mode: 'default' })
    expect((await post('review', decision, 'SECOND')).statusCode).toBe(200)
    expect(await auth.canAccess('PI', 'read', run)).toBe(false)
    for (const id of ['Q', 'OTHER']) {
      const r = add('run', 'RUN-' + id, { projectIds: ['P', id] })
      await auth.ensureOwnerPolicy(r, 'AUTHOR')
      expect(await auth.canAccess('PI', 'read', r)).toBe(id === 'Q')
    }
  })
  it('combines the baseline, project and intended-use controls without accepting a downgraded purpose', async () => {
    const { ctx, run } = await setup()
    const controls: Rule[] = [
      { type: 'control', project: '*', purpose: '*', bundle: 'LAB' },
      { type: 'control', project: 'Q', purpose: 'Validation', bundle: 'VALIDATION' },
    ]
    expect(() => resolveRunPolicy(ctx, run, controls)).toThrow('intended use')
    expect(resolveRunPolicy(ctx, run, controls, 'Validation')).toMatchObject({
      bundles: ['POL-SANDBOX', 'LAB', 'VALIDATION'],
      requiresPlan: true,
    })
    expect(() =>
      resolveRunPolicy(ctx, { ...run, payload: { intendedUse: 'Validation' } }, controls, 'Exploration'),
    ).toThrow('saved')
  })
})
