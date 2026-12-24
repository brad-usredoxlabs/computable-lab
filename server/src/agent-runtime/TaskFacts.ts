import { savedAnswerQuestions } from '../ai/closingQuestions.js';
import { AgentRuntimeError } from './AgentTaskRuntime.js';
import type { AgentClarificationAnswer, AgentClarificationRequest, AgentResult } from '../ai/types.js';
import type { ChatTurn, RuntimeTask } from './types.js';
import { legacyClarificationFromRequests } from '../ai/clarifications.js';

type Answer = NonNullable<ChatTurn['answers']>[number];
export type AnswerBasis = {
  revision: number;
  questionTurn: string;
  draftTurn?: string;
  supersedes?: string;
  unit?: string;
};
type Confirmation = Answer & { status: 'confirmed'; sourceTurn: string; basis?: AnswerBasis };

// The turn log is the durable ledger. A replay rebuilds the current projection
// without copying the transcript, relying on a process cache or parsing prose.
export function taskFacts(task: RuntimeTask, exclude?: string) {
  const confirmed = new Map<string, Confirmation>();
  const statements: { sourceTurn: string; text: string }[] = [];
  let draft: ChatTurn | undefined;
  let invalidated = false;
  let pending: AgentClarificationRequest[] = [];
  let issuer: ChatTurn | undefined;
  const turns = [task.chatTurn, ...(task.turns ?? [])];
  for (const turn of turns) {
    if (!turn || turn.messageId === exclude || turn.actionId) continue;
    if (
      turn.purpose === 'revise' &&
      turn.prompt &&
      !turn.answers?.length &&
      turn.mode === 'preview' &&
      !turn.delivery?.result.clarificationRequests?.some((q) => q.conflictWithTurn)
    )
      statements.push({ sourceTurn: turn.messageId, text: turn.prompt });
    for (const [i, a] of (turn.answers ?? []).entries()) {
      // A rejected card value is history, never a confirmed fact. Its field
      // remains open even if sibling answers advanced the design revision.
      const decision = pending.find(q=>q.id===a.requestId)?.cllDecision;
      if (decision && (turn.phase !== 'responded' ||
          turn.delivery?.result.cllDesign?.decisions.some(d=>d.field===decision.field))) continue;
      const basis = turn.answerBases?.[i];
      if (basis?.supersedes) {
        draft = undefined;
        invalidated = true;
      }
      pending = pending.filter((q) => q.id !== a.requestId);
      confirmed.set(a.requestId, {
        status: 'confirmed',
        ...a,
        sourceTurn: turn.messageId,
        ...(basis ? { basis } : {}),
      });
    }
    if (turn.phase !== 'responded' || !turn.delivery || turn.mode === 'dialogue') continue;
    const result = turn.delivery.result;
    if (result.shorthand || result.cllDesign) {
      draft = turn;
      invalidated = false;
    }
    pending = result.clarificationRequests ?? [];
    issuer = turn;
  }
  if (!pending.length) pending = savedAnswerQuestions(issuer)?.clarificationRequests ?? [];
  const byTurn = new Map<string, Answer[]>();
  for (const { sourceTurn, requestId, value, question } of confirmed.values()) {
    const entries = byTurn.get(sourceTurn) ?? [];
    entries.push({ requestId, value, question });
    byTurn.set(sourceTurn, entries);
  }
  // Preserve chronological precedence even when updating an existing Map key.
  const answerTurns = turns
    .flatMap((t) => (t && byTurn.has(t.messageId) ? [byTurn.get(t.messageId)!] : []))
    .reverse();
  const relevant = new Set([
    task.chatTurn?.messageId,
    issuer?.messageId,
    draft?.messageId,
    ...statements.map((s) => s.sourceTurn),
    ...[...confirmed.values()].flatMap((a) => [a.sourceTurn, a.basis?.questionTurn, a.basis?.draftTurn]),
  ]);
  const sources = new Map<string, ChatTurn['sources'][number]>();
  for (const t of turns)
    if (t && relevant.has(t.messageId))
      for (const pin of t.sources) sources.set(JSON.stringify([pin.recordId, pin.revision]), pin);
  return {
    confirmed,
    statements,
    draft,
    invalidated,
    pending,
    issuer,
    answerTurns,
    sources: [...sources.values()],
  };
}

export function isDesignAnswer(answer: {requestId:string}) {
  return /^cll-[a-f0-9]{64}-/.test(answer?.requestId);
}

