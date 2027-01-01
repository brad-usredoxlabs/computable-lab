import { rules, matches } from './Classes.js'
import type { AppContext } from '../../server.js'
import { contentHash, object, controlledContent } from '../../revisions/RecordRevisionService.js'
import { RoleResolver } from '../../security/RoleResolver.js'
import { policy, catalogHash, requirements, type Use } from './Compiler.js'
import { source, readable, missing, projectAccess, publicFields } from './Sources.js'
import type { Association, Snapshot, UseJournal } from './Journal.js'
import { problem, projectIds } from '../PolicyBook.js'

export class Reliance {
  constructor(
    readonly ctx: AppContext,
    readonly journal: UseJournal,
  ) {}
  async eligible(actor: string, role: string) {
    const account = object((await this.ctx.store.get(actor))?.payload)
    if (account.status !== 'active' || account.kind !== 'user' || !this.journal.authorities[actor]?.includes(role))
      return false
    if (role === 'auditor')
      return (await this.ctx.store.list({ kind: 'role-grant' })).some((record) => {
        const grant = object(record.payload)
        return (
          grant.userId === actor &&
          !grant.lifecycleId &&
          Array.isArray(grant.roles) &&
          grant.roles.includes('admin')
        )
      })
    const roles = await new RoleResolver(this.ctx.store).rolesFor(actor, 'document-controlled-signing')
    return roles.includes(role)
  }
  async compile(s: Snapshot, actor: string, input: Use, write = true) {
    const account = object((await this.ctx.store.get(actor))?.payload)
    if (account.status !== 'active' || account.kind !== 'user') missing()
    const doc = await source(this.ctx, s, actor, input.source)
    const dest = await readable(this.ctx, actor, input.destination, write ? 'write' : 'read')
    if (!dest || !policy.destinations.includes(String(object(dest.payload).kind))) missing()
    const p = object(dest.payload)
    const projects = projectIds(dest)
    const project = input.project ?? projects[0]
    if (project && (!projects.includes(project) || !(await projectAccess(this.ctx, actor, project)))) missing()
    if (projects.length > 1 && !input.project) throw problem('Choose which project this use is for.', 422)
    const bundle = this.ctx.appConfig?.lab?.policyBundleId ?? 'POL-SANDBOX'
    const version = (await this.ctx.authorizationService.book?.read())?.version ?? 0
    const issues: string[] = []
    if (!this.ctx.policyBundleService.getBundle(bundle)) issues.push('The effective policy is unavailable.')
    if (doc.withdrawn) issues.push('This edition was withdrawn. Choose a replacement.')
    if (input.passage && !doc.text.includes(input.passage))
      issues.push('The quoted passage is absent from this edition.')
    if (dest.recordId === doc.id) issues.push('A document cannot authorize itself.')
    const controlled = bundle === 'POL-REGULATED' || policy.controlledUses.includes(String(p.intendedUse))
    const scope = [project, input.instrument].filter(Boolean).join(' · ') || 'This record only'
    const applied = rules(s).filter(
      (r) => r.status === 'active' && matches(r, doc.documentType, input.destination_field),
    )
    const decision = requirements(input, {
      reviewRequired: !!applied.length,
      controlled,
      effective: !!doc.effective,
      scope,
      issues,
      signed: !!this.journal.key,
    })
    const acl = await this.ctx.authorizationService.resolveEffectivePolicy(dest)
    const policyHash = contentHash({
      catalogHash,
      ...(applied.length ? { applied } : {}),
      bundle,
      version,
      acl,
      sourceAccess: doc.native
        ? await this.ctx.authorizationService.resolveEffectivePolicy((await this.ctx.store.get(doc.id))!)
        : [doc.audience, doc.project, doc.model, doc.custodian, doc.rights],
    })
    const destinationHash = contentHash(p.kind === 'controlled-document' ? controlledContent(p) : p)
    const pins = {
      input,
      sourceHash: doc.revision,
      destinationHash,
      scope,
      policyHash,
      purpose: decision.purpose,
      authority: decision.authority,
    }
    const id = contentHash(pins)
    const last = s.associations.get(id)
    return {
      ...decision,
      ...pins,
      id,
      classes: applied.map((r) => r.name),
      source: publicFields(doc),
      target: String(p.title ?? dest.recordId),
      creator: String(p.createdBy ?? acl?.ownerUserId ?? ''),
      status: last?.status ?? 'new',
      previous: [...s.associations.values()]
        .filter(
          (a) =>
            a.input.source === input.source &&
            a.input.destination === input.destination &&
            a.status === 'accepted',
        )
        .map((a) => a.purpose),
    }
  }
  async associate(s: Snapshot, actor: string, input: Use, id: string, reason: string) {
    const plan = await this.compile(s, actor, input)
    if (plan.id !== id || ['prohibited', 'clarify'].includes(plan.obligation))
      throw problem('Recheck this use and resolve the outstanding questions.')
    const prior = s.associations.get(id)
    if (prior && ['pending', 'accepted'].includes(prior.status)) {
      if (prior.status === 'pending' || (await this.current(s, prior)))
        return { id, status: prior.status, unchanged: true }
    }
    const { sourceHash, destinationHash, scope, policyHash, purpose, authority } = plan
    const value: Association = {
      id,
      requester: actor,
      input,
      sourceHash,
      destinationHash,
      scope,
      policyHash,
      purpose,
      authority,
      reason,
      status: authority === 'author' ? 'accepted' : 'pending',
      at: new Date().toISOString(),
    }
    return {
      ...this.journal.append(s.head, actor, reason, { kind: 'association', value }),
      id,
      status: value.status,
    }
  }
  async current(s: Snapshot, a: Association) {
    if (a.status !== 'accepted' || (a.expires && Date.parse(a.expires) <= Date.now())) return false
    try {
      const plan = await this.compile(s, a.requester, a.input)
      if (plan.id !== a.id || plan.issues.length || plan.questions.length) return false
      if (plan.authority === 'author') return true
      if (
        !a.reviewer ||
        a.reviewer === a.requester ||
        a.reviewer === plan.creator ||
        !(await this.eligible(a.reviewer, plan.authority))
      )
        return false
      return (await this.compile(s, a.reviewer, a.input, false)).id === a.id
    } catch {
      return false
    }
  }
  async decide(
    s: Snapshot,
    actor: string,
    id: string,
    base: string,
    action: 'accepted' | 'declined' | 'withdrawn',
    reason: string,
    expires?: string,
  ) {
    const a = s.associations.get(id)
    if (!a || contentHash(a) !== base) throw problem('Review request changed. Refresh the decision.')
    if (action === 'withdrawn') {
      if (actor !== a.requester || a.status !== 'pending') missing()
    } else {
      if (a.status !== 'pending' || actor === a.requester || !(await this.eligible(actor, a.authority))) missing()
      const preview = await this.compile(s, actor, a.input, false)
      if (actor === preview.creator) throw problem('An independent reviewer is required.', 403)
      if (
        action === 'accepted' &&
        (preview.id !== id ||
          preview.issues.length ||
          preview.questions.length ||
          (await this.compile(s, a.requester, a.input)).id !== id)
      )
        throw problem('Dependencies changed. Recompile before review.')
      if (expires && Date.parse(expires) <= Date.now()) throw problem('Choose a future expiry.')
    }
    return this.journal.append(s.head, actor, reason, {
      kind: 'association',
      value: { ...a, status: action, reviewer: actor, ...(expires ? { expires } : {}) },
    })
  }
  async queue(s: Snapshot, actor: string) {
    const entries = []
    for (const a of s.associations.values()) {
      try {
        const plan = await this.compile(s, actor, a.input, false)
        const canDecide =
          actor !== a.requester && actor !== plan.creator && (await this.eligible(actor, a.authority))
        if (actor !== a.requester && !canDecide && a.status !== 'accepted') continue
        const stale =
          plan.id !== a.id || !!plan.issues.length || (a.status === 'accepted' && !(await this.current(s, a)))
        entries.push({
          ...a,
          base: contentHash(a),
          title: plan.source.title,
          target: plan.target,
          mine: a.requester === actor,
          canDecide: a.status === 'pending' && canDecide,
          stale,
          issues: plan.issues,
        })
      } catch {
        if (a.requester === actor)
          entries.push({
            id: a.id,
            base: contentHash(a),
            status: a.status,
            mine: true,
            stale: true,
            title: 'Dependency unavailable',
          })
      }
    }
    return entries
  }
}
