import { scientificAuthority } from '../analysis/ScientificCommitment.js';
import { resolveOperationConsent } from './OperationConsent.js';
import type { PublicationTicket } from '../knowledge/paper/claimTypes.js';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { AppContext } from '../server.js';
import { withFileLock } from '../repo/withFileLock.js';
import { contentHash, object } from '../revisions/RecordRevisionService.js';
import { AgentRuntimeError, AgentTaskRuntime } from './AgentTaskRuntime.js';
import { projectAgentTask } from './TaskProjection.js';
import type { AgentTaskState, ConversationBinding, RuntimeCommand } from './types.js';
import type { PaperEdit } from '../knowledge/paper/PaperClaimDraft.js';
import { saveTargetSet, type TargetSetSaveRequest } from '../knowledge/paper/TargetSet.js';
import type { NativeReadTools } from '../ai/NativeReadTools.js';

const startSchema = 'https://computable-lab.com/schema/computable-lab/workflow/paper-intake.schema.yaml';
type Entry = {
  binding?: ConversationBinding;
  requestId?: string;
  original?: string;
  taskOwner?: { conversationId: string; taskId: string };
  projectId?: string;
  runId?: string;
};
export class PaperIntakeTaskService {
  static compositionInputSchema = startSchema;
  private runtime: AgentTaskRuntime;
  constructor(
    private ctx: AppContext,
    private root: string,
    private actor: string,
  ) {
    this.runtime = new AgentTaskRuntime(ctx, root, actor);
  }
  private get drafts() {
    if (!this.ctx.paperClaimDrafts) throw new AgentRuntimeError('Paper Intake is unavailable.', 503);
    return this.ctx.paperClaimDrafts;
  }
  private async command(state: AgentTaskState, command: RuntimeCommand) {
    return (
      await this.runtime.command(state.conversationId, {
        commandId: randomUUID(),
        expectedRevision: state.revision,
        command,
      })
    ).state;
  }
  private owner(s: AgentTaskState) {
    const task = s.tasks.find((t) => t.taskId === s.activeTaskId),
      action = task?.actions.find((a) => a.actionId === task.currentActionId);
    if (!task || action?.adapterId !== 'paper-intake' || action.status !== 'pending')
      throw new AgentRuntimeError('Open the active paper draft.');
    const scope = {
      conversationId: s.conversationId,
      taskId: task.taskId,
      ...(typeof action.input.projectId === 'string' ? { projectId: action.input.projectId } : {}),
      ...(typeof action.input.runId === 'string' ? { runId: action.input.runId } : {}),
    };
    return { task, action, scope };
  }
  private async authorizedScope(scope: { projectId?: string | undefined; runId?: string | undefined }) {
    for (const [key, id] of Object.entries(scope).filter(([k]) => k === 'projectId' || k === 'runId')) {
      if (!id) continue;
      const r = await this.ctx.store.get(id);
      const kinds = key === 'projectId' ? ['study', 'project'] : ['run', 'planned-run', 'execution-run'];
      if (
        !r ||
        !kinds.includes(String(object(r.payload).kind)) ||
        !(await this.ctx.authorizationService.canAccess(this.actor, 'read', r))
      )
        throw new AgentRuntimeError('Origin unavailable.', 404);
    }
  }
  async start(raw: unknown) {
    const input = raw as Entry;
    if (!this.ctx.validator.validate(raw, startSchema).valid)
      throw new AgentRuntimeError('Invalid paper intake entry.', 400);
    const initial = input.taskOwner
      ? await this.runtime.get(input.taskOwner.conversationId)
      : await this.runtime.attach({ binding: input.binding! });
    return withFileLock(
      join(this.root, '_tasks', this.actor, initial.conversationId + '.paper.lock'),
      async () => {
        let state = await this.runtime.get(initial.conversationId);
        if (input.taskOwner && state.activeTaskId !== input.taskOwner.taskId)
          throw new AgentRuntimeError('Original conversation task changed.');
        if (!state.activeTaskId)
          state = await this.command(state, {
            type: 'start-task',
            requestId: input.requestId!,
            prompt: input.original ?? 'Review claims from a paper',
            context: { originRoute: '/literature/paper-intake', surface: 'literature', editorContext: {} },
          });
        const task = state.tasks.find((t) => t.taskId === state.activeTaskId)!;
        if (!task.currentActionId) {
          const context = object(task.context.editorContext),
            scope = {
              projectId: input.projectId ?? (context.studyId as string | undefined),
              runId: input.runId ?? (context.runId as string | undefined),
            };
          await this.authorizedScope(scope);
          state = await this.command(state, {
            type: 'request-action',
            taskId: task.taskId,
            actionId: 'paper-' + contentHash([task.taskId, 'claims']).slice(0, 28),
            capabilityId: 'journey.paper-intake',
            surfaceId: 'paper-intake',
            input: { ...scope },
          });
        }
        const { scope, action } = this.owner(state);
        await this.authorizedScope(scope);
        if (input.original) {
          const saved = await this.drafts.apply(this.actor, scope, 'original-' + task.taskId, {
            operation: 'retain-paper-wording',
            expectedVersion: 0,
            original: input.original,
          });
          if (action.workingValues.draftVersion !== saved.draft.version) {
            state = await this.command(state, {
              type: 'update-action',
              taskId: task.taskId,
              actionId: action.actionId,
              workingValues: { draftId: saved.draft.id, draftVersion: saved.draft.version },
            });
          }
        }
        return projectAgentTask(this.ctx, state);
      },
    );
  }
  initialIntent(prompt: string) {
    const addresses = prompt.match(/https?:\/\/[^\s<>"’”]+/gi) ?? [];
    const dois = prompt.match(/10\.\d{4,9}\/[^\s<>"’”]+/gi) ?? [];
    const clean = (v: string) => v.replace(/[.,;]+$/, '');
    const explicit = prompt.match(/(?:claim|hypothesis)(?:\s+is)?\s*[:=]?\s*["“]([^"”]+)["”]/i)?.[1];
    if (!addresses.length && !dois.length && explicit && explicit.length <= 2000)
      return { operation: 'retain-paper-wording', expectedVersion: 0, original: explicit };
    if (addresses.length > 1 || dois.length > 1) return;
    const url = addresses[0],
      doi = dois[0];
    if ((!url && !doi) || !/(retrieve|download|ingest|import|summari[sz]e|extract|review)/i.test(prompt))
      return;
    const extract = /summari[sz]e|claims?|finding|extract/i.test(prompt);
    const claim = explicit ?? prompt;
    if (claim.length > 2000) return;
    return {
      operation: 'select-paper-source',
      expectedVersion: 0,
      method: doi && (!url || /^https?:\/\/(?:dx\.)?doi\.org\//i.test(url)) ? 'doi' : 'url',
      value: clean(url && !/^https?:\/\/(?:dx\.)?doi\.org\//i.test(url) ? url : doi!),
      original: claim,
      extract,
    };
  }
  async entrySummary(id: string) {
    const v = await this.workingAnalysis(id);
    if (!v.draft.source) return ['Paper Intake is open. Enter a DOI or upload the PDF to review its claims.'];
    if (!v.draft.source.pin) return [v.sourceMessage ?? 'Choose a PDF for this source.'];
    return ['Opened the reviewed PDF.', ...v.draft.candidates.map((c) => c.statement), ...v.draft.gaps];
  }
  async operationScope(id: string) {
    const { scope } = this.owner(await this.runtime.get(id));
    await this.authorizedScope(scope);
    return {
      organizationId: this.ctx.appConfig?.lab?.policyBundleId ?? 'POL-SANDBOX',
      ...(scope.projectId ? { projectId: scope.projectId } : {}),
      ...(scope.runId ? { runId: scope.runId } : {}),
    };
  }
  async openDrafts() {
    const rows = [];
    for (const record of await this.ctx.store.list({kind:'paper-claim-draft'})) {
      const draft = record.payload as import('../knowledge/paper/PaperClaimDraft.js').WorkingDraft;
      if(draft.ownerUserId !== this.actor || !draft.scope?.conversationId)continue;
      try {
        const state=await this.runtime.get(draft.scope.conversationId);
        if(state.activeTaskId!==draft.scope.taskId)continue;
        const {scope,task}=this.owner(state);
        await this.authorizedScope(scope);
        const {draft:visible,sourceTitle}=await this.drafts.view(this.actor,scope);
        rows.push({id:visible.id,owner:{conversationId:state.conversationId,taskId:task.taskId,actionId:task.currentActionId},route:projectAgentTask(this.ctx,state).projection.route,
          ...(visible.source?.pin ? {paper:visible.source.reviewId,paperVersion:visible.source.pin.revisionRef.id} : {}),
          title:visible.original || sourceTitle || visible.candidates[0]?.statement || 'Paper draft',
          findings:visible.candidates.length,updatedAt:task.updatedAt});
      } catch(error) {
        if (![403,404,409].includes((error as {status?:number}).status ?? 0))throw error;
      }
    }
    return {drafts:rows.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt))};
  }
  async workingAnalysis(id: string) {
    const { scope } = this.owner(await this.runtime.get(id));
    await this.authorizedScope(scope);
    // The view carries the read-only targetSetTicket: the server-computed
    // review pin for the current draft revision. Reads never save; the set
    // exists only after the deliberate native Save (saveTargetSet).
    return this.drafts.view(this.actor, scope);
  }
  async restoreRead(id: string) {
    await this.workingAnalysis(id);
    return projectAgentTask(this.ctx, await this.runtime.get(id));
  }
  async review(id: string) {
    return (await this.workingAnalysis(id)).draft.prepared ?? null;
  }
  async inspectEntry() {
    return { sources: [] };
  }
  async performOperation(id: string, raw: unknown) {
    const request = raw as {
      taskId: string;
      actionId: string;
      expectedRevision: number;
      requestId: string;
      intent: PaperEdit;
    };
    return withFileLock(join(this.root, '_tasks', this.actor, id + '.paper.lock'), async () => {
      const state = await this.runtime.get(id),
        { scope, action, task } = this.owner(state);
      if (request.requestId.startsWith('pi-') && state.revision !== request.expectedRevision)
        throw new AgentRuntimeError('Draft changed. Describe it again.',409);
      if (task.taskId !== request.taskId || action.actionId !== request.actionId)
        throw new AgentRuntimeError('The active paper task changed.');
      await this.authorizedScope(scope);
      const working = await this.drafts.apply(this.actor, scope, request.requestId, request.intent);
      // Reads by either surface use the native record. This pointer just invalidates an open reader.
      const latest = await this.runtime.get(id),
        current = this.owner(latest);
      if (current.action.actionId !== action.actionId)
        throw new AgentRuntimeError('The active paper changed. Reopen the retained draft.');
      const fresh =
        current.action.workingValues.draftVersion === working.draft.version
          ? latest
          : await this.command(latest, {
              type: 'update-action',
              taskId: task.taskId,
              actionId: action.actionId,
              workingValues: { draftId: working.draft.id, draftVersion: working.draft.version },
            });
      return {
        view: projectAgentTask(this.ctx, fresh),
        working,
        ...(['select-paper-source', 'extract-paper-claims'].includes(request.intent.operation)
          ? { notes: await this.entrySummary(id) }
          : {}),
      };
    });
  }
  async save(id: string, raw: unknown) {
    if (object(raw).operation === 'save-target-set') return this.saveTargetSet(id, raw);
    if (!this.ctx.validator.validate(raw, startSchema + '#/$defs/saveRequest').valid)
      throw new AgentRuntimeError('Invalid reviewed paper selection.', 400);
    const { taskId, actionId, operation, ...ticket } = raw as PublicationTicket & {
      taskId: string;
      actionId: string;
      operation: string;
    };
    return withFileLock(join(this.root, '_tasks', this.actor, id + '.paper.lock'), async () => {
      const state = await this.runtime.get(id),
        { scope, task, action } = this.owner(state);
      if (taskId !== task.taskId || actionId !== action.actionId)
        throw new AgentRuntimeError('The paper review belongs to a different task.', 409);
      const policy = await resolveOperationConsent(
        this.ctx,
        { component: 'paper-intake', operation },
        { actor: this.actor, scope: await this.operationScope(id), trigger: 'user-request' },
      );
      if (policy.disposition === 'blocked' || policy.commitmentRules.some((r) => r.signature))
        throw new AgentRuntimeError('The current policy does not permit this scientific Save.', 403);
      if (policy.additionalReview) {
        const target = await this.ctx.store.get(scope.projectId ?? ticket.review.draftId);
        if (
          !target ||
          !(
            await scientificAuthority(
              this.ctx,
              this.actor,
              { ...object(target.payload), recordId: target.recordId },
              policy.authority,
            )
          ).authorized
        )
          throw new AgentRuntimeError('The required scientific Save authority is unavailable.', 403);
      }
      const publication = await this.drafts.publish(this.actor, scope, ticket);
      const working = await this.drafts.view(this.actor, scope);
      const fresh = await this.runtime.get(id),
        owner = this.owner(fresh);
      if (owner.action.actionId !== actionId)
        throw new AgentRuntimeError(
          'The selection was saved. Reopen the original paper review for its receipt.',
          409,
        );
      const next =
        owner.action.workingValues.draftVersion === working.draft.version
          ? fresh
          : await this.command(fresh, {
              type: 'update-action',
              taskId,
              actionId,
              workingValues: { draftId: working.draft.id, draftVersion: working.draft.version },
            });
      return { publication, working, view: projectAgentTask(this.ctx, next) };
    });
  }
  /**
   * Native target-set Save: the only writer of evidence-backed-set records
   * from Paper Intake. Binds the actor, the conversation task and the exact
   * reviewed paper/claim/evidence revisions; acceptance rechecks them and is
   * idempotent per reviewed revision.
   */
  async saveTargetSet(id: string, raw: unknown) {
    if (!this.ctx.validator.validate(raw, startSchema + '#/$defs/targetSetSaveRequest').valid)
      throw new AgentRuntimeError('Invalid target set save request.', 400);
    const request = raw as TargetSetSaveRequest;
    return withFileLock(join(this.root, '_tasks', this.actor, id + '.paper-target-set.lock'), async () => {
      const state = await this.runtime.get(id),
        { scope, task, action } = this.owner(state);
      if (request.taskId !== task.taskId || request.actionId !== action.actionId)
        throw new AgentRuntimeError('The target set belongs to a different task.', 409);
      await this.authorizedScope(scope);
      const policy = await resolveOperationConsent(
        this.ctx,
        { component: 'paper-intake', operation: 'save-target-set' },
        { actor: this.actor, scope: await this.operationScope(id), trigger: 'user-request' },
      );
      if (policy.disposition === 'blocked' || policy.commitmentRules.some((r) => r.signature))
        throw new AgentRuntimeError('The current policy does not permit this scientific Save.', 403);
      if (policy.additionalReview) {
        const target = await this.ctx.store.get(scope.projectId ?? request.review.draftId);
        if (
          !target ||
          !(
            await scientificAuthority(
              this.ctx,
              this.actor,
              { ...object(target.payload), recordId: target.recordId },
              policy.authority,
            )
          ).authorized
        )
          throw new AgentRuntimeError('The required scientific Save authority is unavailable.', 403);
      }
      const targetSet = await saveTargetSet(this.ctx, this.actor, request);
      const fresh = await this.runtime.get(id);
      return { targetSet, view: projectAgentTask(this.ctx, fresh) };
    });
  }
  async chatContext(id: string) {
    const v = await this.workingAnalysis(id),
      d = v.draft,
      p = d.source?.pin;
    return {
      contextVersion: 1,
      proposalBasis: contentHash([d.id, d.version, v.evidence.map((e) => e.id)]),
      fields: {
        draftId: d.id,
        expectedVersion: d.version,
        original: d.original,
        selected: d.selected,
        passages: v.evidence.map(e=>({id:e.id,page:e.text.page,label:e.figure?.label??e.text.label})),
        candidates: d.candidates.map((c) => ({ id: c.id, statement: c.statement, broader: c.broader })),
        source: d.source,
        sourceStatus: v.sourceStatus,
        prepared: d.prepared,
        publications: v.publications.map((p) => ({ id: p.id, items: p.items })),
        roles: v.roles,
        gaps: d.gaps,
      },
      displayedSources: p
        ? [{ role: 'reviewed-paper', recordId: p.id, revision: p.revisionRef.id, artifacts: [] }]
        : [],
      evidenceLimits: [
        'Inspect a candidate for its scoped finding, ontology bindings, selected cells and panel. Derived ratios use group summaries; uncertainty is unknown.',
      ],
    };
  }
  async chatReadTools(id: string, snapshot?: Record<string, unknown>): Promise<NativeReadTools> {
    const expected = snapshot?.proposalBasis ?? (await this.chatContext(id)).proposalBasis;
    const verifyCurrent = async () => {
      if ((await this.chatContext(id)).proposalBasis !== expected)
        throw new AgentRuntimeError('The displayed evidence changed. Inspect the current paper draft.');
    };
    return {
      definitions: [
        {
          type: 'function',
          function: {
            name: 'inspect_paper_claim',
            description:
              'Inspect the selected finding, role and member IDs, exact quotations, figure panel, and operands for a derived share.',
            parameters: {
              type: 'object',
              additionalProperties: false,
              properties: { candidateId: { type: 'string' }, evidenceId: { type:'string' } },
            },
          },
        },
      ],
      verifyCurrent,
      execute: async (name, args) => {
        if (name !== 'inspect_paper_claim') throw new AgentRuntimeError('Unknown paper inspection.', 400);
        await verifyCurrent();
        const v = await this.workingAnalysis(id),
          c = v.draft.candidates.find((row) => row.id === (args.candidateId ?? v.draft.selected));
        if (args.candidateId && !c) throw new AgentRuntimeError('Candidate unavailable.', 404);
        const passage=args.evidenceId?v.evidence.find(e=>e.id===args.evidenceId):undefined;
        if(args.evidenceId&&!passage)throw new AgentRuntimeError('Passage unavailable in this edition.',404);
        const result = {
          selectedPassage:passage,
          candidate: c ?? null,
          evidence: c ? v.evidence.filter((e) => c.evidenceIds.includes(e.id)) : v.evidence,
          draftVersion: v.draft.version,
          gaps: v.draft.gaps,
          source: v.draft.source,
        };
        await verifyCurrent();
        return result;
      },
    };
  }
}