export function bindDecisions(task: RuntimeTask, revision: number, submitted: AgentClarificationAnswer[]) {
  const state = taskFacts(task);
  const answers: Answer[] = [],
    answerBases: AnswerBasis[] = [];
  const conflicts: AgentClarificationRequest[] = [];
  const consumed = new Set<string>();
  const questions = new Map(state.pending.map((q) => [q.id, q]));
  const design = state.draft?.delivery?.result.cllDesign;
  // An optional inventory action is never a pending scientific question.
  const offer=design?.inventory;
  const pick = submitted[0];
  if (offer && !state.pending.length && state.issuer===state.draft && submitted.length===1 && pick) {
    const refresh = pick.requestId===offer.requestId+'-refresh' && pick.value==='refresh';
    const link = pick.requestId===offer.requestId && offer.plates.some(p=>p.recordId===pick.value);
    if (refresh || link) questions.set(pick.requestId,{
      id:pick.requestId,prompt:refresh?'Refresh available plates':'Link destination plate',
      kind:'parameter',menuProvider:'choice',options:[],
    });
  }
  const designForm = !!design && questions.size > 0 &&
    state.pending.every(q => q.cllDecision?.revision === design.revision);
  for (const input of submitted) {
    if (!input || typeof input.requestId !== 'string')
      throw new AgentRuntimeError('Invalid clarification answer.', 400);
    if (designForm || isDesignAnswer(input)) {
      if (!designForm || !questions.has(input.requestId))
        throw new AgentRuntimeError('This decision is no longer open on the current design.');
      if (typeof input.value !== 'string' || !input.value.trim())
        throw new AgentRuntimeError('Enter a value for each submitted design decision.', 400);
    }
    const prior = state.confirmed.get(input.requestId);

    // A correction carries an explicit pointer to the value being replaced.
    if (input.supersedes !== undefined && input.supersedes !== prior?.sourceTurn)
      throw new AgentRuntimeError('The answer being corrected has changed. Reload the current task.');
    if (!prior || questions.has(input.requestId)) continue;
    questions.set(input.requestId, {
      id: input.requestId,
      prompt: prior.question,
      kind: 'parameter',
      options: [],
      menuProvider: 'choice',
    });
  }
  for (const [id, q] of questions) {
    const picks = submitted.filter((a) => a.requestId === id);
    if (!picks.length) continue;
    const prior = state.confirmed.get(id);
    const input = picks[0]!;
    const option = q.inspectionChoice && q.options?.find(o => o.id === input.optionId);
    if (q.inspectionChoice && !option)
      throw new AgentRuntimeError('Choose one of the available inspection options.', 400);
    const value = option ? option.label : input.value ?? input.label ?? input.optionId;
    if (typeof value !== 'string' || !value.trim()) continue;
    const conflict =
      prior &&
      prior.value !== value &&
      input.supersedes !== prior.sourceTurn &&
      q.conflictWithTurn !== prior.sourceTurn;
    if (designForm && picks.length > 1)
      throw new AgentRuntimeError('Submit one answer per design field.', 400);
    if (picks.length > 1 || conflict) {
      conflicts.push({
        ...q,
        ...(prior ? { conflictWithTurn: prior.sourceTurn } : {}),
        prompt: 'Please confirm one value. ' + (prior?.question ?? q.prompt),
      });
      continue;
    }
    const unit = q.clarifyControl?.kind === 'quantity' ? q.clarifyControl.unit : prior?.basis?.unit;
    answers.push({ requestId: id, question: prior?.question ?? q.prompt, value });
    answerBases.push({
      revision,
      questionTurn: state.issuer?.messageId ?? task.chatTurn!.messageId,
      ...(state.draft ? { draftTurn: state.draft.messageId } : {}),
      ...(unit ? { unit } : {}),
      ...(prior && prior.value !== value ? { supersedes: prior.sourceTurn } : {}),
    });
    consumed.add(id);
  }
  // Compiler cards with references and checkpoints stay with their native fold.
  const remaining = state.pending.filter((q) => !consumed.has(q.id) && !conflicts.some((c) => c.id === q.id));
  const partial =
    answers.length > 0 &&
    state.pending.every((q) => q.origin !== 'harness' && !q.pendingCheckpoint && !q.unresolvedFact);
  return { answers, answerBases, waiting: conflicts.length || partial ? [...conflicts, ...remaining] : [] };
}

export function clarificationForm(questions: AgentClarificationRequest[]): AgentResult {
  const clarification = legacyClarificationFromRequests(questions);
  return {
    success: true,
    events: [],
    clarificationRequests: questions,
    ...(clarification ? { clarification } : {}),
  };
}
