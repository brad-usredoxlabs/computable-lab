import {sourceRecipe,matchSourceRecipe} from './SourceRecipe.js'
import { prepareRecordDecision } from '../transactions/recordOperation.js';
import { createHash } from 'node:crypto';
import type { RecordEnvelope, RecordStore } from '../store/types.js';
import type { ValidationResult } from '../types/common.js';
import { token, canonical } from '../revisions/RecordRevisionService.js';
import { ProtocolSourceWorkbench, type ProtocolAuthoring, type SourceWorkbench } from './ProtocolSourceWorkbench.js';
import { VPC_SCHEMA_ID } from './vendor-protocol/VendorProtocolCandidateService.js';
import type { ProtocolCandidate } from './vendor-protocol/types.js';
import type { SourceDocument } from './SourceFamilyExtractor.js';
import { projectProtocolBranch, validateSourceAnnotations, choicesComplete as complete, sourceQuestions, unmappedSourceContext, type ProtocolPreview } from './ProtocolWorkbenchProjection.js';

export const PROTOCOL_SCHEMA = 'https://computable-lab.com/schema/computable-lab/protocol.schema.yaml';
export interface AuthoringRequest {
  operation: 'extract' | 'choose' | 'draft' | 'edit' | 'preview-edit';
  task?: import('../agent-runtime/ProtocolTaskService.js').ProtocolTaskRequest;
  sourceId: string;
  sourceToken: string;
  expectedToken: string;
  choices?: Record<string, string>;
  draft?: ProtocolPreview;
}
interface DraftingDeps {
  reviewedFamily?: (actor:string, runId:string, candidateId:string, candidateToken:string) => Promise<string|undefined>;
  extractionVersion: string;
  store: RecordStore;
  sourceWorkbench: ProtocolSourceWorkbench;
  validate: (data: unknown, schema: string) => ValidationResult;
  extract: (source: SourceDocument, actor:string, revision:string) => Promise<ProtocolCandidate>;
  semantic: (candidateId: string, draftId: string) => Promise<string>;
  visible: (actor: string, record: RecordEnvelope) => Promise<boolean>;
  onCreated?: (actor: string, record: RecordEnvelope) => Promise<void>;
}
const hash = (value: unknown) => createHash('sha256').update(canonical(value)).digest('hex').slice(0, 24);

/** Coordinates the existing source store, schema validator and family pass.
 * Only candidates, extraction drafts and the workbench checkpoint are written. */
export class ProtocolWorkbenchDrafting {
  private readonly pending = new Map<string, { hash: string; result: Promise<Awaited<ReturnType<ProtocolWorkbenchDrafting['get']>>> }>();
  constructor(private readonly deps: DraftingDeps) {}

  private async read(actor: string, id: string) {
    const record = await this.deps.store.get(id);
    if (!record || !(await this.deps.visible(actor, record))) throw new Error('Record is unavailable');
    return record;
  }

  async get(actor: string, runId: string, includeSavedRecipes = false) {
    const checkpoint = await this.deps.sourceWorkbench.get(actor, runId);
    if (!checkpoint?.sourceId || checkpoint.status !== 'ready') throw new Error('Choose a saved source before extraction');
    const envelope = await this.read(actor, checkpoint.recordId);
    const source = await this.read(actor, checkpoint.sourceId);
    const sourcePayload = source.payload as { title?: string; file?: { file_name?: string }; extractedText?: SourceDocument['pages'] };
    const sourceToken = token(source);
    if (!sourceToken || !token(envelope)) throw new Error('Saved source has no version token');
    const authoring = checkpoint.authoring;
    let stale = !!authoring && (authoring.sourceToken !== sourceToken || authoring.extractionVersion !== this.deps.extractionVersion);
    let candidate: ProtocolCandidate | null = null;
    let family: ProtocolPreview | null = null;
    if (authoring?.candidateId) {
      const record = await this.read(actor, authoring.candidateId);
      candidate = record.payload as ProtocolCandidate;
      stale ||= token(record) !== authoring.candidateToken;
    }
    if (authoring?.familyDraftId) {
      const record = await this.read(actor, authoring.familyDraftId);
      stale ||= token(record) !== authoring.familyDraftToken;
      const payload = record.payload as { candidates?: Array<{ target_kind: string; draft: ProtocolPreview }> };
      family = payload.candidates?.find(entry => entry.target_kind === 'protocol')?.draft ?? null;
    }
    const choices = authoring?.choices ?? {};
    const preview = !stale && candidate && family && complete(candidate, choices) ? projectProtocolBranch(candidate, family, choices) : null;
    if (preview && authoring?.branchDraft) {
      const previous = authoring.branchDraft
      const childIds = new Set(preview.related.flatMap(part=>part.draft.steps.map(step=>step.stepId)))
      const flattened = previous.steps.some(step=>childIds.has(step.stepId))
      if (flattened && authoring.edited) stale = true
      if (!flattened) preview.draft = previous
    }
    if (includeSavedRecipes && preview?.formulations.length && candidate) {
      const text = (sourcePayload.extractedText ?? []).map(page=>page.text).join('\n\n')
      for(const item of preview.formulations){
        const recipe = sourceRecipe(candidate,text,item.name)
        const match = recipe && await matchSourceRecipe(recipe,this.deps.store,record=>this.deps.visible(actor,record))
        if (match) Object.assign(item,{saved:match.saved})
      }
    }
    return { checkpoint, token: token(envelope)!, sourceToken, source: { id: source.recordId, title: sourcePayload.title ?? source.recordId, fileName: sourcePayload.file?.file_name ?? source.recordId, pages: sourcePayload.extractedText ?? [] },
      authoring, candidate, family, sourceContext: candidate ? unmappedSourceContext(candidate, sourcePayload.extractedText ?? []) : [], questions: candidate ? sourceQuestions(candidate, choices).filter(item => item.state === 'active').map(item => item.axis) : [], choices, preview, stale, complete: !!candidate && complete(candidate, choices) };
  }

