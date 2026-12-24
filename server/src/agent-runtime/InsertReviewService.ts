import { checkLifecycleTransition } from '../lifecycle/lifecycleMiddleware.js';
import { parseCll } from '../cll/index.js';
import { RecordRevisionReader } from '../revisions/RecordRevisionService.js';
import { z } from 'zod';
import type { AppContext } from '../server.js';
import { contentHash, object, token } from '../revisions/RecordRevisionService.js';
import { FormDraftService, type CompiledDraft } from '../drafts/FormDraftService.js';
import { LocalCreationTaskService } from './LocalCreationTaskService.js';
import { EquipmentCreationTaskService } from './EquipmentCreationTaskService.js';
import { author, installedContext } from '../cll/author.js';
import { authoringGateActive, authoringPolicyPasses } from '../lint/AuthoringGuard.js';
import { isActiveUser, LOCAL_ADMIN_USER_ID } from '../security/LocalIdentityService.js';
import { RoleResolver } from '../security/RoleResolver.js';
import { DEFAULT_CONFIG } from '../config/types.js';

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const prepare = z
  .object({
    source: z.string().min(1).max(65536),
    revision: digest,
    requestKey: z.string().uuid(),
    attested: z.boolean(),
  })
  .strict();
const decision = z
  .object({
    draftId: z.string().regex(/^DRAFT-[a-f0-9]{32}$/),
    revision: z.number().int().positive(),
    reviewHash: digest,
    requestKey: z.string().uuid(),
    decision: z.enum(['approve', 'discard', 'reuse']),
    reuse: z.object({ recordId: z.string(), revision: z.string() }).strict().optional(),
  })
  .strict();
export type Promotion = {
  recordId: string;
  recordRevision: string;
  designRevision: string;
  objective: string;
  field: string;
  name: string;
  domain: string;
  expiresAt: string;
};
function refuse(message = 'Review changed or unavailable. Prepare a fresh review.'): never {
  throw new Error(message);
}
type Request = z.infer<typeof prepare>;
async function planFor(request: Request) {
  const report = await author(
    { kind: 'source', source: request.source },
    installedContext(false),
    () => undefined,
  );
  const plan = report.results[0]?.entries.plan;
  if (
    !plan ||
    !('supplied' in plan) ||
    !['INSERT', 'UPDATE', 'RETIRE'].includes(plan.operation) ||
    (plan.change && plan.change.record.form !== 'key') ||
    !plan.ready ||
    report.results.length !== 1 ||
    report.document.revision !== request.revision ||
    report.results[0]!.navigation.length ||
    report.results[0]!.projectBinding ||
    report.diagnostics.length ||
    !['equipment', 'material'].includes(plan.target) ||
    plan.adapter !== (plan.change ? 'cll-record-change' : 'local-record-creation')
  )
    refuse();
  if (request.attested !== plan.gates.includes('physical-attestation'))
    refuse('Check physical existence before reviewing equipment.');
  return plan;
}
type Plan = Awaited<ReturnType<typeof planFor>>;

