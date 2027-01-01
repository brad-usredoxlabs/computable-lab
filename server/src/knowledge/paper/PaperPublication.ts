import { fileURLToPath } from 'node:url';
import type { AppContext } from '../../server.js';
import { loadPredicateRegistry } from '../../registry/PredicateRegistry.js';
import {
  contentHash,
  object,
  RecordRevisionService,
  revisionRef,
} from '../../revisions/RecordRevisionService.js';
import { SourceUnavailable } from '../../retrieval/types.js';
import { AgentRuntimeError } from '../../agent-runtime/AgentTaskRuntime.js';
import { loadSeedModel } from '../../compiler/derive/seedModels.js';
import { DerivationEngine } from '../../compiler/derive/DerivationEngine.js';
import { StandardOperatorRegistry } from '../../compiler/derive/operators.js';
import { reopenPaperText, type PaperPage, type PaperSelection } from './PaperEvidence.js';
import type { RecordEnvelope } from '../../store/types.js';
import type { SourcePin } from '../../provenance/types.js';
import type {
  Candidate,
  PublicationTicket,
  PublishedFinding,
  PublicationSummary,
  Term,
} from './claimTypes.js';
import type { WorkingDraft } from './PaperClaimDraft.js';
import type { PaperSourceWorkbench } from './PaperSourceWorkbench.js';

const base = 'https://computable-lab.com/schema/computable-lab/';
export const paperPredicates = loadPredicateRegistry(
  fileURLToPath(new URL('../../../../schema/registry/predicates.registry.yaml', import.meta.url)),
);
type Context = Pick<AppContext, 'store' | 'authorizationService'>;
type Anchor = Awaited<ReturnType<PaperSourceWorkbench['get']>>['selections'][number];
export const reviewError = (message: string): never => {
  throw new AgentRuntimeError(message, 422);
};
export function publicationTicket(d: WorkingDraft): PublicationTicket | undefined {
  if (!d.prepared || d.version !== d.prepared.version || !d.source?.pin) return;
  const items = d.prepared.items,
    reviewHash = contentHash({
      draft: d.id,
      version: d.version,
      source: d.source,
      original: d.original,
      scope: d.scope,
      items,
      linkProject: !!d.prepared.linkProject,
      candidates: d.candidates.filter((c) => items.includes(c.id)),
    });
  return {
    review: { draftId: d.id, revision: d.version, reviewHash },
    operationId: 'paper/save/' + reviewHash,
    sourceRevision: d.source.pin.revisionRef.id,
    items,
  };
}
interface Manifest extends PublicationSummary {
  kind: 'paper-publication';
  ownerUserId: string;
  draftId: string;
  reviewHash: string;
  source: SourcePin;
  records: SourcePin[];
  projectId?: string;
}
export type PublicationReceipt = Manifest & { receipt: SourcePin };
const idFor = (prefix: string, ...parts: unknown[]) => prefix + '-' + contentHash(parts).slice(0, 36);
const local = (type: string, id: string) => ({ kind: 'record' as const, type, id });
export async function readablePublication(ctx: Context, actor: string, id: string, expected?: SourcePin) {
  const record = await ctx.store.get(id),
    p = record?.payload as Manifest | undefined;
  if (record?.schemaId !== base + 'paper-publication.schema.yaml' || !p || p.ownerUserId !== actor)
    throw new SourceUnavailable();
  if (expected && (expected.id !== id || contentHash(p) !== expected.contentHash))
    throw new SourceUnavailable();
  const acl = await ctx.authorizationService.buildAclSnapshot();
  for (const key of new Set([
    id,
    p.source.id,
    ...p.records.flatMap((r) => [r.id, r.revisionRef.id]),
    ...(p.projectId ? [p.projectId] : []),
  ])) {
    const r = await ctx.store.get(key);
    if (!r || !(await ctx.authorizationService.canAccess(actor, 'read', r, acl)))
      throw new SourceUnavailable();
  }
  return p;
}

