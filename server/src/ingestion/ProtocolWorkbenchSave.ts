import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import type { AppContext } from '../server.js';
import type { RecordEnvelope } from '../store/types.js';
import { contentHash, object, RecordRevisionService, revisionRef, type RevisionPayload } from '../revisions/RecordRevisionService.js';
import { promoteCandidate } from '../extract/CandidatePromoter.js';
import { loadExtractionPrompt } from '../extract/prompts/loader.js';
import { ProtocolSourceWorkbench, WORKBENCH_SCHEMA } from './ProtocolSourceWorkbench.js';
import { ProtocolWorkbenchDrafting } from './ProtocolWorkbenchDrafting.js';
import {projectProtocolBranch} from './ProtocolWorkbenchProjection.js';
import {stageLocalMethod} from '../protocol/LocalMethodSave.js';

interface SavePolicy {
  adapter: string; operation: string; protocolSchema: string; draftSchema: string; promotionSchema: string;
  familyPrefix: string; procedurePrefix: string; snapshotPrefix: string; promotionPrefix: string; promotionTimeField: string;
  familySourceType: string; procedureSourceType: string; revisionPurpose: RevisionPayload['purpose'];
  allowEditedSource: boolean; editedSourceMessage: string; handoffAdapter: string;
}
export const workbenchSavePolicy = () => parse(readFileSync(new URL('../../../config/drafting/protocol-workbench-acceptance.yaml', import.meta.url), 'utf8')) as SavePolicy;
export const protocolAttachmentPolicy = () => parse(readFileSync(new URL('../../../config/drafting/protocol-attachment.yaml', import.meta.url), 'utf8')) as { runKinds: string[]; protocolKinds: string[] };

export function stampProtocolPromotions(writes: RecordEnvelope[], acceptedAt: string) {
  const policy = workbenchSavePolicy();
  const promotions = writes.filter(write => write.schemaId === policy.promotionSchema);
  return {
    writes: writes.map(write => promotions.includes(write) ? { ...write, payload: { ...object(write.payload), [policy.promotionTimeField]: acceptedAt } } : write),
    volatileFields: Object.fromEntries(promotions.map(write => [write.recordId, [policy.promotionTimeField]])),
  };
}

export async function reviewedWorkbench(ctx: AppContext, actor: string, runId: string) {
  const visible = (who: string, record: RecordEnvelope) => ctx.authorizationService.canAccess(who, 'read', record);
  const unavailable = async (): Promise<never> => { throw new Error('Inference is unavailable in save review'); };
  return new ProtocolWorkbenchDrafting({
    extractionVersion: loadExtractionPrompt('protocol-source-family').metadata.version,
    store: ctx.store, sourceWorkbench: new ProtocolSourceWorkbench(ctx.store, visible), visible,
    validate: ctx.validator.validate.bind(ctx.validator), extract: unavailable, semantic: unavailable,
  }).get(actor, runId);
}

/** Runs only against FormDraftService's staging store. Ordinary promotion,
 * revision capture and store schema/lint gates produce the reviewed values. */
