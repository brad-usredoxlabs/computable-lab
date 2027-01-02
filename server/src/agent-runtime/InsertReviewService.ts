import { anchorFields, identityRef } from '../cll/materialSearch.js';
import { PaperSourceReader } from '../knowledge/paper/PaperSourceWorkbench.js';
import { selectPaperText, reopenPaperText } from '../knowledge/paper/PaperEvidence.js';
import { checkLifecycleTransition } from '../lifecycle/lifecycleMiddleware.js';
import { parseCll } from '../cll/index.js';
import { RecordRevisionReader } from '../revisions/RecordRevisionService.js';
import { z } from 'zod';
import type { AppContext } from '../server.js';
import { contentHash, object, token } from '../revisions/RecordRevisionService.js';
import { FormDraftService, type CompiledDraft } from '../drafts/FormDraftService.js';
import { LocalCreationTaskService } from './LocalCreationTaskService.js';

import { author, AuthorError, installedContext } from '../cll/author.js';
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
    plan.adapter !== (plan.change || plan.write ? 'cll-record-change' : 'local-record-creation')
  )
    refuse();
  if (request.attested !== plan.gates.includes('physical-attestation'))
    refuse('Confirm physical existence before review.');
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
    if (plan.write && this.ctx.kindLifecycleRegistry?.entryFor(plan.write.kind)) refuse();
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
    const contracts = [...installedContext(false).creations!.values()];
    const read = async () => {
      const record = await this.ctx.store.get(id);
      if (
        !record ||
        !contracts.some((c) => c.schemaId === record.schemaId && c.changeRule) ||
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
  // Parse once for statement boundaries. Each independently reviewable document
  // gets its own source revision, including when a string contains a semicolon.
  async reviewSources(source: unknown, context: ReturnType<typeof installedContext>) {
    if (typeof source !== 'string' || Buffer.byteLength(source) > 65536)
      throw new AuthorError('Supply up to 64 KiB of CLL.');
    const { statements } = parseCll(source);
    const standalone = statements.slice(1).every((s) => s.kind === 'bind');
    if (!standalone && !statements.every((s) => s.kind === 'insert'))
      throw new AuthorError('Batch only INSERT statements. Submit other changes individually.');
    const bytes = Buffer.from(source);
    const parts = standalone
      ? [source]
      : statements.map((s) => bytes.subarray(s.span.start, s.span.end).toString());
    const items = [];
    const names = new Set<string>();
    for (const [index, part] of parts.entries()) {
      const stmt = statements[index]!;
      if (stmt.kind !== 'insert' && stmt.kind !== 'update' && stmt.kind !== 'retire')
        throw new AuthorError('Expected a record proposal.');
      if (stmt.name && names.has(stmt.name))
        throw new AuthorError('Duplicate proposal name ' + stmt.name + '.');
      if (stmt.name) names.add(stmt.name);
      const report = await author({ kind: 'source', source: part }, context, () => undefined);
      const plan = report.results[0]?.entries.plan;
      if (!plan || !('supplied' in plan) || plan.purpose !== 'record-proposal' || stmt.provisional)
        throw new AuthorError('Expected a reviewable record proposal.');
      anchorFields(this.ctx, this.actor, plan);
      const slots: Record<string, string[]> = Object.create(null);
      const spec = plan.write;
      if (spec) {
        const links: Record<string, string[]> = Object.fromEntries(
          Object.entries({ ...spec.parents, ...spec.references }).map(([field, type]) => [field, [type]]),
        );
        if (spec.citation)
          Object.assign(links, {
            target: ['claim', 'assertion'],
            publication: ['paper-source-review', 'paper-source'],
            contextId: ['context'],
            resultId: ['paper-observation', 'analysis-output-artifact'],
          });
        for (const [field, kinds] of Object.entries(links)) {
          const col = stmt.columns.findIndex(
            (c) => c.name === field || (field === 'studyId' && c.name === 'projectId'),
          );
          const v = stmt.values[col];
          if (v?.kind === 'unknown' && !Object.hasOwn(plan.supplied, field)) slots[v.value] = kinds;
          const id = plan.supplied[field];
          if (spec.citation && id) {
            const record = await this.ctx.store.get(id);
            if (
              !record ||
              !kinds.includes(String(object(record.payload).kind)) ||
              !(await this.ctx.authorizationService.canAccess(this.actor, 'read', record))
            )
              throw new AuthorError(
                'Cannot resolve ' + field + '. Use a saved ID or a ?slot linked to a pending proposal.',
              );
          }
        }
        await this.resolveLinks(spec, { ...plan.supplied });
      }
      for (const d of report.diagnostics) {
        if (d.code !== 'CLL_DECISION' || !stmt.name || !d.slot || !Object.hasOwn(slots, d.slot))
          throw new AuthorError(
            'Statement ' +
              (index + 1) +
              ' ' +
              (d.slot ?? '') +
              ' — ' +
              d.reason +
              ' ' +
              ('next' in d ? d.next : ''),
          );
      }
      if (!plan.ready && !Object.keys(slots).length)
        throw new AuthorError('Incomplete proposal at statement ' + (index + 1));
      items.push({
        source: part,
        revision: report.document.revision,
        objective: stmt.name,
        operation: plan.operation,
        target: plan.target,
        slots,
        attested: plan.gates.includes('physical-attestation'),
      });
    }
    return { items, diagnostics: [] };
  }

  private async resolveLinks(spec: NonNullable<Plan['write']>, payload: Record<string, unknown>) {
    const dependencies = [];
    // Parents are declared outermost first. Resolve the nearest parent first
    // so inherited workspace IDs receive the same permission and revision checks.
    const ancestors = new Set(Object.keys(spec.parents ?? {}));
    for (const [field, type] of Object.entries({ ...spec.parents, ...spec.references }).reverse()) {
      ancestors.delete(field);
      const id = payload[field];
      if (typeof id !== 'string' || !id) continue;
      const write = Object.hasOwn(spec.parents ?? {}, field);
      const kind = type.replaceAll('_', '-');
      const parent = await this.ctx.store.get(id);
      if (
        !parent ||
        object(parent.payload).kind !== kind ||
        !(await this.ctx.authorizationService.canAccess(this.actor, 'read', parent)) ||
        (write && !(await this.ctx.authorizationService.canAccess(this.actor, 'write', parent)))
      )
        throw new AuthorError(
          'Cannot resolve ' +
            field +
            ' to an accessible ' +
            kind +
            '. Use a saved ID or a ?slot linked to a pending proposal.',
        );
      dependencies.push({ id, kind, write });
      if (!write) payload[field] = { kind: 'record', type: kind, id };
      else {
        const p = object(parent.payload);
        for (const other of ancestors) {
          if (typeof p[other] !== 'string' || !p[other]) continue;
          if (payload[other] !== undefined && p[other] !== payload[other])
            throw new AuthorError('Inconsistent parent links for ' + field + ' and ' + other + '.');
          payload[other] = p[other];
        }
        if (p.license) payload.license = p.license;
      }
    }
    return dependencies;
  }
  private fields(plan: Plan) {
    const fields: Record<string, unknown> = { ...plan.supplied };
    for (const key of plan.write?.json ?? plan.change?.rule.updateJson ?? []) {
      if (Object.hasOwn(fields, key)) fields[key] = JSON.parse(plan.supplied[key]!);
    }
    return fields;
  }
  // The installed declaration owns identity, initial state and reference shape.
  // Parent reads also run in the staging store to pin their contents for acceptance.
  private async creation(plan: Plan, key: string) {
    const spec = plan.write ?? refuse();
    const recordId = spec.prefix + contentHash([this.actor, key]).slice(0, 32).toUpperCase();
    const payload: Record<string, unknown> = {
      ...this.fields(plan),
      ...anchorFields(this.ctx, this.actor, plan),
      ...spec.defaults,
      [spec.identity]: recordId,
      kind: spec.kind,
      createdBy: this.actor,
    };
    if (spec.kind === 'material-derivation') delete payload.createdBy;
    if (spec.slug)
      payload.shortSlug =
        String(payload[spec.slug])
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .slice(0, 30)
          .replace(/^-|-$/g, '') || spec.kind;
    const dependencies = [];
    if (spec.citation) {
      const { target, publication, page, quote, paperVersion, anchorId } = plan.supplied;
      if (!target) return refuse();
      const record = await this.ctx.store.get(target);
      if (!record || !(await this.ctx.authorizationService.canAccess(this.actor, 'read', record)))
        return refuse();
      const { kind, status } = object(record.payload);
      if ((kind !== 'claim' && kind !== 'assertion') || status === 'retracted') return refuse();
      const linked = async (id: string | undefined, allowed: string[]) => {
        if (!id) return refuse();
        const item = await this.ctx.store.get(id);
        if (!item || !(await this.ctx.authorizationService.canAccess(this.actor, 'read', item)))
          return refuse();
        const p = object(item.payload);
        if (typeof p.kind !== 'string' || !allowed.includes(p.kind) || p.status === 'retracted')
          return refuse();
        dependencies.push({ id, kind: p.kind, write: false });
        return { kind: 'record', type: p.kind, id };
      };
      const context = await linked(plan.supplied.contextId, ['context']);
      const result = await linked(plan.supplied.resultId, ['paper-observation', 'analysis-output-artifact']);
      for (const field of ['target', 'publication', 'page', 'quote', 'contextId', 'resultId','paperVersion','anchorId'])
        delete payload[field];
      payload[plan.supplied.assessment === 'inconclusive' ? 'assesses' : plan.supplied.assessment!] = [
        { kind: 'record', type: kind, id: target },
      ];
      payload.sources = [
        { type: 'context', ref: context },
        { type: 'result', ref: result },
      ];
      dependencies.push({ id: target, kind, write: false });
      if (publication || page || quote || paperVersion || anchorId || result.type === 'paper-observation') {
        if (!publication || !page || !quote || !/^(PAPER|PSR)-[A-F0-9]{48}$/.test(publication))
          throw new AuthorError('Citing a paper requires its archived ID, page, and exact passage.');
        const reader = new PaperSourceReader(this.ctx);
        const id = publication.replace(/^PAPER-/, 'PSR-');
        const review = await reader.get(this.actor, id);
        const latest = review.versions.at(-1);
        if (review.status !== 'ready' || !latest) return refuse();
        const { pin, paper } = await reader.version(this.actor, id, paperVersion ?? latest.revisionRef.id);
        if (anchorId) {
          const anchor = review.selections.find((a) => a.id === anchorId);
          if (
            !paperVersion ||
            !anchor?.figure ||
            anchor.figure.page !== Number(page) ||
            anchor.quote !== quote ||
            contentHash(anchor.source) !== contentHash(pin) ||
            contentHash([pin, anchor.text, anchor.figure]) !== anchor.id ||
            !anchor.text.excerptHash ||
            reopenPaperText(paper.extractedText, { ...anchor.text, excerptHash: anchor.text.excerptHash }) !==
              quote
          )
            return refuse();
          (payload.sources as unknown[]).push({ type: 'publication', ref: pin, paperAnchors: [anchor] });
        } else {
          const text = paper.extractedText
            .find((p) => p.pageNumber === Number(page))
            ?.text.replace(/\r\n?/g, '\n');
          const passage = quote.replace(/\r\n?/g, '\n');
          if (!text || !text.includes(passage) || text.indexOf(passage) !== text.lastIndexOf(passage))
            return refuse();
          const offset = text.indexOf(passage);
          const start = text.slice(0, offset).split('\n'),
            end = text.slice(0, offset + passage.length).split('\n');
          const selection = selectPaperText(paper.extractedText, {
            page: Number(page),
            label: 'Page ' + page,
            firstLine: start.length,
            lastLine: end.length,
            startColumn: start.at(-1)!.length,
            endColumn: end.at(-1)!.length,
          });
          if (reopenPaperText(paper.extractedText, selection) !== passage) return refuse();
          (payload.sources as unknown[]).push({
            type: 'publication',
            ref: pin,
            paperSelections: [selection],
          });
        }
        dependencies.push(
          { id, kind: 'paper-source-review', write: false },
          { id: pin.id, kind: 'paper-source', write: false },
        );
      }
    }
    dependencies.push(...(await this.resolveLinks(spec, payload)));
    if (
      [
        'claim',
        'assertion',
        'material-spec',
        'material-derivation',
        'vendor-product',
        'material-instance',
      ].includes(spec.kind)
    ) {
      const { scientificLinks } = await import('../cll/scientificLinks.js');
      for (const link of await scientificLinks(this.ctx, this.actor, payload))
        if (!dependencies.some((d) => d.id === link.id)) dependencies.push(link);
    }
    if (spec.kind === 'assertion' && ['referenceComparison', 'referenceComparisonRequest'].some(key => Object.hasOwn(object(payload.outcome), key))) {
      const { reviewedComparison } = await import('../comparison/save.js');
      for (const link of await reviewedComparison(this.ctx, this.actor, payload))
        if (!dependencies.some((d) => d.id === link.id)) dependencies.push(link);
    }
    if (spec.kind.startsWith('library-')) {
      const { libraryLinks } = await import('../library/links.js');
      dependencies.push(...(await libraryLinks(this.ctx, this.actor, payload)));
    }
    if (spec.pricing) {
      const { reviewedPricing } = await import('../procurement/ReviewedPricing.js');
      const { PricingError } = await import('../procurement/Costing.js');
      try {
        dependencies.push(...(await reviewedPricing(this.ctx, this.actor, payload)));
      } catch (e) {
        if (e instanceof PricingError) throw new AuthorError(e.message);
        throw e;
      }
    }
    return { recordId, payload, dependencies, schemaId: plan.schemaId };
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
    if (plan.write) {
      const spec = plan.write;
      if (
        before.kind !== spec.kind ||
        before.lifecycleId ||
        this.ctx.kindLifecycleRegistry?.entryFor(spec.kind) ||
        (before.state && !spec.editableStates?.includes(String(before.state))) ||
        (spec.editableStatuses && !spec.editableStatuses.includes(String(before.status))) ||
        (before.inquiryIntent && 'scientificQuestion' in plan.supplied)
      )
        refuse();
    }
    const lifecycleId = change.rule.lifecycle;
    const engine = lifecycleId ? this.ctx.lifecycleEngine : undefined;
    const state = String(
      before.state ?? engine?.specFor(lifecycleId)?.states.find((s) => s.initial)?.id ?? '',
    );
    if (
      (before.lifecycleId && before.lifecycleId !== lifecycleId) ||
      (!plan.write && (before.state || before.lifecycleId) && !engine?.isLoaded(lifecycleId)) ||
      engine?.terminalStates(lifecycleId)?.has(state) ||
      engine?.contentLockedStates(lifecycleId)?.has(state)
    )
      refuse();
    const patch: Record<string, unknown> = {
      ...this.fields(plan),
      ...anchorFields(this.ctx, this.actor, plan, before),
    };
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
    if (
      before.kind === 'claim' &&
      (before.subject || before.predicate || before.object || before.ontologySource)
    )
      throw new AuthorError('Propose a new structured claim to preserve its existing evidence.');
    if (before.kind === 'assertion' && (before.claim_ref || before.context_refs || before.evidence_refs))
      throw new AuthorError('Propose a new scoped assertion to preserve existing links.');
    if (String(before.kind).startsWith('library-')) {
      const { libraryLinks } = await import('../library/links.js');
      await libraryLinks(this.ctx, this.actor, { ...before, ...patch });
    }
    if (patch.activities) {
      const { scientificLinks } = await import('../cll/scientificLinks.js');
      await scientificLinks(this.ctx, this.actor, patch);
    }
    const diff = Object.entries(patch)
      .filter(([field, value]) => before[field] !== value)
      .map(([field, value]) => ({ field, before: before[field] ?? null, after: value }));
    if (!diff.length) refuse();
    return { patch, diff, record };
  }
  private async duplicates(plan: Plan) {
    if (plan.change || !plan.duplicates.keys.length) return [];
    const keys = plan.duplicates.keys.every((k) => plan.supplied[k]) ? plan.duplicates.keys : ['name'];
    const norm = (x: unknown) =>
      String(x ?? '')
        .normalize('NFKC')
        .trim()
        .toLowerCase();
    const identity = identityRef(anchorFields(this.ctx, this.actor, plan).ontology_links);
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
          compatible:
            (!identity || object(identityRef(p.ontology_links)).id === object(identity).id) &&
            Object.entries(plan.supplied).every(([k, v]) => p[k] === v),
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
  private verify(plan: Plan, compiled: CompiledDraft, expected?: Record<string, unknown>) {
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
        contentHash(
          expected ?? {
            ...plan.supplied,
            ...anchorFields(this.ctx, this.actor, plan),
            kind: plan.target,
            id: w.recordId,
            createdBy: this.actor,
          },
        )
    )
      refuse('The native diff differs from the proposed record or is blocked.');
    return w;
  }
  async prepare(raw: unknown) {
    const request = prepare.parse(raw),
      plan = await planFor(request);
    await this.authority(plan);
    const evidence = await this.evidence(request, plan);
    const key = 'cll/' + request.requestKey;
    const creation = plan.write && !plan.change ? await this.creation(plan, key) : undefined;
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
        : creation
          ? await new FormDraftService(this.ctx, this.actor).compile(
              {
                adapter: plan.adapter,
                userRequest: evidence,
                intent: {
                  operation: 'INSERT',
                  ...creation,
                  requestId: 'cll-insert/' + contentHash(evidence),
                },
              },
              key,
            )
          : await new LocalCreationTaskService(
              this.ctx,
              this.ctx.workspaceRoot,
              this.actor,
              undefined,
              plan.owner,
            ).prepareInsert(
              plan.target,
              { ...plan.supplied, ...anchorFields(this.ctx, this.actor, plan) },
              request.attested,
              evidence,
              'cll/' + request.requestKey,
            );
    const prior = await new FormDraftService(this.ctx, this.actor).get(compiled.draftId);
    if (prior.input.userRequest !== evidence || prior.status === 'rejected') refuse();
    const write = this.verify(plan, compiled, creation?.payload);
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
  // Reconcile without ever submitting an approval, even when a response was lost.
  async status(raw: unknown) {
    const { requestKey } = prepare.pick({ requestKey: true }).parse(raw);
    if (this.actor !== (await this.currentActor()) || !isActiveUser(await this.ctx.store.get(this.actor)))
      refuse();
    const id = 'DRAFT-' + contentHash([this.actor, 'native-interaction', 'cll/' + requestKey]).slice(0, 32);
    const saved = await new FormDraftService(this.ctx, this.actor).get(id);
    const evidence = saved.input.userRequest ?? '';
    const meta = JSON.parse(evidence);
    if (
      meta.actor !== this.actor ||
      meta.installation !== contentHash(this.ctx.workspaceRoot) ||
      prepare.parse(meta.request).requestKey !== requestKey ||
      saved.input.intent.requestId !== 'cll-insert/' + contentHash(evidence)
    )
      refuse();
    if (saved.status === 'review') return { status: 'pending' };
    const reuse = saved.input.reuse;
    if (saved.status === 'rejected' && !reuse) return { status: 'discarded' };
    const write = saved.compiled.writes[0];
    if (!write || saved.compiled.writes.length !== 1) refuse();
    if (!reuse) {
      const txn = object(saved.accepted?.transaction);
      if (
        saved.status !== 'accepted' ||
        txn.status !== 'committed' ||
        !txn.receipt ||
        saved.accepted?.recordId !== write.recordId
      )
        refuse();
    } else if (saved.status !== 'rejected') refuse();
    const record = await this.ctx.store.get(reuse?.recordId ?? write.recordId);
    const status = reuse ? 'reused' : 'committed';
    if (
      !record ||
      !token(record) ||
      record.schemaId !== write.schemaId ||
      !(await this.ctx.authorizationService.canAccess(this.actor, 'read', record)) ||
      (await this.currentActor()) !== this.actor ||
      (reuse ? token(record) !== reuse.revision : contentHash(record.payload) !== contentHash(write.payload))
    )
      return { status, restricted: true };
    return { status, recordId: record.recordId, revision: token(record), kind: object(record.payload).kind };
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
    const write = this.verify(
      plan,
      saved.compiled,
      plan.write && !plan.change ? (await this.creation(plan, 'cll/' + requestKey)).payload : undefined,
    );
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
        this.verify(
          live,
          compiled,
          live.write && !live.change ? (await this.creation(live, 'cll/' + requestKey)).payload : undefined,
        ).recordId !== write.recordId ||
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