/** All writes join the caller's single scientific record decision. */
export class PaperPublication {
  private revisions: RecordRevisionService;
  private records = new Map<string, SourcePin>();
  constructor(
    private ctx: Context,
    private actor: string,
  ) {
    this.revisions = new RecordRevisionService(ctx.store, undefined, actor);
  }
  private async ensurePolicy(record: RecordEnvelope) {
    const acl = await this.ctx.authorizationService.ensureOwnerPolicy(
      record,
      this.actor,
      undefined,
      'creator-private',
    );
    if (!acl || object(acl.payload).ownerUserId !== this.actor) throw new SourceUnavailable();
  }
  private async pin(kind: string, id: string, fields: Record<string, unknown>, keep = true) {
    const payload = { ...fields, kind, ...(kind === 'relationship' ? { recordId: id } : { id }) };
    const schemaId = kind === 'context' ? 'computable-lab/context' : base + kind + '.schema.yaml';
    let record = await this.ctx.store.get(id);
    if (record) {
      if (
        record.schemaId !== schemaId ||
        !(await this.ctx.authorizationService.canAccess(this.actor, 'read', record))
      )
        throw new SourceUnavailable();
      if (contentHash(record.payload) !== contentHash(payload))
        throw new AgentRuntimeError(
          'A previously published record changed. Review its current version.',
          409,
        );
    } else {
      const write = await this.ctx.store.create({
        envelope: { schemaId, recordId: id, payload },
        visibilityLimit: 'creator-private',
      });
      if (!write.success || !write.envelope)
        throw new Error('Could not publish ' + kind + '. ' + (write.error ?? 'The record was refused.'));
      record = write.envelope;
      await this.ensurePolicy(record);
    }
    const rev = await this.revisions.capture(
      record,
      this.actor,
      'research-use',
      undefined,
      'creator-private',
    );
    await this.ensurePolicy(rev);
    const pin: SourcePin = {
      kind: 'record',
      type: kind,
      id,
      revisionRef: revisionRef(rev.recordId),
      contentHash: rev.payload.contentHash,
    };
    if (keep) this.records.set(id, pin);
    return pin;
  }
  private async ref(t: Term) {
    if (!t.reference) return { unresolvedLabel: t.term };
    const { id, label } = t.reference;
    if (id.startsWith('local:')) {
      const record = await this.ctx.store.get(id.slice(6));
      if (!record || !(await this.ctx.authorizationService.canAccess(this.actor, 'read', record)))
        throw new SourceUnavailable();
      const rev = await this.revisions.capture(
        record,
        this.actor,
        'research-use',
        undefined,
        'creator-private',
      );
      await this.ensurePolicy(rev);
      const pin: SourcePin = {
        kind: 'record',
        type: 'term',
        id: record.recordId,
        revisionRef: revisionRef(rev.recordId),
        contentHash: rev.payload.contentHash,
      };
      this.records.set(pin.id, pin);
      return pin;
    }
    return { kind: 'ontology', id, label, namespace: id.split(':')[0] };
  }
  private async bindingValue(binding: Candidate['bindings'][number]) {
    if (!binding.members.length) return this.ref(binding);
    const pooled = [];
    for (const member of binding.members) pooled.push(await this.ref(member));
    return { pooled };
  }
  private async concept(c: Candidate) {
    const bindings: Record<string, unknown> = {};
    for (const b of c.bindings) {
      if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(b.id) || Object.hasOwn(bindings, b.id))
        reviewError('Review the semantic binding identities.');
      bindings[b.id] = {
        role: b.role,
        value: await this.bindingValue(b),
      };
    }
    const fields = {
      title: c.phrase || c.statement,
      objectType: c.bindings.length ? c.objectType : 'described_concept',
      bindings,
      annotations: {
        statement: c.statement,
        phrase: c.phrase,
        bindings: c.bindings,
        ...(c.mentions ? { mentions: c.mentions } : {}),
      },
    };
    return this.pin('semantic-object', idFor('SO', this.actor, c.objectId ?? c.id, fields), fields);
  }
  private async quantitative(
    c: Candidate,
    source: SourcePin,
    documentHash: string,
    anchors: Anchor[],
    quantity: SourcePin,
  ) {
    const q =
      c.comparisonReview ??
      reviewError(
        'Review the comparison groups, measured pool and molar basis before saving the derived share.',
      );
    if (q.intervention.trim() === q.comparator.trim() || q.basis !== 'molar-group-mean-abundance')
      reviewError('Choose distinct comparison groups and review the measurement basis.');
    const d = c.derivation!,
      component = anchors.find((a) => a.id === d.component),
      total = anchors.find((a) => a.id === d.total);
    if (
      !component ||
      !total ||
      component.id === total.id ||
      component.text.page !== total.text.page ||
      component.text.firstLine !== total.text.firstLine
    )
      throw new Error('Recheck the two input cells in their original comparison.');
    const model = loadSeedModel('schema/knowledge/derivation-models/DM-share-fold-from-abundances.yaml');
    const requirements = model.comparisonRequirements!;
    const experimentFields = {
      title: c.comparison ?? q.intervention + ' versus ' + q.comparator,
      experimentalUnit: q.experimentalUnit,
      ...(q.specimen ? {specimen:q.specimen} : {}),
      groups: { intervention: { description: q.intervention }, comparator: { description: q.comparator } },
    };
    const experiment = await this.pin(
      'source-experiment',
      idFor('EXP', this.actor, documentHash, experimentFields, component.text.page, component.text.firstLine),
      experimentFields,
    );
    const pool = await this.pin('semantic-object', idFor('POOL', this.actor, source, q.pool), {
      title: q.pool,
      objectType: 'described_concept',
      bindings: {},
    });
    const method = {
      pool,
      basis: requirements.basis,
      coverage: q.coverage,
      aggregation: requirements.operandAggregation,
    };
    const common = {
      experiment,
      comparison: { interventionGroup: 'intervention', comparatorGroup: 'comparator' },
      unit: requirements.unit,
      uncertainty: 'unknown',
      significance: 'unknown',
    };
    const reported = async (role: string, anchor: Anchor) => {
      const binding = c.bindings.find((b) => b.role === role);
      const target = binding ? await this.ref(binding) : { unresolvedLabel: anchor.text.label };
      const fields = { ...method, title: binding?.term ?? anchor.text.label, target };
      const measurement = await this.pin(
        'measurement-definition',
        idFor('MEAS', this.actor, role, fields),
        fields,
      );
      const value = Number(anchor.quote);
      if (!/^\+?\d+(?:\.\d+)?$/.test(anchor.quote.trim()) || !(value > 0) || !Number.isFinite(value))
        reviewError('The source cell must contain the reviewed positive fold change.');
      const row = {
        ...common,
        measurement,
        origin: 'reported',
        value,
        reported: { state: 'numeric', symbol: anchor.quote, source, cell: anchor.text },
      };
      const obs = await this.pin('paper-observation', idFor('OBS', this.actor, row), row);
      return { value, measurement, obs };
    };
    const a = await reported('numerator', component),
      b = await reported('denominator', total);
    const calculated = new DerivationEngine(new StandardOperatorRegistry()).run(model, {
      componentFold: a.value,
      totalFold: b.value,
    });
    if (!calculated.ok || calculated.output !== d.value)
      reviewError('Replaying the source cells changed the share estimate.');
    const share = {
      ...method,
      title: c.phrase || c.statement,
      target: quantity,
      denominatorRule: q.coverage,
      aggregation: requirements.outputAggregation,
      fractionOf: { component: a.measurement, total: b.measurement },
    };
    const measurement = await this.pin('measurement-definition', idFor('MEAS', this.actor, share), share);
    const recipe = await this.pin('derivation-model', model.id + '-' + contentHash(this.actor).slice(0, 24), {
      ...model,
    });
    const fields = {
      ...common,
      measurement,
      origin: 'derived',
      value: d.value,
      derivation: { model: recipe, inputs: { componentFold: a.obs, totalFold: b.obs } },
    };
    const observation = await this.pin('paper-observation', idFor('OBS', this.actor, fields), fields);
    const contexts = [];
    for (const group of ['intervention', 'comparator'])
      contexts.push(
        await this.pin('context', idFor('CTX', experiment.id, group), {
          subject_ref: experiment,
          properties: { sourceGroup: group },
        }),
      );
    return { observation, contexts };
  }
  async publish(
    d: WorkingDraft,
    t: PublicationTicket,
    paper: { extractedText: PaperPage[]; pdfSha256: string },
    available: Anchor[],
  ) {
    const transaction = this.ctx.store.activeTransaction?.();
    if (transaction?.actorId !== this.actor || transaction.operationId !== t.operationId)
      throw new Error('Paper publication requires the reviewed actor and active record decision.');
    const source = d.source!.pin!,
      items = new Set(t.items),
      findings: PublishedFinding[] = [];
    const pages = paper.extractedText;
    const project = d.prepared?.linkProject ? d.scope.projectId : undefined;
    if (d.prepared?.linkProject && !project) reviewError('Choose an originating project to link.');
    if (project) {
      const r = await this.ctx.store.get(project);
      if (
        !r ||
        !['study', 'project'].includes(String(object(r.payload).kind)) ||
        !(await this.ctx.authorizationService.canAccess(this.actor, 'write', r))
      )
        throw new SourceUnavailable();
    }
    const projectLink = async (target: SourcePin) => {
      if (project)
        await this.pin('relationship', idFor('REL', this.actor, project, target.id), {
          sourceType: 'project',
          sourceId: project,
          targetType: 'claim',
          targetId: target.id,
          verb: 'references',
          provenance: 'user_entered',
        });
    };
    for (const c of d.candidates.filter((c) => items.has(c.id))) {
      const anchors = c.evidenceIds.map((id) => {
        const a = available.find((a) => a.id === id);
        if (
          !a ||
          contentHash(a.source) !== contentHash(source) ||
          contentHash([source, a.text, a.figure]) !== id ||
          !a.text.excerptHash ||
          reopenPaperText(pages, a.text as PaperSelection) !== a.quote
        )
          throw new SourceUnavailable();
        if (a.figure) {
          const f = a.figure;
          if (
            !pages.some((p) => p.pageNumber === f.page) ||
            ![f.x, f.y, f.width, f.height].every(Number.isFinite) ||
            f.x < 0 ||
            f.y < 0 ||
            f.width <= 0 ||
            f.height <= 0 ||
            f.x + f.width > 1 ||
            f.y + f.height > 1
          )
            reviewError('Reselect the figure panel in the pinned PDF.');
        }
        return a;
      });
      if (!anchors.length) reviewError('Each selected finding needs verified evidence.');
      const quantity = await this.concept(c),
        pred = c.proposition ? paperPredicates.getById(c.proposition.predicate) : undefined;
      if (c.proposition && !pred) reviewError('Choose a registered scientific predicate.');
      const claimFields = {
        paperStatement: true,
        statement: c.statement,
        object: quantity,
        ...(pred && c.proposition
          ? {
              subject: await this.ref({
                id: c.id,
                surface: c.proposition.subject,
                term: c.proposition.subject,
                ...(c.proposition.subjectReference ? { reference: c.proposition.subjectReference } : {}),
              }),
              predicate: { kind: 'ontology', id: pred.id, label: pred.label, namespace: pred.namespace },
            }
          : {}),
      };
      const claim = await this.pin('claim', idFor('CLM', this.actor, claimFields), claimFields);
      const measured = c.derivation
        ? await this.quantitative(c, source, paper.pdfSha256, anchors, quantity)
        : undefined;
      const observation = measured?.observation;
      const contexts = measured?.contexts ?? [
        await this.pin('context', idFor('CTX', this.actor, source, c.id), {
          subject_ref: source,
          properties: { paperCandidate: c.id },
        }),
      ];
      const identity = [
        this.actor,
        d.id,
        c.id,
        source,
        claim,
        anchors.map((a) => a.id),
        observation,
        c.qualifiers,
        c.comparison ?? '',
        d.original,
      ];
      const aid = idFor('ASN', identity),
        eid = idFor('EVD', identity);
      const assertion = await this.pin('assertion', aid, {
        scope: measured ? 'comparison' : 'single_context',
        context_refs: contexts,
        intakeRequest: d.original,
        statement: c.statement,
        extractedStatement: c.sourceStatement,
        qualifiers: c.qualifiers,
        ...(c.comparison ? { comparisonDescription: c.comparison } : {}),
        claim_ref: claim,
        outcome: { target: quantity },
        evidence_refs: [local('evidence', eid)],
      });
      const result =
        observation ??
        (await this.pin('paper-observation', idFor('OBS', identity, 'qualitative'), {
          origin: 'reported',
          uncertainty: 'unknown',
          significance: 'unknown',
          qualitative: {
            statement: c.statement,
            target: quantity,
            source,
            selections: anchors.map((a) => a.text),
          },
        }));
      const evidence = await this.pin('evidence', eid, {
        supports: [local('assertion', aid)],
        sources: [
          ...contexts.map((ref) => ({ type: 'context', ref })),
          { type: 'result', ref: result },
          {
            type: 'publication',
            ref: source,
            paperSelections: anchors.map((a) => a.text),
            paperAnchors: anchors,
          },
        ],
      });
      const entry: PublishedFinding = { candidateId: c.id, claim, evidence, assertion, observation: result };
      await projectLink(claim);
      if (c.broader && items.has(c.broader.id)) {
        if (c.broader.assertionId !== c.id || c.broader.relation !== 'generalizes')
          reviewError('Review the broader claim and its source assertion.');
        const fields = {
          paperStatement: true,
          statement: c.broader.statement,
          proposedRange: c.broader.range,
        };
        const broad = await this.pin('claim', idFor('CLM', this.actor, 'generalization', fields), fields);
        entry.broaderClaim = broad;
        entry.broaderRelation = await this.pin('relationship', idFor('REL', this.actor, aid, broad.id), {
          sourceType: 'assertion',
          sourceId: aid,
          targetType: 'claim',
          targetId: broad.id,
          verb: 'supports_generalization',
          provenance: 'user_entered',
        });
        await projectLink(broad);
      }
      findings.push(entry);
    }
    if (!findings.length || findings.length + findings.filter((f) => f.broaderClaim).length !== items.size)
      reviewError('Review the selected candidate IDs.');
    const manifest: Manifest = {
      kind: 'paper-publication',
      id: idFor('PPR', this.actor, t.operationId),
      ownerUserId: this.actor,
      draftId: d.id,
      draftVersion: d.version,
      reviewHash: t.review.reviewHash,
      operationId: t.operationId,
      source,
      items: t.items,
      findings,
      records: [...this.records.values()],
      ...(project ? { projectId: project } : {}),
    };
    const receipt = await this.pin('paper-publication', manifest.id, { ...manifest }, false);
    return { ...manifest, receipt };
  }
}
