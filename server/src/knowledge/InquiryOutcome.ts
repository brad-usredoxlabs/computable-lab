import { isDeepStrictEqual } from 'node:util';
import { object, token, RevisionError, RecordRevisionService } from '../revisions/RecordRevisionService.js';
import type { RecordEnvelope, RecordStore } from '../store/types.js';

type Row = Record<string, unknown>;
type Read = (id: string) => Promise<RecordEnvelope | null>;
const id = (value: unknown) => typeof value === 'string' ? value.trim() : '';
function unavailable(): never {
  throw new RevisionError('OUTCOME_UNAVAILABLE', 'Check the completed run, reviewed design and result links. A record may have changed or become unavailable.', 422);
}

// Traverse explicit links only. Never infer execution from a design, a title,
// a planned graph, or an analysis that merely belongs to the same project.
function completedIn(run: Row, studyId: string) {
  return run.status === 'completed' && (Array.isArray(run.projectIds) && run.projectIds.length
    ? run.projectIds.includes(studyId) : run.studyId === studyId);
}

async function trace(study: RecordEnvelope, intentId: string, runId: string, artifactId: string, read: Read) {
  const records: RecordEnvelope[] = [];
  async function load(key: unknown, kind: string) {
    const record = id(key) && await read(id(key));
    if (!record || !token(record) || token(record) === 'seed') unavailable();
    const p = object(record.payload);
    if (p.kind !== kind || p.retraction || ['retracted', 'superseded', 'archived'].includes(id(p.status))) unavailable();
    records.push(record);
    return p;
  }
  const run = await load(runId, 'run');
  if (!completedIn(run, study.recordId)) unavailable();
  const experiment = await load(run.experimentId, 'experiment');
  const purpose = object(experiment.inquiryIntent);
  const design = await load(object(run.localProtocolRef).id, 'local-protocol');
  const links = object(design.links);
  const basis = object(design.designBasis);
  const history = object(study.payload).inquiry;
  if (!intentId || experiment.studyId !== study.recordId || purpose.intentId !== intentId ||
      links.studyId !== study.recordId || links.experimentId !== run.experimentId ||
      basis.intentId !== intentId || basis.questionId !== purpose.questionId || basis.gapId !== purpose.gapId ||
      !Array.isArray(history) || !history.some(item => {
        const e = object(item);
        return e.type === 'intent' && e.id === intentId && e.questionId === purpose.questionId &&
          Array.isArray(e.basis) && e.basis.includes(purpose.gapId);
      })) unavailable();

  if (artifactId) {
    const output = await load(artifactId, 'analysis-output-artifact');
    const analysis = await load(object(output.runRef).id, 'analysis-run');
    if (analysis.status !== 'succeeded' || !Array.isArray(analysis.outputArtifactRefs) ||
        !analysis.outputArtifactRefs.some(ref => object(ref).id === artifactId)) unavailable();
    const inputs = [...new Set(Object.values(object(analysis.inputs)).map(ref => id(object(ref).id)))].sort();
    if (!inputs.length || inputs.length > 32) unavailable();
    let linked = false;
    for (const input of inputs) {
      const data = await load(input, 'data-reference');
      if (object(data.sourceRunRef).id === runId) linked = true;
    }
    if (!linked) unavailable();
  } else {
    if (!run.executedEventGraphId || run.executedEventGraphId === run.plannedEventGraphId) unavailable();
    const graph = await load(run.executedEventGraphId, 'event-graph');
    const parent = object(graph.links);
    if (graph.status === 'draft' || !Array.isArray(graph.events) || !graph.events.length ||
        (graph.runId && graph.runId !== runId) || (parent.runId && parent.runId !== runId) ||
        (parent.studyId && parent.studyId !== study.recordId) ||
        (parent.experimentId && parent.experimentId !== run.experimentId)) unavailable();
  }
  const pins = records.map(r => ({ recordId: r.recordId, kind: id(object(r.payload).kind), sha: token(r)! }));
  return { records, pins, questionId: purpose.questionId, titles: records.map(r => id(object(r.payload).title) || r.recordId) };
}

export async function findOutcomes(store: RecordStore, study: RecordEnvelope, input: Row, read: Read) {
  if (input.through || !id(input.intentId)) unavailable();
  const results = [];
  const artifactId = id(input.artifactId);
  for (const candidate of await store.list({ kind: 'run' })) {
    const run = object(candidate.payload);
    if (!completedIn(run, study.recordId) || !run.experimentId || !run.localProtocolRef ||
        (!artifactId && !run.executedEventGraphId)) continue;
    try {
      const { pins, titles } = await trace(study, id(input.intentId), candidate.recordId, artifactId, read);
      results.push({ pins, titles });
    } catch (err) {
      if (!(err instanceof RevisionError) || err.code !== 'OUTCOME_UNAVAILABLE') throw err;
    }
  }
  return { results };
}

export async function pinOutcome(study: RecordEnvelope, entry: Row, read: Read, store: RecordStore, actor: string) {
  if (entry.type !== 'observation' || !Array.isArray(entry.basis) || entry.basis.length !== 1 ||
      !Array.isArray(entry.outcome) || entry.source || entry.assessment || entry.revises) unavailable();
  const run = object(entry.outcome[0]);
  const result = object(entry.outcome[3]);
  const { records, pins, questionId } = await trace(study, id(entry.basis[0]), id(run.recordId),
    result.kind === 'analysis-output-artifact' ? id(result.recordId) : '', read);
  if (questionId !== entry.questionId || !isDeepStrictEqual(entry.outcome, pins)) unavailable();
  const service = new RecordRevisionService(store);
  const outcome = [];
  for (const [i, record] of records.entries()) {
    const revision = await service.capture(record, actor, 'derivation');
    outcome.push({ ...pins[i]!, revisionId: revision.recordId });
  }
  return { outcome, source: { recordId: result.recordId, sha: result.sha } };
}

export async function currentOutcome(outcome: unknown, read: Read) {
  if (!Array.isArray(outcome) || outcome.length < 4) return false;
  for (const value of outcome) {
    const pin = object(value);
    const record = await read(id(pin.recordId));
    if (!record || token(record) !== pin.sha || object(record.payload).retraction || object(record.payload).status === 'retracted') return false;
  }
  return true;
}
