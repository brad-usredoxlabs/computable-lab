import { afterEach, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, chmodSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createEmbeddedGitRepoAdapter } from '../repo/EmbeddedGitRepoAdapter.js'
import { createRecordStore } from '../store/RecordStoreImpl.js'
import { LifecycleEngine, loadLifecyclesFromDir } from '../lifecycle/index.js'
import { governed, Boundary } from './Boundary.js'
import { Ledger } from './Ledger.js'
import { RecordRevisionService, object } from '../revisions/RecordRevisionService.js'
const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})
const node = (...args: string[]) => execFileSync(process.execPath, args, { stdio: 'pipe', encoding: 'utf8' })
async function setup() {
  const root = mkdtempSync(join(tmpdir(), 'qms-'))
  dirs.push(root)
  const home = join(root, 'private'),
    roles = join(root, 'roles.json')
  const roster = { 'USR-A': ['author'], 'USR-B': ['reviewer'], 'USR-C': ['approver'] }
  writeFileSync(roles, JSON.stringify(roster))
  node('qms-init.mjs', home, roles)
  const repo = createEmbeddedGitRepoAdapter({
    repoId: 'fixture',
    dataDir: root,
    branch: 'main',
    recordsDir: 'records',
  })
  await repo.initialize()
  chmodSync(repo.bareRepoPath, 0o700)
  node('qms-install-hook.mjs', repo.bareRepoPath, home, 'fixture')
  const ledger = new Ledger(home, 'fixture')
  const store = createRecordStore(
    repo,
    { hasSchema: () => true, validate: () => ({ valid: true }) } as any,
    { lint: () => ({ valid: true }) } as any,
    { baseDir: 'records' },
  )
  const engine = new LifecycleEngine()
  loadLifecyclesFromDir(resolve('../schema/core/lifecycles'), engine)
  const auth = { resolveEffectivePolicy: vi.fn(async () => ({})), canAccess: vi.fn(async () => true) }
  const boundary = new Boundary(ledger, {
    repo,
    engine,
    store,
    reauthenticate: async (_, password) => password === 'test',
    auth: auth as any,
    sessions: { resolve: async (t: string) => t } as any,
    policy: () => ({ id: 'fixture' }),
    schemaFile: resolve('../schema/lab/controlled-document.schema.yaml'),
  })
  store.setBoundary(boundary)
  for (const [userId, roles] of Object.entries(roster)) {
    for (const payload of [
      { kind: 'user', recordId: userId, status: 'active' },
      { kind: 'role-grant', recordId: 'GRANT-' + userId, userId, roles },
    ]) {
      const result = await store.create({ envelope: { recordId: payload.recordId, schemaId: 'fixture', payload } })
      expect(result.error).toBeUndefined()
    }
  }
  const id = 'DOC-1',
    schemaId = 'https://computable-lab.com/schema/computable-lab/controlled-document.schema.yaml'
  const envelope = {
    recordId: id,
    schemaId,
    payload: {
      kind: 'controlled-document',
      id,
      title: 'Spec',
      createdBy: 'USR-A',
      lifecycleId: 'document-controlled-signing',
      state: 'draft',
    },
  }
  const request = (actor: string) => ({ body: { password: 'test' }, headers: { 'x-cl-session': actor } }) as any
  const create = () =>
    governed(request('USR-A'), 'USR-A', id, 'save', undefined, [], () => store.create({ envelope }))
  async function move(actor: string, state: string, refs: string[] = []) {
    const before = (await store.get(id))!.payload
    return governed(request(actor), actor, id, 'save', before, refs, () =>
      store.update({ envelope: { ...envelope, payload: { ...object(before), state } } }),
    )
  }
  async function sign(actor: string, targetState: string) {
    const source = (await store.get(id))!
    const revision = await governed(request(actor), actor, id, 'snapshot', source.payload, [], () =>
      new RecordRevisionService(store).capture(source, actor, 'signature'),
    )
    const ref = 'SIG-' + actor
    const payload = {
      recordId: ref,
      kind: 'signature',
      signedBy: actor,
      action: targetState === 'effective' ? 'released_effective' : 'approved',
      subject: {
        recordId: id,
        targetState,
        contentHash: revision.payload.contentHash,
        revisionRef: { id: revision.recordId },
      },
    }
    const result = await governed(request(actor), actor, id, 'sign', source.payload, [], () =>
      store.create({ envelope: { recordId: ref, schemaId: 'fixture', payload } }),
    )
    expect(result.error).toBeUndefined()
    return ref
  }
  return { home, root, repo, ledger, store, auth, id, envelope, create, move, sign }
}
it('refuses bypass, spoofing, missing ACL, deletion and approval without evidence', async () => {
  const { store, auth, id, envelope, create, move, ledger } = await setup()
  expect((await store.create({ envelope, skipValidation: true })).success).toBe(false)
  expect(
    (
      await governed({ headers: { 'x-user-id': 'USR-A' } } as any, 'USR-A', id, 'save', null, [], () =>
        store.create({ envelope }),
      )
    ).success,
  ).toBe(false)
  expect(ledger.entries()).toHaveLength(0)
  expect((await create()).error).toBeUndefined()
  expect((await store.delete({ recordId: id })).success).toBe(false)
  expect(
    (
      await store.update({
        viaLifecycleApi: true,
        envelope: { ...envelope, payload: { ...envelope.payload, state: 'effective' } },
      })
    ).success,
  ).toBe(false)
  auth.resolveEffectivePolicy.mockResolvedValueOnce(null as any)
  expect((await move('USR-A', 'in_review')).success).toBe(false)
  expect((await move('USR-B', 'in_review')).success).toBe(false)
  expect((await move('USR-A', 'in_review')).error).toBeUndefined()
  expect((await move('USR-B', 'approved')).success).toBe(false)
  expect(ledger.export().receipts).toHaveLength(4)
  const other = { ...envelope, recordId: 'DOC-2', payload: { ...envelope.payload, id: 'DOC-2' } }
  expect((await store.create({ envelope: other })).success).toBe(false)
  const conflicting = {
    ...ledger.head(id)!.event.evidence,
    id: 'DOC-2',
    path: 'records/controlled-document/DOC-2.yaml',
    previousOutput: null,
    state: 'effective',
  }
  ledger.append('prepare', conflicting)
  expect(() =>
    ledger.append('prepare', { ...conflicting, id: 'DOC-3', path: 'records/controlled-document/DOC-3.yaml' }),
  ).toThrow(/family release/)
}, 120000)
it('quarantines a manual merge, rejects its push, verifies independent evidence and detects rollback', async () => {
  const { home, root, repo, store, ledger, id, create, move, sign } = await setup()
  expect((await create()).error).toBeUndefined()
  const path = ledger.head(id)!.event.evidence.path
  const file = join(repo.worktreePath, path),
    draft = (await repo.getFile(path))!.content
  expect((await move('USR-A', 'in_review')).error).toBeUndefined()
  const review = await sign('USR-B', 'approved')
  expect((await move('USR-B', 'approved', [review])).error).toBeUndefined()
  expect((await move('USR-C', 'effective', [review])).success).toBe(false)
  const release = await sign('USR-C', 'effective')
  expect((await move('USR-C', 'effective', [release])).error).toBeUndefined()
  expect(ledger.head(id)?.event.gitCommit).toMatch(/^[a-f0-9]{40,64}$/)
  const reopened = new Ledger(home, 'fixture')
  expect(reopened.head(id)?.event.evidence.state).toBe('effective')
  const packet = ledger.export(),
    json = join(root, 'packet.json')
  writeFileSync(json, JSON.stringify(packet))
  const verify = () => node('qms-verify.mjs', 'export', json, join(home, 'trust.pem'), 'fixture')
  expect(JSON.parse(verify()).sequence).toBe(16)
  writeFileSync(json, JSON.stringify(packet).replace('Spec', 'Tamper'))
  expect(verify).toThrow()
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: repo.worktreePath, stdio: 'pipe', encoding: 'utf8' })
  git('config','user.name','Test')
  git('config','user.email','test@example.invalid')
  git('fetch','origin','main')
  git('checkout','-B','main','origin/main')
  git('checkout', '-b', 'manual')
  writeFileSync(file, readFileSync(file, 'utf8').replace('Spec', 'Rewritten'))
  git('commit', '-am', 'manual change')
  expect(() => git('push', 'origin', 'manual:main')).toThrow(/Unattested document change/)
  git('checkout', 'main')
  git('merge', '--no-ff', 'manual', '-m', 'merge')
  expect(await repo.getVerifiedCommit(path)).toBeTruthy()
  expect(() => git('push', 'origin', 'main')).toThrow(/single linear commit/)
  // The compatibility worktree is no longer authoritative. Simulate a
  // privileged out-of-band replacement of the bare reference as well.
  expect(await store.get(id)).toBeTruthy()
  git('--git-dir='+repo.bareRepoPath,'fetch',repo.worktreePath,'main')
  git('--git-dir='+repo.bareRepoPath,'update-ref','refs/heads/main',git('rev-parse','HEAD').trim())
  expect(await store.get(id)).toBeNull()
  expect(await store.getByPath(path)).toBeNull()
  expect(await store.list({ kind: 'controlled-document' })).toHaveLength(0)
  writeFileSync(file, draft)
  expect(await store.get(id)).toBeNull()
  expect((await store.delete({ recordId: id })).success).toBe(false)
}, 120000)
it('blocks preparation failure and quarantines a failed final audit', async () => {
  const { ledger, store, id, create, repo } = await setup()
  const append = ledger.append.bind(ledger)
  const spy = vi.spyOn(ledger, 'append').mockImplementationOnce(() => {
    throw Error('disk full')
  })
  expect((await create()).success).toBe(false)
  expect(await store.exists(id)).toBe(false)
  spy.mockImplementation((phase, ...args) => {
    if (phase === 'commit') throw Error('disk full')
    return append(phase, ...args)
  })
  expect((await create()).success).toBe(false)
  expect(await repo.fileExists(ledger.head(id)!.event.evidence.path)).toBe(true)
  expect(await store.get(id)).toBeNull()
  expect((await create()).success).toBe(false)
}, 120000)