  async run(actor: string, runId: string, input: AuthoringRequest) {
    const key = `${actor}\0${runId}`;
    const identity = hash({ ...input, expectedToken: undefined });
    const pending = this.pending.get(key);
    if (pending) {
      if (pending.hash !== identity) throw new Error('Another authoring operation is already in progress');
      return pending.result;
    }
    const result = prepareRecordDecision(this.deps.store,{actorId:actor,input:{runId,input},message:'Prepare source protocol workbench'},()=>this.perform(actor,runId,input));
    this.pending.set(key, { hash: identity, result });
    try { return await result; } finally { this.pending.delete(key); }
  }

  private async save(checkpoint: SourceWorkbench, authoring: ProtocolAuthoring, expected: string, actor: string) {
    const previous = await this.deps.store.get(checkpoint.recordId);
    if (!previous || token(previous) !== expected) throw new Error('Workbench changed. Reload and review before continuing.');
    const result = await this.deps.store.update({ envelope: { ...previous, payload: { ...checkpoint, authoring } }, expectedSha: expected, actor });
    if (!result.success) throw new Error(result.error ?? 'Could not save draft checkpoint');
    return token((await this.deps.store.get(checkpoint.recordId))!)!;
  }

  private async perform(actor: string, runId: string, input: AuthoringRequest) {
    const view = await this.get(actor, runId);
    if (input.sourceId !== view.source.id || input.sourceToken !== view.sourceToken) throw new Error('Source changed. Reload and review before continuing.');
    const requestHash = hash({ ...input, expectedToken: undefined });
    if (view.token !== input.expectedToken && view.authoring?.lastRequestHash !== requestHash) throw new Error('Workbench changed. Reload and review before continuing.');
    if (!view.stale && view.authoring?.lastRequestHash === requestHash && (view.authoring.phase === 'choosing' || view.authoring.phase === 'review')) return view;
    if (!view.stale && input.operation === 'extract' && view.candidate) return view;
    if (!view.stale && input.operation === 'draft' && view.preview) return view;
    if (view.stale && input.operation !== 'extract') throw new Error('Source or family draft changed. Reload the extraction before continuing.');
    let state: ProtocolAuthoring = structuredClone(view.authoring ?? { sourceId: view.source.id, sourceToken: view.sourceToken, choices: {}, phase: 'choosing' });
    state.lastRequestHash = requestHash;
    let currentToken = view.token;
    const persist = async () => { currentToken = await this.save(view.checkpoint, state, currentToken, actor); };
    if (input.operation === 'choose') {
      if (!view.candidate) throw new Error('Extract the source first');
      const choices = input.choices ?? {};
      for (const [key, option] of Object.entries(choices)) {
        if (!(view.candidate.branchAxes ?? []).some(axis => axis.axisId === key && axis.conditions.some(condition => condition.id === option))) throw new Error(`Unknown source choice ${key}/${option}`);
      }
      const applicable = new Set(sourceQuestions(view.candidate, choices).filter(item => item.state === 'active').map(item => item.axis.axisId));
      state.choices = Object.fromEntries(Object.entries(choices).filter(([key]) => applicable.has(key)));
      delete state.branchDraft;
      delete state.edited;
      delete state.error;
      state.phase = view.family && complete(view.candidate, state.choices) ? 'review' : 'choosing';
      if (view.family && complete(view.candidate, state.choices)) state.branchDraft = projectProtocolBranch(view.candidate, view.family, state.choices).draft;
      await persist();
      return this.get(actor, runId);
    }
    if (input.operation === 'edit' || input.operation === 'preview-edit') {
      if (!view.preview || !input.draft) throw new Error('Generate the selected draft first');
      const draft: ProtocolPreview = { ...input.draft, steps: input.draft.steps.map((step, i) => ({ ...step, ordinal: i + 1 })) };
      const validation = this.deps.validate(draft, PROTOCOL_SCHEMA);
      if (!validation.valid) throw new Error(`Draft schema: ${JSON.stringify(validation.errors)}`);
      const expectedIds = new Set(projectProtocolBranch(view.candidate!, view.family!, view.choices).draft.steps.map(step => step.stepId));
      const familyIds = new Set(view.family!.steps.map(step => step.stepId));
      const editedIds = new Set(draft.steps.map(step => step.stepId));
      if (editedIds.size !== draft.steps.length || draft.steps.some(step => familyIds.has(step.stepId) && !expectedIds.has(step.stepId)) || draft.recordId !== view.preview.draft.recordId) throw new Error('Draft edits cannot introduce excluded source steps, duplicate identities or another protocol identity');
      if(input.operation==='preview-edit')return {...view,preview:{...view.preview,draft}};
      state.branchDraft = draft;
      state.edited = true;
      await persist();
      return this.get(actor, runId);
    }
    if (input.operation === 'draft' && (!view.candidate || !view.complete)) throw new Error('Answer every source question before drafting');
    state.phase = input.operation === 'extract' ? 'extracting' : 'drafting';
    delete state.error;
    if (input.operation === 'extract') state = { sourceId: view.source.id, sourceToken: view.sourceToken, extractionVersion: this.deps.extractionVersion, phase: 'extracting', choices: {}, lastRequestHash: requestHash };
    await persist();
    try {
      if (input.operation === 'extract') {
        const id = `CAN-source-${hash([actor, view.source.id, view.sourceToken, this.deps.extractionVersion])}`;
        let record = await this.deps.store.get(id);
        if (!record) {
          const candidate = await this.deps.extract(view.source,actor,view.sourceToken);
          if (candidate.source.documentId !== view.source.id) throw new Error('Extraction refers to another source document');
          const valid = this.deps.validate(candidate, VPC_SCHEMA_ID);
          const evidence = validateSourceAnnotations(candidate, view.source.pages);
          if (!valid.valid || evidence.length) throw new Error(`Extraction refused: ${JSON.stringify(valid.errors ?? [])} ${evidence.join('; ')}`);
          const saved = await this.deps.store.create({ envelope: { recordId: id, schemaId: VPC_SCHEMA_ID, payload: candidate } });
          if (!saved.success) throw new Error(saved.error ?? 'Could not save source extraction');
          record = (await this.deps.store.get(id))!;
        }
        await this.deps.onCreated?.(actor, record);
        if (!(await this.deps.visible(actor, record))) throw new Error('Source extraction is unavailable');
        state.candidateId = id;
        state.candidateToken = token(record)!;
        state.phase = 'choosing';
      } else {
        const reused = await this.deps.reviewedFamily?.(actor, runId, state.candidateId!, state.candidateToken!);
        const id = reused ?? `XDR-workbench-${hash([actor, runId, state.candidateId, state.candidateToken])}`;
        let record = await this.deps.store.get(id);
        if (reused && !record) throw new Error('Reviewed family is no longer available.');
        if (!record) {
          const savedId = await this.deps.semantic(state.candidateId!, id);
          if (savedId !== id) throw new Error('Family draft identity does not match the requested checkpoint');
          record = await this.deps.store.get(id);
        }
        if (record && !reused) await this.deps.onCreated?.(actor, record);
        if (!record || !(await this.deps.visible(actor, record))) throw new Error('Family draft was not saved');
        const family = (record.payload as { candidates: Array<{ draft: ProtocolPreview }> }).candidates[0]!.draft;
        const validation = this.deps.validate(family, PROTOCOL_SCHEMA);
        if (!validation.valid) throw new Error(`Family draft schema: ${JSON.stringify(validation.errors)}`);
        state.familyDraftId = id; state.familyDraftToken = token(record)!;
        state.branchDraft = projectProtocolBranch(view.candidate!, family, state.choices).draft;
        state.phase = 'review';
      }
      await persist();
    } catch (error) {
      state.phase = 'failed'; state.error = error instanceof Error ? error.message : 'Draft operation failed';
      await persist();
      throw error;
    }
    return this.get(actor, runId);
  }
}
