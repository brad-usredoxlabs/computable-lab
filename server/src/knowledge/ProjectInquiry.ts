import type { RecordStore } from '../store/types.js';
import { pinOutcome } from './InquiryOutcome.js';
import { isDeepStrictEqual } from 'node:util';
import { object, RevisionError, token } from '../revisions/RecordRevisionService.js';
import type { RecordEnvelope } from '../types/RecordEnvelope.js';

function invalid(message: string): never {
  throw new RevisionError('INVALID_INQUIRY', message, 422);
}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim();
}

/** Validate one new statement against the exact prior history. Schema validation
 * on the resulting record still governs value types, vocabulary and lengths. */
export async function prepareInquiry(
  study: RecordEnvelope, proposed: Record<string, unknown>, expectedSha: string | undefined,
  actor: string | null, readSource: (id: string) => Promise<RecordEnvelope | null>,
  aiReview?: { model: string; edited: boolean; projectSha: string }, store?: RecordStore,
) {
  const before = object(study.payload).inquiry;
  if (isDeepStrictEqual(before, proposed.inquiry)) {
    if (aiReview) invalid('The proposed entry is already recorded.');
    return;
  }
  if (!actor) throw new RevisionError('IDENTITY_REQUIRED', 'Choose a user before recording project reasoning.', 401);
  if (!expectedSha || expectedSha !== token(study)) {
    throw new RevisionError('STALE_RECORD', 'Reload the project and review the latest history before saving.');
  }
  const history = before ?? [];
  const next = proposed.inquiry;
  if (!Array.isArray(history) || !Array.isArray(next) || next.length !== history.length + 1 ||
      !isDeepStrictEqual(history, next.slice(0, -1))) {
    invalid('Append one entry at a time. Earlier project reasoning must remain intact.');
  }
  const entry = object(next.at(-1));
  const prior = history.map(object);
  if (!nonempty(entry.id) || prior.some(item => item.id === entry.id) || !nonempty(entry.text)) {
    invalid('Each entry needs a new identifier and a statement.');
  }
  if (entry.aiReview !== undefined) invalid('Only the server can stamp a reviewed proposal.');
  if (entry.recordedAt !== undefined || entry.recordedBy !== undefined) {
    invalid('The server records the author and time.');
  }
  const question = prior.find(item => item.type === 'question' && item.id === entry.questionId);
  if (entry.type === 'question' ? entry.questionId !== undefined : !question) {
    invalid('Choose an existing research question for this entry.');
  }
  const related = prior.filter(item => question && item.questionId === question.id);
  const hypothesis = (id: unknown) => related.some(item => item.id === id && item.type === 'hypothesis');
  const basis = entry.basis ?? [];
  if (!Array.isArray(basis) || basis.some(id => !related.some(item => item.id === id))) {
    invalid('Supporting entries must already exist under this question.');
  }
  if (entry.revises !== undefined && (entry.type !== 'hypothesis' || !hypothesis(entry.revises) ||
      related.some(item => item.revises === entry.revises) || !nonempty(entry.rationale))) {
    invalid('Revise a current hypothesis and explain why it changed.');
  }
  if (entry.assessment !== undefined && (entry.type !== 'interpretation' ||
      !hypothesis(object(entry.assessment).hypothesisId) || (!basis.length && !entry.source))) {
    invalid('An assessment needs an interpretation, a hypothesis and supporting material.');
  }
  if (entry.source !== undefined) {
    const source = object(entry.source);
    if (!nonempty(source.recordId) || source.recordId === study.recordId || !nonempty(source.sha)) {
      invalid('Choose a separate, versioned source record.');
    }
    const record = await readSource(source.recordId);
    if (!record || source.sha === 'seed' || token(record) !== source.sha) {
      throw new RevisionError('SOURCE_UNAVAILABLE', 'The selected source changed or is unavailable. Review it again.');
    }
  }
  if (entry.outcome !== undefined) {
    if (!store || aiReview) invalid('Record a reviewed observation from a completed run.');
    Object.assign(entry, await pinOutcome(study, entry, readSource, store, actor));
  }
  proposed.inquiry = [...history, { ...entry, ...(aiReview ? { aiReview } : {}), recordedAt: new Date().toISOString(), recordedBy: actor }];
}

/** A design can evolve. The original reason for starting it remains anchored
 * to a reviewed project revision and to one recorded gap and intention. */
export async function checkExperimentIntent(
  proposed: Record<string, unknown>, existing: RecordEnvelope | null,
  readProject: (id: string) => Promise<RecordEnvelope | null>,
) {
  const link = proposed.inquiryIntent;
  const before = object(existing?.payload);
  if (link === undefined && before.inquiryIntent === undefined) return;
  if (existing) {
    if (!isDeepStrictEqual(link, before.inquiryIntent) || proposed.studyId !== before.studyId ||
        proposed.kind !== 'experiment' || proposed.recordId !== existing.recordId) {
      throw new RevisionError('INTENT_IMMUTABLE', 'Keep the original project and scientific purpose. Create a new draft for a different purpose.');
    }
    return;
  }
  const ref = object(link);
  if (proposed.kind !== 'experiment' || proposed.state !== 'draft' || !nonempty(proposed.title) ||
      !nonempty(proposed.studyId) || !nonempty(ref.decisionImpact) || ref.decisionImpact.length > 2000 ||
      !nonempty(ref.questionId) || !nonempty(ref.intentId) || !nonempty(ref.gapId)) {
    invalid('A proposed experiment needs a title, an open question, a recorded intent and a decision it could inform.');
  }
  const study = await readProject(proposed.studyId);
  if (!study || object(study.payload).kind !== 'study') {
    throw new RevisionError('PROJECT_UNAVAILABLE', 'This project is unavailable for experiment creation.', 403);
  }
  if (!nonempty(ref.studySha) || ref.studySha !== token(study)) {
    throw new RevisionError('STALE_RECORD', 'The project changed. Review the question and purpose again before creating the experiment.');
  }
  const history = object(study.payload).inquiry;
  const entries = Array.isArray(history) ? history.map(object) : [];
  const question = entries.findIndex(e => e.id === ref.questionId && e.type === 'question');
  const gap = entries.findIndex(e => e.id === ref.gapId && e.type === 'gap' && e.questionId === ref.questionId);
  const intent = entries.findIndex(e => e.id === ref.intentId && e.type === 'intent' && e.questionId === ref.questionId);
  const basis = entries[intent]?.basis;
  if (question < 0 || gap <= question || intent <= gap || !Array.isArray(basis) || !basis.includes(ref.gapId)) {
    invalid('Choose an investigation based on the selected gap in this project question.');
  }
}
