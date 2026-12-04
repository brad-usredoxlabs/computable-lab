import { claimMentions } from './claimMentions.js';
import type { Term, Candidate, PaperEdit } from './claimTypes.js';
export type { PaperEdit } from './claimTypes.js';
import { randomUUID } from 'node:crypto';
import type { AppContext } from '../../server.js';
import type { PaperSourceWorkbench } from './PaperSourceWorkbench.js';
import type { PaperPage } from './PaperEvidence.js';
import { contentHash, token } from '../../revisions/RecordRevisionService.js';
import { retryRecordDecision } from '../../transactions/recordOperation.js';
import { AgentRuntimeError } from '../../agent-runtime/AgentTaskRuntime.js';
import { SourceUnavailable } from '../../retrieval/types.js';
import type { ResolveSpine } from '../../resolve/ResolveSpine.js';
import { roles, type PaperExtractor, type Proposal } from './PaperClaimExtraction.js';
import type { SourcePin } from '../../provenance/types.js';
import { StandardOperatorRegistry } from '../../compiler/derive/operators.js';

const schema = 'https://computable-lab.com/schema/computable-lab/paper-claim-draft.schema.yaml';
export interface WorkingDraft {
  kind: 'paper-claim-draft';
  id: string;
  ownerUserId: string;
  scope: { conversationId: string; taskId: string; projectId?: string; runId?: string };
  version: number;
  original: string;
  source?: { reviewId: string; pin?: SourcePin };
  candidates: Candidate[];
  selected?: string;
  gaps: string[];
  prepared?: { version: number; items: string[] };
  receipts: Record<string, string>;
}
type Selection = Awaited<ReturnType<PaperSourceWorkbench['get']>>['selections'][number];
type Scope = WorkingDraft['scope'];
const fail = (message: string): never => {
  throw new AgentRuntimeError(message, 422);
};
function roleFor(type: string, role: string) {
  const map = Object.hasOwn(roles, type) ? roles[type] : undefined;
  return map && Object.hasOwn(map, role) ? map[role] : undefined;
}
const newId = () => randomUUID();
function clone<T>(value: T): T {
  return structuredClone(value);
}
export function locateQuote(pages: PaperPage[], item: Proposal['evidence'][number]) {
  const text = pages.find((p) => p.pageNumber === item.page)?.text.replace(/\r\n?/g, '\n'),
    quote = item.quote?.replace(/\r\n?/g, '\n');
  if (!text || !quote) return;
  const hits = [];
  let from = 0;
  while (from <= text.length) {
    const pos = text.indexOf(quote, from);
    if (pos < 0) break;
    from = pos + 1;
    const start = text.slice(0, pos).split('\n'),
      end = text.slice(0, pos + quote.length).split('\n');
    if (
      (item.firstLine !== undefined && item.firstLine !== start.length) ||
      (item.startColumn !== undefined && item.startColumn !== start.at(-1)!.length)
    )
      continue;
    hits.push({
      label: item.label ?? 'Passage',
      page: item.page!,
      firstLine: start.length,
      startColumn: start.at(-1)!.length,
      lastLine: end.length,
      endColumn: end.at(-1)!.length,
    });
    if (hits.length > 1) return;
  }
  return hits.length === 1 ? { text: hits[0]!, quote } : undefined;
}
export class PaperClaimDrafts {
  constructor(
    private ctx: Pick<AppContext, 'store' | 'authorizationService'>,
    private papers: PaperSourceWorkbench,
    private resolve: (actor: string) => ResolveSpine,
    private extractor?: PaperExtractor,
  ) {}
  private key(actor: string, scope: Scope) {
    return 'PCD-' + contentHash([actor, scope.conversationId, scope.taskId]).slice(0, 40);
  }
  private async load(actor: string, scope: Scope) {
    const id = this.key(actor, scope),
      record = await this.ctx.store.get(id);
    if (!record) return {};
    const draft = record.payload as WorkingDraft;
    if (
      record.schemaId !== schema ||
      draft.ownerUserId !== actor ||
      !(await this.ctx.authorizationService.canAccess(actor, 'read', record))
    )
      throw new SourceUnavailable();
    if (draft.source) await this.source(actor, draft.source);
    return { record, draft };
  }
  private async source(actor: string, source: NonNullable<WorkingDraft['source']>) {
    const review = await this.papers.get(actor, source.reviewId);
    if (source.pin && !review.versions.some((v) => contentHash(v) === contentHash(source.pin)))
      throw new SourceUnavailable();
    return review;
  }
  private blank(actor: string, scope: Scope): WorkingDraft {
    return {
      id: this.key(actor, scope),
      kind: 'paper-claim-draft',
      ownerUserId: actor,
      scope,
      version: 0,
      original: '',
      candidates: [],
      gaps: [],
      receipts: {},
    };
  }
  async view(actor: string, scope: Scope) {
    const { draft = this.blank(actor, scope) } = await this.load(actor, scope);
    const review = draft.source ? await this.source(actor, draft.source) : undefined;
    const { receipts: _receipts, ...publicDraft } = draft;
    return {
      draft: publicDraft,
      roles,
      evidence:
        review?.selections.filter((e) => e.source.revisionRef.id === draft.source?.pin?.revisionRef.id) ?? [],
      sourceStatus: review?.status,
      sourceMessage: review?.message,
    };
  }
  async terms(actor: string, objectType: string, role: string, query: string) {
    const allowed = roleFor(objectType, role);
    if (!allowed) return [];
    const results = await this.resolve(actor).resolve(query, { limit: 40 });
    return results
      .filter((r) => r.tier !== 5 && allowed.prefixes.includes(r.namespace))
      .map((r) => ({ id: r.curie, label: r.label }));
  }
  private async term(
    actor: string,
    type: string,
    role: string,
    t: { surface: string; term: string; curie?: string | undefined },
  ): Promise<Term> {
    const ref = t.curie
      ? (await this.terms(actor, type, role, t.term)).find((r) => r.id === t.curie)
      : undefined;
    return { id: 'b-' + newId(), term: t.term, surface: t.surface, ...(ref ? { reference: ref } : {}) };
  }
  private async extract(actor: string, d: WorkingDraft) {
    if (!d.source?.pin) fail('Select a PDF revision before extracting claims.');
    if (!this.extractor)
      throw new AgentRuntimeError(
        'Paper claim extraction requires configured inference. The PDF and draft remain available.',
        503,
      );
    const source = d.source!,
      rev = source.pin!.revisionRef.id;
    const paper = await this.papers.metadata(actor, source.reviewId, rev);
    const review = await this.source(actor, source);
    let evidence = review.selections.filter((e) => e.source.revisionRef.id === rev);
    const result = await this.extractor({
      original: d.original,
      pages: paper.extractedText,
      selections: evidence.map((e) => ({
        id: e.id,
        label: e.figure?.label ?? e.text.label,
        page: e.text.page,
        quote: e.quote,
      })),
    });
    d.gaps = result.gaps;
    for (const proposal of result.claims) {
      if (
        d.candidates.some(
          (c) =>
            c.sourceStatement === proposal.statement &&
            contentHash(c.qualifiers) === contentHash(proposal.qualifiers),
        )
      )
        continue;
      const type = proposal.objectType ?? 'defined_quantity';
      const c: Candidate = {
        id: newId(),
        sourceStatement: proposal.statement,
        statement: proposal.statement,
        qualifiers: proposal.qualifiers,
        phrase: proposal.phrase ?? '',
        objectId: 'so-' + newId(),
        objectType: type,
        bindings: [],
        evidenceIds: [],
        gaps: [...proposal.gaps],
      };
      for (const b of proposal.bindings) {
        const role = roleFor(type, b.role);
        if (!role) {
          c.gaps.push('Unrecognized role ' + b.role + ' for ' + type);
          continue;
        }
        if (b.members?.length && role.shape !== 'term-or-pool') {
          c.gaps.push('Pooled terms need a pooled role: ' + b.role);
          continue;
        }
        const binding = await this.term(actor, type, b.role, b);
        c.bindings.push({
          ...binding,
          role: b.role,
          members: await Promise.all((b.members ?? []).map((m) => this.term(actor, type, b.role, m))),
        });
      }
      c.extractedBindings = clone(c.bindings);
      const operands: Partial<Record<'component-fold' | 'total-fold', Selection>> = {};
      for (const item of proposal.evidence) {
        let e = item.selectionId ? evidence.find((s) => s.id === item.selectionId) : undefined;
        if (!e && !item.selectionId) {
          const match = locateQuote(paper.extractedText, item);
          if (match) {
            const updated = await this.papers.saveSelection(actor, source.reviewId, rev, match);
            evidence = updated.selections.filter((s) => s.source.revisionRef.id === rev);
            e = evidence.find(
              (s) =>
                !s.figure &&
                s.quote === match.quote &&
                s.text.page === match.text.page &&
                s.text.firstLine === match.text.firstLine &&
                s.text.startColumn === match.text.startColumn &&
                s.text.label === match.text.label,
            );
          }
        }
        if (!e) {
          c.gaps.push('Review missing or ambiguous evidence: ' + (item.label ?? item.quote ?? 'selection'));
          continue;
        }
        if (!c.evidenceIds.includes(e.id)) c.evidenceIds.push(e.id);
        if (item.purpose) operands[item.purpose] = e;
      }
      if (!c.evidenceIds.length) c.gaps.push('No verified source passage.');
      const component = operands['component-fold'],
        total = operands['total-fold'];
      if (
        component &&
        total &&
        component.id !== total.id &&
        proposal.comparison &&
        component.text.page === total.text.page &&
        component.text.firstLine === total.text.firstLine &&
        component.text.lastLine === total.text.lastLine
      ) {
        const numeric = (e: Selection) =>
          /^[+]?\d+(?:\.\d+)?$/.test(e.quote.trim()) ? Number(e.quote) : NaN;
        const a = numeric(component),
          b = numeric(total);
        if (a > 0 && b > 0) {
          const operands = new Map([
            ['a', a],
            ['b', b],
          ]);
          const calc = new StandardOperatorRegistry().invoke(
            { op: 'divide', lhs: 'a', rhs: 'b', into: 'value' },
            { get: (k) => operands.get(k), has: (k) => operands.has(k), snapshot: () => ({ a, b }) },
          );
          if (calc.ok) {
            c.comparison = proposal.comparison;
            c.derivation = {
              component: component.id,
              total: total.id,
              value: Number(calc.result.updates.value),
            };
          }
        }
      }
      if ((component || total) && !c.derivation)
        c.gaps.push('Review the component and total fold changes against the same comparison and table row.');
      d.candidates.push(c);
    }
    if (!d.selected && d.candidates[0]) d.selected = d.candidates[0].id;
  }
  async apply(actor: string, scope: Scope, requestId: string, edit: PaperEdit) {
    const digest = contentHash(edit);
    const { draft = this.blank(actor, scope) } = await this.load(actor, scope);
    const replay = (d: WorkingDraft) => {
      const prior = Object.hasOwn(d.receipts, requestId) ? d.receipts[requestId] : undefined;
      if (prior && prior !== digest)
        throw new AgentRuntimeError('Request identifier reused for another edit.', 409);
      return !!prior;
    };
    if (replay(draft)) return this.view(actor, scope);
    if (draft.version !== edit.expectedVersion)
      throw new AgentRuntimeError('Draft changed. Reload before editing.', 409);
    const next = clone(draft);
    if (edit.original) {
      if (next.original && next.original !== edit.original)
        fail('The original wording is already retained. Edit the reviewed statement instead.');
      next.original = edit.original;
    }
    delete next.prepared;
    if (edit.operation === 'retain-paper-wording') {
      if (!next.original) fail('Supply the original wording.');
    } else if (edit.operation === 'select-paper-source') {
      const selected = edit.reviewId
        ? await this.papers.get(actor, edit.reviewId)
        : await this.papers.select(actor, { method: edit.method!, value: edit.value! });
      const review = edit.reviewId ? selected : await this.papers.acquire(actor, selected.id);
      const pin = edit.revision
        ? review.versions.find((v) => v.revisionRef.id === edit.revision)
        : review.versions.at(-1);
      if (edit.revision && !pin) throw new SourceUnavailable();
      if (
        next.source?.pin &&
        next.candidates.length &&
        (!pin || contentHash(next.source.pin) !== contentHash(pin))
      )
        fail('Open a new draft for a different source version.');
      next.source = { reviewId: review.id, ...(pin ? { pin } : {}) };
      if (edit.extract && pin) {
        try {
          await this.extract(actor, next);
        } catch (error) {
          if ((error as { status?: number }).status !== 503) throw error;
          next.gaps = [(error as Error).message];
        }
      }
    } else if (edit.operation === 'extract-paper-claims') await this.extract(actor, next);
    else if (edit.operation === 'add-paper-claim') {
      if (!next.source?.pin) fail('Choose a PDF first.');
      const id = newId();
      next.candidates.push({
        id,
        sourceStatement: '',
        statement: edit.statement!,
        qualifiers: [],
        objectId: 'so-' + newId(),
        objectType: 'defined_quantity',
        phrase: '',
        bindings: [],
        evidenceIds: [],
        gaps: [],
      });
      next.selected = id;
    } else if (edit.operation === 'prepare-paper-selection') {
      const items = edit.items ?? [];
      if (!next.source?.pin || !items.length) fail('Choose findings for review.');
      for (const id of items) {
        const c = next.candidates.find((c) => c.id === id || c.broader?.id === id);
        if (!c || !c.evidenceIds.length || !items.includes(c.id))
          fail(
            'Each selected finding needs reviewed evidence and each broader claim needs its source finding.',
          );
      }
      next.prepared = { version: next.version + 1, items };
    } else {
      const c =
        next.candidates.find((c) => c.id === edit.candidateId) ?? fail('Choose a candidate from this draft.');
      next.selected = c.id;
      if (edit.operation === 'edit-paper-claim') {
        if (edit.statement) c.statement = edit.statement;
        if (edit.phrase) c.phrase = edit.phrase;
        if (edit.evidenceIds) {
          const available = (await this.view(actor, scope)).evidence;
          if (edit.evidenceIds.some((id) => !available.some((e) => e.id === id)))
            throw new SourceUnavailable();
          c.evidenceIds = edit.evidenceIds;
          if (
            c.derivation &&
            ![c.derivation.component, c.derivation.total].every((id) => c.evidenceIds.includes(id))
          )
            delete c.derivation;
        }
        if (edit.bindingId) {
          const binding =
            c.bindings.find(
              (b) => b.id === edit.bindingId || b.members.some((m) => m.id === edit.bindingId),
            ) ?? fail('Binding unavailable.');
          const term =
            binding.id === edit.bindingId ? binding : binding.members.find((m) => m.id === edit.bindingId)!;
          if (edit.term || edit.curie) {
            const value = await this.term(actor, c.objectType, binding.role, {
              term: edit.term ?? term.term,
              surface: edit.surface ?? term.surface,
              ...(edit.curie ? { curie: edit.curie } : {}),
            });
            if (edit.curie && !value.reference)
              fail('Choose an identifier returned by this role’s ontology resolver.');
            delete term.reference;
            term.term = value.term;
            if (value.reference) term.reference = value.reference;
          }
          if (edit.surface) term.surface = edit.surface;
        }
      } else if (edit.operation === 'draft-paper-generalization')
        c.broader = {
          id: c.broader?.id ?? newId(),
          statement: edit.statement!,
          range: edit.range!,
          relation: 'generalizes',
          assertionId: c.id,
        };
      else fail('Unknown paper draft operation.');
    }
    for (const candidate of next.candidates) {
      candidate.mentions = {
        statement: claimMentions(candidate.statement, candidate.bindings),
        phrase: claimMentions(candidate.phrase, candidate.bindings),
      };
    }
    next.version++;
    Object.defineProperty(next.receipts, requestId, {
      value: digest,
      enumerable: true,
      configurable: true,
      writable: true,
    });
    await retryRecordDecision(
      this.ctx.store,
      { actorId: actor, message: 'Update private paper claim draft', input: { id: next.id, requestId } },
      async () => {
        const current = await this.load(actor, scope);
        if (current.draft && replay(current.draft)) return;
        if (
          current.record &&
          !(await this.ctx.authorizationService.canAccess(actor, 'write', current.record))
        )
          throw new SourceUnavailable();
        if ((current.draft?.version ?? 0) !== draft.version)
          throw new AgentRuntimeError('Draft changed. Reload before editing.', 409);
        if (next.source) await this.source(actor, next.source);
        const envelope = { recordId: next.id, schemaId: schema, payload: next };
        const stored = current.record
          ? await this.ctx.store.update({ envelope, expectedSha: token(current.record)! })
          : await this.ctx.store.create({ envelope });
        if (!stored.success || !stored.envelope) throw new Error(stored.error ?? 'Could not save draft.');
        if (
          !current.record &&
          !(await this.ctx.authorizationService.ensureOwnerPolicy(stored.envelope, actor))
        )
          throw new SourceUnavailable();
      },
    );
    return this.view(actor, scope);
  }
}