export async function stageProtocolWorkbench(ctx: AppContext, actor: string, intent: Record<string, unknown>, now: () => string) {
  const validation = ctx.validator.validate(intent, `${WORKBENCH_SCHEMA}#/$defs/saveIntent`);
  if (!validation.valid) throw new Error(`Review source context and provide a current workbench: ${JSON.stringify(validation.errors)}`);
  const run = await ctx.store.get(String(intent.runId));
  if (!run || !protocolAttachmentPolicy().runKinds.includes(String(object(run.payload).kind)) || !(await ctx.authorizationService.canAccess(actor, 'read', run))) throw new Error('Originating run is unavailable');
  const view = await reviewedWorkbench(ctx, actor, run.recordId);
  if (view.token !== intent.workbenchToken || view.stale) throw new Error('Workbench changed. Reload and review before saving.');
  if (view.authoring?.phase !== 'review' || !view.preview || !view.family || !view.candidate) throw new Error('Finish and validate the native draft before saving.');
  const policy = workbenchSavePolicy(), revisions = new RecordRevisionService(ctx.store, now);
  if (view.authoring.edited && !intent.localMethod && !policy.allowEditedSource) throw new Error(policy.editedSourceMessage);
  const sourceBranch=projectProtocolBranch(view.candidate,view.family,view.choices);
  const familyId = `${policy.familyPrefix}${contentHash([actor, view.source.id, view.authoring.candidateToken, view.authoring.familyDraftToken]).slice(0, 24)}`;
  const identity = [actor, familyId, sourceBranch.draft];
  if (sourceBranch.related.length) identity.push({steps:sourceBranch.related.flatMap(part=>part.draft.steps), calls:sourceBranch.calls});
  const procedureId = `${policy.procedurePrefix}${contentHash(identity).slice(0, 24)}`;
  const snapshotId = `${policy.snapshotPrefix}${contentHash([familyId, procedureId]).slice(0, 24)}`;
  const schemaMap = new Map([['protocol', policy.protocolSchema]]);
  const validator = { validate(draft: unknown, schema: string) {
    const result = ctx.validator.validate(draft, schema);
    return result.valid ? { ok: true as const } : { ok: false as const, errors: (result.errors ?? []).map(error => `${error.path}: ${error.message}`) };
  } };
  const save = async (envelope: RecordEnvelope, volatile: string[] = []) => {
    const prior = await ctx.store.get(envelope.recordId);
    const comparable = (payload: unknown) => {
      const copy = { ...object(payload) }; for (const key of volatile) delete copy[key]; return contentHash(copy);
    };
    if (prior) {
      if (prior.schemaId !== envelope.schemaId || comparable(prior.payload) !== comparable(envelope.payload)) throw new Error('An output changed. Start a new review.');
      if (!(await ctx.authorizationService.canAccess(actor, 'read', prior))) throw new Error('Saved output is unavailable');
      return prior;
    }
    const result = await ctx.store.create({ envelope });
    if (!result.success) throw new Error(`${result.error ?? 'Save plan refused'}: ${JSON.stringify(result.validation?.errors ?? result.lint)}`);
    return (await ctx.store.get(envelope.recordId))!;
  };
  const sourceRef = { kind: 'record', type: 'vendor-pdf', id: view.source.id };
  const branches = view.questions.map(axis => {
    const option = axis.conditions.find(condition => condition.id === view.choices[axis.axisId])!;
    return { axisId: axis.axisId, choiceId: option.id, label: option.label ?? option.id };
  });
  const promote = (draft: Record<string, unknown>, id: string, index: number) => {
    const outcome = promoteCandidate({ candidate: { target_kind: 'protocol', draft, confidence: 1, ambiguity_spans: spans },
      draftRecordId: snapshotId, candidatePath: `candidates[${index}]`, sourceArtifactRef: { kind: 'file', id: view.source.id },
      targetRecordId: id, promotionRecordId: `${policy.promotionPrefix}${contentHash([snapshotId, index]).slice(0, 24)}`, targetSchemaIdByKind: schemaMap, validator, now: () => new Date(now()),
    });
    if (!outcome.ok) throw new Error(`${outcome.code ?? 'PROMOTION_BLOCKED'}: ${outcome.reason} ${(outcome.validation_errors ?? []).join('; ')}`);
    return outcome;
  };
  const familyEnvelope = (await ctx.store.get(view.authoring.familyDraftId!))!;
  const awaitedFamilyPayload = object(familyEnvelope.payload);
  const byCandidate = awaitedFamilyPayload.ambiguity_spans_by_candidate as unknown[][] | undefined;
  const spans = (byCandidate?.[0] ?? []) as Parameters<typeof promoteCandidate>[0]['candidate']['ambiguity_spans'];
  const family = promote({ ...view.family, title: view.candidate.title, createdBy: actor,
    source: { type: policy.familySourceType, ref: sourceRef, ingestion: { candidateId: view.authoring.candidateId } },
    humanStepsText: view.source.pages.map(page => `[Page ${page.pageNumber}]\n${page.text}`).join('\n\n'),
  }, familyId, 0);
  const savedFamily = await save({ recordId: familyId, schemaId: policy.protocolSchema, payload: family.record });
  const familyRevision = await revisions.capture(savedFamily, actor, policy.revisionPurpose);
  const familyRevisionRef = revisionRef(familyRevision.recordId);
  const source = { type: policy.procedureSourceType, ref: { kind: 'record', type: 'protocol', id: familyId, revisionRef: familyRevisionRef }, ingestion: { candidateId: view.authoring.candidateId, branches } };
  // The staging store captures children first so parents reference immutable
  // revisions. Receipt indices stay in document order regardless of traversal.
  const remaining = [...sourceBranch.related];
  const related = new Map<string, {id:string; revisionRef:ReturnType<typeof revisionRef>; label:string}>();
  const children: ReturnType<typeof promote>[] = [];
  const linked = (part: Pick<typeof sourceBranch,'draft'|'calls'>) => ({
    ...part.draft, createdBy: actor, source,
    steps: part.draft.steps.map(step => {
      const call = part.calls.find(item=>item.stepId===step.stepId);
      if (!call) return step;
      const child = related.get(call.sectionId);
      if (!child) throw new Error('Review circular or unresolved procedure references before saving.');
      return {...step, procedureRef: {kind:'record',type:'protocol',...child}};
    }),
  });
  while (remaining.length) {
    const part = remaining.find(item=>item.calls.every(call=>related.has(call.sectionId)));
    if (!part) throw new Error('Review circular procedure references before saving.');
    const index = sourceBranch.related.indexOf(part);
    const draft = linked(part);
    const id = policy.procedurePrefix + contentHash([actor,familyId,part.sectionId,draft]).slice(0,24);
    const child = promote(draft,id,index+2);
    const record = await save({recordId:id,schemaId:policy.protocolSchema,payload:child.record});
    const revision = await revisions.capture(record, actor, policy.revisionPurpose);
    related.set(part.sectionId,{id,revisionRef:revisionRef(revision.recordId),label:String(child.record.title)});
    children[index]=child;
    remaining.splice(remaining.indexOf(part),1);
  }
  const procedure = promote(linked(sourceBranch), procedureId, 1);
  const savedProcedure = await save({ recordId: procedureId, schemaId: policy.protocolSchema, payload: procedure.record });
  const procedureRevision = await revisions.capture(savedProcedure, actor, policy.revisionPurpose);
  const promoted = [family,procedure,...children];
  await save({ recordId: snapshotId, schemaId: policy.draftSchema, payload: { kind: 'extraction-draft', recordId: snapshotId,
    source_artifact: { kind: 'file', id: view.source.id }, status: 'promoted', createdAt: now(),
    candidates: promoted.map(outcome => ({ target_kind: 'protocol', draft: outcome.record, confidence: 1, status: 'promoted' })),
  } }, ['createdAt']);
  for (const outcome of promoted) await save({ recordId: outcome.promotion.recordId, schemaId: policy.promotionSchema, payload: outcome.promotion }, ['promoted_at']);
  const local=intent.localMethod?await stageLocalMethod(ctx,actor,{sourceId:procedureId,sourceRevision:revisionRef(procedureRevision.recordId),source:sourceBranch.draft,working:view.preview.draft,review:object(intent.localMethod),runId:run.recordId,roles:sourceBranch.materials.map(resource=>({role:resource.id,label:resource.label,stepIds:sourceBranch.sourceSteps.filter(step=>view.candidate!.steps.find(candidate=>candidate.id===step.id)?.materials.some(material=>material===resource.id||material===resource.label)).map(step=>step.id)}))},now):{};
  return { ...(related.size ? {relatedProtocols:[...related.values()]} : {}), familyId, familyRevisionRef, familyTitle: family.record.title, familyStepCount: view.family.steps.length,
    procedureId, procedureRevisionRef: revisionRef(procedureRevision.recordId), procedureTitle: procedure.record.title, procedureStepCount: sourceBranch.draft.steps.length,...local,
    runId: run.recordId, runTitle: object(run.payload).title ?? run.recordId, sourceId: view.source.id, sourceContextCount: view.sourceContext.length, snapshotId,
  };
}
