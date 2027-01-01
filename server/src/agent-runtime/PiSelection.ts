import { z } from 'zod';
import type { AppContext } from '../server.js';
import { object, token } from '../revisions/RecordRevisionService.js';
import { readRunProtocolView } from '../protocol/RunProtocolView.js';
import { readRunProtocolInspection } from '../protocol/ProtocolInspection.js';

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,160}$/);
const selection = z.union([
  z.object({kind:z.literal('document'),recordId:id,version:id.optional(),revision:z.string().optional(),page:z.number().int().positive(),part:id.optional()}).strict(),
  z
    .object({
      kind: z.enum(['study', 'material', 'run', 'vendor-pdf', 'claim', 'equipment', 'artifact-pdf', 'artifact-document', 'record']),
      recordId: id,
      projectId: id.optional(),
      revision: z.string().optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('protocol-step'),
      runId: id,
      protocolId: id,
      stepId: z.string().max(160),
      revision: z.string(),
      scopeKey: z.string(),
      boundary: z.enum(['before', 'after']),
    })
    .strict(),
]);

// Resolve only IDs from the owning surface. Never copy editor contents into a model prompt.
export async function resolvePiSelection(ctx: AppContext, actor: string, input: unknown) {
  const parsed = selection.safeParse(input);
  if (!parsed.success) return null;
  const hint = parsed.data;
  if (hint.kind === 'document') {
    const view = await ctx.sourceReads?.view({ userId: actor });
    if (!view) return null;
    const { library } = await import('../library/catalog.js');
    const { contents } = await import('../library/read.js');
    const c = await library(view);
    const item = c.entries.get(hint.recordId);
    if (!item || (hint.revision && hint.revision !== item.revision)) return null;
    const { body, pages } = await contents(view, c, item.id, hint.version, ctx);
    if (!pages.some((p) => p.pageNumber === hint.page)) return null;
    const { extractParts } = await import('../library/parts.js');
    const part = hint.part
      ? extractParts(body.version, pages, body.selections).find(
          (p) => p.id === hint.part && p.page === hint.page,
        )
      : undefined;
    if (hint.part && !part) return null;
    return {
      ...hint,
      version: body.version,
      revision: item.revision,
      label: item.title.slice(0, 140) + ' · p. ' + hint.page + (part ? ' · ' + part.label : ''),
    };
  }
  if (hint.kind === 'protocol-step') {
    const view = await readRunProtocolView(ctx, actor, hint.runId, hint.protocolId);
    const inspection = await readRunProtocolInspection(ctx, actor, hint.runId, hint.protocolId, view);
    if (!inspection || inspection.scopeKey !== hint.scopeKey || inspection.revision !== hint.revision)
      return null;
    const step = inspection.steps.find((s) => s.stepId === hint.stepId);
    if (!step) return null;
    const steps = object(view.protocol.payload).steps;
    const source = Array.isArray(steps) && steps.find((s) => object(s).stepId === step.stepId);
    return { ...hint, label: String(object(source).label ?? step.stepId).slice(0, 160), status: step.status };
  }
  if (hint.projectId) {
    const project = await ctx.store.get(hint.projectId);
    if (
      hint.kind !== 'material' ||
      !project ||
      object(project.payload).kind !== 'study' ||
      !(await ctx.authorizationService.canAccess(actor, 'read', project))
    )
      return null;
  }
  const record = await ctx.store.get(hint.recordId);
  if (!record || !(await ctx.authorizationService.canAccess(actor, 'read', record))) return null;
  const payload = object(record.payload);
  // Global catalogue materials may be viewed in multiple projects.
  if (hint.projectId && payload.studyId && payload.studyId !== hint.projectId) return null;
  const revision = token(record);
  const correctType = hint.kind === 'record' ||
    (hint.kind === 'artifact-pdf' || hint.kind === 'artifact-document'
      ? payload.kind === 'artifact' && typeof payload.artifactKind === 'string' &&
        (payload.artifactKind === 'pdf') === (hint.kind === 'artifact-pdf')
      : payload.kind === hint.kind);
  if (!correctType || !revision || (hint.revision && hint.revision !== revision)) return null;
  return { ...hint, revision, label: String(payload.name ?? payload.title ?? record.recordId).slice(0, 160) };
}

// Python receives a copy of inline rows only, never a store handle or artifact path.
export async function piAnalysisInput(ctx: AppContext, actor: string, id: string, rows: boolean) {
  if (!/^[\w-]{1,160}$/.test(id)) return null;
  const record = await ctx.store.get(id);
  if (!record || !(await ctx.authorizationService.canAccess(actor, 'read', record))) return null;
  const payload = object(record.payload);
  if (!rows) return ['measurement', 'run', 'planned-run'].includes(String(payload.kind));
  const revision = token(record);
  if (payload.kind !== 'measurement' || !revision || !Array.isArray(payload.data) || !payload.data.length) return null;
  return { id, revision, assayType: payload.assayType, rows: payload.data };
}
