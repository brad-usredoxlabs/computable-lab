import { AsyncLocalStorage } from 'node:async_hooks'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { FastifyRequest } from 'fastify'
import type { RecordEnvelope, RecordStore } from '../store/types.js'
import type { RepoAdapter, FileOperationResult } from '../repo/types.js'
import type { SessionStore } from '../security/SessionStore.js'
import type { AuthorizationService } from '../security/AuthorizationService.js'
import { RoleResolver } from '../security/RoleResolver.js'
import type { LifecycleEngine } from '../lifecycle/LifecycleEngine.js'
import { checkLifecycleTransition } from '../lifecycle/lifecycleMiddleware.js'
import {
  contentHash,
  controlledContent,
  object,
  RecordRevisionService,
} from '../revisions/RecordRevisionService.js'
import { parseRecord, serializeRecord } from '../store/RecordParser.js'
import { Ledger, digest, type Evidence } from './Ledger.js'

const lifecycle = 'document-controlled-signing'
const schema = 'https://computable-lab.com/schema/computable-lab/controlled-document.schema.yaml'
const scope = new AsyncLocalStorage<{
  request: FastifyRequest
  actor: string | null
  id: string
  operation: 'save' | 'sign' | 'snapshot' | 'copy'
  before: unknown
  refs: string[]
}>()
export function governed<T>(
  request: FastifyRequest,
  actor: string | null,
  id: string,
  operation: 'save' | 'sign' | 'snapshot' | 'copy',
  before: unknown,
  refs: string[],
  write: () => Promise<T>,
) {
  return scope.run({ request, actor, id, operation, before, refs }, write)
}
const doc = (id: unknown) => typeof id === 'string' && id.startsWith('DOC-')
export function controlled(r: RecordEnvelope) {
  const p = object(r.payload)
  return (
    doc(r.recordId) ||
    p.kind === 'controlled-document' ||
    p.lifecycleId === lifecycle ||
    r.schemaId === schema ||
    (p.kind === 'signature' && doc(object(p.subject).recordId)) ||
    (p.kind === 'record-revision' && doc(p.sourceRecordId))
  )
}
type Dependencies = {
  store: RecordStore
  repo: RepoAdapter
  sessions: SessionStore
  reauthenticate: (actor: string, password: string) => Promise<boolean>
  auth: AuthorizationService
  engine: LifecycleEngine
  policy: () => unknown
  schemaFile: string
}
function requireThat(ok: unknown, message: string): asserts ok {
  if (!ok) throw Error(message)
}
export class Boundary {
  private build
  readonly #journal: Ledger | undefined
  canInspect(id: string) {
    return !this.#journal || this.#journal.roster[id]?.includes('auditor') === true
  }
  exportEvidence() {
    return structuredClone(this.#journal?.export())
  }
  constructor(
    ledger: Ledger | undefined,
    private deps: Dependencies,
  ) {
    this.#journal = ledger
    const ext = import.meta.url.endsWith('.ts') ? 'ts' : 'js'
    this.build = {
      format: 'computable-lab/yaml-v2',
      node: process.version,
      yaml: createRequire(import.meta.url)('yaml/package.json').version,
      modules: Object.fromEntries(
        ['../store/RecordParser', '../revisions/RecordRevisionService', './Boundary', './Ledger'].map((name) => [
          name,
          digest(readFileSync(new URL(name + '.' + ext, import.meta.url))),
        ]),
      ),
      schema: ledger ? digest(readFileSync(deps.schemaFile)) : null,
    }
  }
  protected(r: RecordEnvelope, path: string) {
    return controlled(r) || path.includes('/controlled-document/') || !!this.#journal?.tracked(r.recordId, path)
  }
  allows(r: RecordEnvelope, path: string, content: string) {
    if (!this.protected(r, path)) return true
    const head = this.#journal?.head(r.recordId)?.event
    return head?.phase === 'commit' && head.evidence.path === path && head.evidence.sha256 === digest(content)
  }
  async persist(
    record: RecordEnvelope,
    path: string,
    output: string,
    old: string | undefined,
    reason: string,
    skip: boolean,
    write: () => Promise<FileOperationResult>,
    defer?: (path:string, output:string, prepare:()=>void, commit:(sha:string)=>void)=>void,
  ): Promise<FileOperationResult> {
    const previous = old === undefined ? undefined : parseRecord(old, path).envelope
    if (!this.protected(record, path) && !(previous && this.protected(previous, path))) return write()
    try {
      const ledger = this.#journal,
        ctx = scope.getStore(),
        id = record.recordId
      requireThat(ledger, 'Controlled publication is unprovisioned')
      requireThat(ctx && !skip, 'Use the verified document workflow with validation enabled')
      const { sessions, store, auth, engine } = this.deps
      const token = ctx.request.headers['x-cl-session'],
        actor = ctx.actor
      requireThat(
        actor && typeof token === 'string' && token.length > 0 && (await sessions.resolve(token)) === actor,
        'Verified session required',
      )
      const user = object((await store.get(actor))?.payload)
      requireThat(user.kind === 'user' && user.status === 'active', 'Inactive actor')
      if (old !== undefined)
        requireThat(
          previous &&
            previous.recordId === id &&
            previous.schemaId === record.schemaId &&
            this.allows(previous, path, old) &&
            contentHash(previous.payload) === contentHash(ctx.before),
          'Stale or unverified source',
        )
      const saved = parseRecord(output, path).envelope
      requireThat(
        saved && saved.recordId === id && serializeRecord(saved) === output,
        'Output does not round trip',
      )
      const p = object(saved.payload),
        prior = object(previous?.payload)
      const policy = this.deps.policy(),
        spec = engine.specFor(lifecycle)
      requireThat(spec && policy, 'Missing lifecycle or policy')
      const roles = await new RoleResolver(store).rolesFor(actor, lifecycle)
      const permit = (role: string) =>
        requireThat(
          roles.includes(role) && ledger.roster[actor]?.includes(role),
          'Independent authority required for ' + role,
        )
      const access = async (r: RecordEnvelope, action: 'read' | 'write') =>
        requireThat(
          (await auth.resolveEffectivePolicy(r)) && (await auth.canAccess(actor, action, r)),
          'Explicit document access required',
        )
      const evidence: Evidence = {
        id,
        path,
        actor,
        role: 'author',
        action: ctx.operation,
        reason,
        input: JSON.stringify({ schemaId: record.schemaId, recordId: id, payload: record.payload }),
        output,
        sha256: digest(output),
        previousOutput: old === undefined ? null : digest(old),
        build: this.build,
        policy: { bundle: policy, lifecycle: spec, roster: contentHash(ledger.roster) },
        signatures: [],
      }
      if (p.kind === 'signature' || p.kind === 'record-revision') {
        const signing = p.kind === 'signature',
          sub = object(p.subject),
          sourceId = String(signing ? sub.recordId : p.sourceRecordId)
        requireThat(
          !previous && doc(sourceId) && ctx.id === sourceId && ctx.operation === (signing ? 'sign' : 'snapshot'),
          'Unauthorized evidence writer',
        )
        const source = await store.get(sourceId)
        requireThat(source && contentHash(source.payload) === contentHash(ctx.before), 'Stale evidence subject')
        await access(source, 'read')
        const state = object(source.payload).state
        evidence.subjectHead = contentHash(ledger.head(sourceId))
        if (signing) {
          const password = object(ctx.request.body).password
          requireThat(
            typeof password === 'string' && (await this.deps.reauthenticate(actor, password)),
            'Fresh password verification required',
          )
          const target = state === 'in_review' ? 'approved' : state === 'approved' ? 'effective' : null
          requireThat(
            target &&
              sub.targetState === target &&
              p.action === (target === 'effective' ? 'released_effective' : 'approved') &&
              p.signedBy === actor &&
              sub.contentHash === contentHash(source.payload) &&
              (!sub.lifecycleId || sub.lifecycleId === lifecycle),
            'Signature requires exact review or release target',
          )
          requireThat(
            actor !== object(source.payload).createdBy &&
              (target !== 'effective' || ledger.head(sourceId)?.event.evidence.actor !== actor),
            'Author, reviewer and releaser must differ',
          )
          const revision = await new RecordRevisionService(store).read(
            { id: String(object(sub.revisionRef).id) },
            sourceId,
          )
          requireThat(
            revision.payload.contentHash === sub.contentHash && revision.payload.purpose === 'signature',
            'Invalid signature revision',
          )
          evidence.role = target === 'approved' ? 'reviewer' : 'approver'
          permit(evidence.role)
          evidence.action = 'sign-' + target
        } else {
          requireThat(
            p.createdBy === actor &&
              contentHash(p.snapshot) === contentHash(source.payload) &&
              p.contentHash === contentHash(source.payload),
            'Invalid revision',
          )
          evidence.role = 'reader'
        }
      } else {
        requireThat(
          ctx.id === id &&
            doc(id) &&
            p.id === id &&
            record.schemaId === schema &&
            p.kind === 'controlled-document' &&
            p.lifecycleId === lifecycle,
          'Controlled identity cannot change',
        )
        evidence.state = String(p.state)
        evidence.family = ledger.head(id)?.event.evidence.family ?? id
        if (!previous) {
          requireThat(
            p.state === 'draft' && p.createdBy === actor && (ctx.operation === 'copy' || ctx.operation === 'save'),
            'Start with an attributed draft',
          )
          if (p.derivedFromRevisionRef || ctx.operation === 'copy') {
            requireThat(ctx.operation === 'copy', 'Use draft copy for lineage')
            const rev = await new RecordRevisionService(store).read({
              id: String(object(p.derivedFromRevisionRef).id),
            })
            const source = await store.get(rev.payload.sourceRecordId)
            requireThat(
              source &&
                doc(source.recordId) &&
                rev.payload.contentHash === contentHash(source.payload) &&
                rev.payload.purpose === 'derivation',
              'Invalid lineage',
            )
            await access(source, 'write')
            evidence.family = ledger.head(source.recordId)?.event.evidence.family ?? source.recordId
          }
        } else {
          await access(previous, 'write')
          requireThat(
            ctx.operation === 'save' &&
              p.createdBy === prior.createdBy &&
              p.createdAt === prior.createdAt &&
              contentHash(p.derivedFromRevisionRef) === contentHash(prior.derivedFromRevisionRef),
            'Document lineage is immutable',
          )
          if (prior.state === p.state) requireThat(p.state === 'draft', 'Return to draft before editing')
          else {
            requireThat(
              controlledContent(prior) === controlledContent(p),
              'Save changes separately before transition',
            )
            const transition = spec.transitions.find(
              (t) => [t.from].flat().includes(String(prior.state)) && t.to === p.state,
            )
            requireThat(transition, 'Unknown transition')
            evidence.role = transition.role
            evidence.action = String(prior.state) + ' → ' + String(p.state)
            const signatures = []
            if (p.state === 'approved' || p.state === 'effective') {
              requireThat(ctx.refs.length === 1 && actor !== prior.createdBy, 'One independent signature required')
              const ref = ctx.refs[0]!,
                sig = object((await store.get(ref))?.payload),
                sub = object(sig.subject)
              const proof = ledger.head(ref)?.event.evidence
              requireThat(
                sig.kind === 'signature' &&
                  sig.signedBy === actor &&
                  sub.recordId === id &&
                  sub.targetState === p.state &&
                  sub.contentHash === contentHash(prior) &&
                  proof?.subjectHead === contentHash(ledger.head(id)) &&
                  proof?.action === 'sign-' + p.state,
                'Signature does not cover this publication',
              )
              if (p.state === 'effective')
                requireThat(ledger.head(id)?.event.evidence.actor !== actor, 'Reviewer and releaser must differ')
              signatures.push({ id: ref, action: String(sig.action), subjectRecordId: id, signedBy: actor })
              evidence.signatures = [ref]
            }
            const result = checkLifecycleTransition(engine, {
              previousPayload: prior,
              nextPayload: p,
              actorId: actor,
              actorRoles: roles,
              enforceTransitionRoles: true,
              presentedSignatures: signatures,
            })
            requireThat(result.allowed && result.transition, result.error ?? 'Invalid transition')
          }
        }
        permit(evidence.role)
      }
      if (defer) {
        const staged = await write()
        if (staged.success) defer(path, output, () => ledger.append('prepare', evidence), sha => ledger.append('commit', evidence, sha))
        return staged
      }
      ledger.append('prepare', evidence)
      const result = await write()
      requireThat(
        result.success && (await this.deps.repo.getFile(path))?.content === output,
        'Write unconfirmed. Inspect pending publication',
      )
      const commit = await this.deps.repo.getVerifiedCommit?.(path)
      requireThat(
        !this.deps.repo.getVerifiedCommit || commit,
        'Git association missing. Inspect pending publication',
      )
      ledger.append('commit', evidence, commit ?? null)
      return result
    } catch (e) {
      return {
        success: false,
        error: 'QMS_INTEGRITY: ' + (e instanceof Error ? e.message : 'Publication refused'),
      }
    }
  }
}