// Only a host may attach a live scoped dependency. Browser input contains no scope,
// identity allocation, ownership, working record or approval capability.
export class InsertReviewService {
  constructor(
    private ctx: AppContext,
    private actor: string,
    private currentActor: () => Promise<string | null | undefined>,
    private promotion?: () => Promise<Promotion>,
  ) {}
  async preparePromotion(requestKey: string) {
    const origin = (await this.promotion?.()) ?? refuse();
    const source =
      'INSERT INTO material(name,domain) VALUES (' +
      JSON.stringify(origin.name) +
      ',' +
      JSON.stringify(origin.domain) +
      ') AS concept RETURNING id,name,domain;';
    const { document } = await author({ kind: 'source', source }, installedContext(false), () => undefined);
    return this.prepare({ source, revision: document.revision, requestKey, attested: false });
  }
  private async authority(plan: Plan) {
    const { store } = this.ctx;
    if (
      !store.transactionRequest ||
      this.actor !== (await this.currentActor()) ||
      !isActiveUser(await store.get(this.actor))
    )
      refuse();
    const policy = this.ctx.lintEngine.authoringPolicyForSchema(plan.schemaId);
    const settings = this.ctx.policyBundleService.resolveSettings(
      this.ctx.appConfig?.lab?.policyBundleId ?? DEFAULT_CONFIG.lab?.policyBundleId ?? 'POL-SANDBOX',
    );
    if (policy && authoringGateActive(policy, { ...settings })) {
      const lifecycle = this.ctx.kindLifecycleRegistry?.entryFor(plan.target)?.lifecycleId;
      if (
        !authoringPolicyPasses(policy, {
          userId: this.actor,
          isSystem: false,
          isLocalAdmin: this.actor === LOCAL_ADMIN_USER_ID,
          roles: await new RoleResolver(store).rolesFor(this.actor, lifecycle),
        })
      )
        refuse();
    }
  }
  async history(raw: unknown) {
    const { source } = z
      .object({ source: z.string().max(65536) })
      .strict()
      .parse(raw);
    const statements = parseCll(source).statements;
    const stmt = statements[0];
    if (
      statements.length !== 1 ||
      stmt?.kind !== 'inspect' ||
      stmt.topic !== 'HISTORY' ||
      !stmt.target ||
      typeof stmt.target === 'string' ||
      stmt.target.form !== 'key'
    )
      refuse();
    const id = stmt.target.value;
    const read = async () => {
      const record = await this.ctx.store.get(id);
      if (
        !record ||
        !['material', 'equipment'].includes(String(object(record.payload).kind)) ||
        !(await this.ctx.authorizationService.canAccess(this.actor, 'read', record)) ||
        (await this.currentActor()) !== this.actor
      )
        refuse();
      return record;
    };
    const current = await read();
    const reader = new RecordRevisionReader(this.ctx.store);
    const history = [];
    for (const r of await reader.list(id)) {
      const { payload: p } = await reader.read({ id: r.recordId }, id);
      if (p.sourceSchemaId !== current.schemaId) refuse();
      history.push({
        revision: p.sourceToken ?? p.contentHash,
        hash: p.contentHash,
        actor: p.createdBy,
        at: p.createdAt,
        reason: p.purpose,
        snapshot: p.snapshot,
      });
    }
    if (token(await read()) !== token(current)) refuse();
    return {
      recordId: id,
      revision: token(current),
      current: current.payload,
      history: history.sort((a, b) => a.at.localeCompare(b.at)),
    };
  }
  private async edit(plan: Plan) {
    const change = plan.change ?? refuse();
    const record = await this.ctx.store.get(change.record.value);
    if (
      !record ||
      record.schemaId !== plan.schemaId ||
      token(record) !== change.expected ||
      !(await this.ctx.authorizationService.canAccess(this.actor, 'read', record)) ||
      !(await this.ctx.authorizationService.canAccess(this.actor, 'write', record))
    )
      refuse();
    const before = object(record.payload);
    const lifecycleId = change.rule.lifecycle;
    const engine = this.ctx.lifecycleEngine;
    const state = String(
      before.state ?? engine?.specFor(lifecycleId)?.states.find((s) => s.initial)?.id ?? '',
    );
    if (
      (before.lifecycleId && before.lifecycleId !== lifecycleId) ||
      ((before.state || before.lifecycleId) && !engine?.isLoaded(lifecycleId)) ||
      engine?.terminalStates(lifecycleId)?.has(state) ||
      engine?.contentLockedStates(lifecycleId)?.has(state)
    )
      refuse();
    const patch: Record<string, string> = { ...plan.supplied };
    if (plan.operation === 'RETIRE') {
      if (!engine?.isLoaded(lifecycleId) || !state) refuse();
      patch.lifecycleId = lifecycleId;
      patch.state = change.rule.retireTo;
      const settings = this.ctx.policyBundleService.resolveSettings(
        this.ctx.appConfig?.lab?.policyBundleId ?? DEFAULT_CONFIG.lab?.policyBundleId ?? 'POL-SANDBOX',
      );
      const check = checkLifecycleTransition(engine, {
        actorId: this.actor,
        actorRoles: await new RoleResolver(this.ctx.store).rolesFor(this.actor, lifecycleId),
        enforceTransitionRoles: settings.enforceTransitionRoles === 'deny',
        previousPayload: { ...before, lifecycleId, state },
        nextPayload: { ...before, ...patch },
      });
      if (!check.allowed || !check.transition) refuse();
    }
    const diff = Object.entries(patch)
      .filter(([field, value]) => before[field] !== value)
      .map(([field, value]) => ({ field, before: before[field] ?? null, after: value }));
    if (!diff.length) refuse();
    return { patch, diff, record };
  }
  private async duplicates(plan: Plan) {
    if (plan.change) return [];
    const keys = plan.duplicates.keys.every((k) => plan.supplied[k]) ? plan.duplicates.keys : ['name'];
    const norm = (x: unknown) =>
      String(x ?? '')
        .normalize('NFKC')
        .trim()
        .toLowerCase();
    const candidates = [];
    for (const record of await this.ctx.store.list({ kind: plan.target })) {
      const p = object(record.payload);
      if (
        keys.every((k) => norm(p[k]) === norm(plan.supplied[k])) &&
        (await this.ctx.authorizationService.canAccess(this.actor, 'read', record))
      ) {
        candidates.push({
          recordId: record.recordId,
          revision: token(record),
          fields: Object.fromEntries(Object.keys(plan.supplied).map((k) => [k, p[k]])),
          compatible: Object.entries(plan.supplied).every(([k, v]) => p[k] === v),
        });
      }
    }
    return candidates;
  }
  private async evidence(request: Request, plan: Plan) {
    const origin = await this.promotion?.();
    if (
      origin &&
      (plan.change ||
        plan.target !== 'material' ||
        origin.name !== plan.supplied.name ||
        origin.domain !== plan.supplied.domain)
    )
      refuse();
    return JSON.stringify({
      request,
      actor: this.actor,
      installation: contentHash(this.ctx.workspaceRoot),
      pins: plan.pins,
      origin: origin ?? null,
    });
  }
  private verify(plan: Plan, compiled: CompiledDraft) {
    const w = compiled.writes[0];
    if (plan.change) {
      const baseline = compiled.updates?.[0];
      if (
        !compiled.canAccept ||
        !baseline ||
        compiled.updates?.length !== 1 ||
        compiled.writes.length !== 1 ||
        !w ||
        w.recordId !== plan.change.record.value ||
        w.schemaId !== plan.schemaId ||
        baseline.recordId !== w.recordId ||
        token(baseline) !== plan.change.expected
      )
        refuse();
      return w;
    }
    if (
      !compiled.canAccept ||
      compiled.updates?.length ||
      compiled.writes.length !== 1 ||
      !w ||
      w.schemaId !== plan.schemaId ||
      contentHash(w.payload) !==
        contentHash({ ...plan.supplied, kind: plan.target, id: w.recordId, createdBy: this.actor })
    )
      refuse('The native diff differs from the proposed record or is blocked.');
    return w;
  }
  async prepare(raw: unknown) {
    const request = prepare.parse(raw),
      plan = await planFor(request);
    await this.authority(plan);
    const evidence = await this.evidence(request, plan);
    const owner =
      plan.target === 'equipment'
        ? new EquipmentCreationTaskService(this.ctx, this.ctx.workspaceRoot, this.actor)
        : new LocalCreationTaskService(this.ctx, this.ctx.workspaceRoot, this.actor);
    const edit = plan.change ? await this.edit(plan) : null;
    const compiled =
      edit && plan.change
        ? await new FormDraftService(this.ctx, this.actor).compile(
            {
              adapter: 'cll-record-change',
              userRequest: evidence,
              target: { recordId: edit.record.recordId, expectedSha: plan.change.expected },
              intent: {
                operation: plan.operation,
                patch: edit.patch,
                expected: plan.change.expected,
                requestId: 'cll-insert/' + contentHash(evidence),
              },
            },
            'cll/' + request.requestKey,
          )
        : await owner.prepareInsert(
            plan.target,
            plan.supplied,
            request.attested,
            evidence,
            'cll/' + request.requestKey,
          );
    const prior = await new FormDraftService(this.ctx, this.actor).get(compiled.draftId);
    if (prior.input.userRequest !== evidence || prior.status === 'rejected') refuse();
    const write = this.verify(plan, compiled);
    const { installation, origin } = JSON.parse(evidence);
    const duplicates = await this.duplicates(plan);
    return {
      actor: this.actor,
      installation,
      origin,
      source: request.source,
      operation: plan.operation,
      diff: edit?.diff,
      graph: {
        creates: edit ? [] : [write.recordId],
        updates: edit ? [write.recordId] : [],
        references: Object.entries(compiled.reads).map(([id, revision]) => ({ id, revision })),
        rebind: origin
          ? [
              {
                objective: origin.objective,
                field: origin.field,
                from: origin.recordId,
                revision: origin.recordRevision,
                to: write.recordId,
              },
            ]
          : [],
      },
      status: prior.status,
      review: {
        draftId: compiled.draftId,
        revision: compiled.revision,
        reviewHash: compiled.reviewHash,
        requestKey: request.requestKey,
      },
      writes: [write],
      dependencies: compiled.reads,
      ownership: edit ? 'unchanged' : { recordId: write.recordId, owner: this.actor },
      duplicates,
      physicalAttestation: request.attested,
      returning: plan.returning,
      canApprove: prior.status === 'accepted' || !duplicates.length,
    };
  }
  async decide(raw: unknown) {
    const { requestKey, decision: choice, reuse, ...review } = decision.parse(raw);
    const drafts = new FormDraftService(this.ctx, this.actor);
    const saved = await drafts.get(review.draftId);
    const evidence = saved.input.userRequest ?? '';
    const meta = JSON.parse(evidence);
    const request = prepare.parse(meta.request);
    if (
      review.draftId !==
        'DRAFT-' + contentHash([this.actor, 'native-interaction', 'cll/' + requestKey]).slice(0, 32) ||
      Boolean(reuse) !== (choice === 'reuse') ||
      requestKey !== request.requestKey ||
      meta.actor !== this.actor ||
      meta.installation !== contentHash(this.ctx.workspaceRoot) ||
      saved.input.intent.requestId !== 'cll-insert/' + contentHash(evidence) ||
      saved.compiled.reviewHash !== review.reviewHash ||
      saved.compiled.revision !== review.revision ||
      this.actor !== (await this.currentActor())
    )
      refuse();
    if (choice === 'discard') {
      await drafts.reject(review);
      return { status: 'discarded' as const };
    }
    const plan = await planFor(request);
    await this.authority(plan);
    const write = this.verify(plan, saved.compiled);
    if (reuse) {
      if (saved.status === 'accepted' || (await this.evidence(request, plan)) !== evidence) refuse();
      const candidate = (await this.duplicates(plan)).find(
        (c) => c.recordId === reuse.recordId && c.revision === reuse.revision,
      );
      if (!candidate || contentHash(candidate.fields) !== contentHash(plan.supplied)) refuse();
      await drafts.reject(review, reuse);
      return { status: 'reused', ...reuse, origin: meta.origin };
    }
    const guarded = new FormDraftService(this.ctx, this.actor, undefined, async (input, compiled) => {
      const live = await planFor(request);
      await this.authority(live);
      const edit = live.change ? await this.edit(live) : null;
      if (
        edit &&
        (input.adapter !== 'cll-record-change' ||
          contentHash({ ...object(edit.record.payload), ...edit.patch }) !== contentHash(write.payload))
      )
        refuse();
      if (
        input.userRequest !== evidence ||
        (await this.evidence(request, live)) !== evidence ||
        this.verify(live, compiled).recordId !== write.recordId ||
        (!edit && (await this.ctx.store.get(write.recordId))) ||
        (await this.duplicates(live)).length
      )
        refuse();
    });
    const result = await guarded.accept(review);
    const transaction = object(result.transaction);
    if (transaction.status !== 'committed' || !transaction.receipt || result.recordId !== write.recordId)
      refuse();
    const receipt = { status: 'committed' as const, review, transaction, settlement: result.settlement };
    const record = await this.ctx.store.get(write.recordId);
    if (
      !record ||
      this.actor !== (await this.currentActor()) ||
      !(await this.ctx.authorizationService.canAccess(this.actor, 'read', record)) ||
      contentHash(record.payload) !== contentHash(write.payload)
    )
      return { ...receipt, restricted: true };
    return {
      ...receipt,
      recordId: record.recordId,
      revision: token(record),
      origin: meta.origin,
      returning: Object.fromEntries(plan.returning.map((f) => [f.name, object(record.payload)[f.name]])),
    };
  }
}
