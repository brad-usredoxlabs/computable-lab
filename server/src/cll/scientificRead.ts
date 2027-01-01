import type { ReadView } from '../security/SourceReadService.js';
import { object } from '../revisions/RecordRevisionService.js';
import { termKey } from '../knowledge/paper/PaperSearchTerms.js';
import { activityMapping } from '../knowledge/activityMapping.js';
import { conceptIndex } from './concepts.js';
import { stateReader, type StatePublication } from './state.js';
import { readPins, ProjectionError, visibleData } from './liveTables.js';
import type { Reference } from './ast.js';

type Row = Awaited<ReturnType<typeof readPins>>[number];
const stamp = ({ recordId, revision }: Row) => ({ recordId, revision });
const list = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const refId = (r: unknown) => String(object(r).id ?? '');
const active = (r: Row) => object(r.payload).status !== 'retracted';
const materialKinds = ['material', 'material-instance', 'material-spec', 'vendor-product'];
export const knowledgeKinds = ['claim', 'assertion', 'evidence'];

export function linkedEvidence(records: Row[], claimId: string) {
  const assertions = records.filter(
    (r) =>
      active(r) && object(r.payload).kind === 'assertion' && refId(object(r.payload).claim_ref) === claimId,
  );
  const ids = new Set([claimId, ...assertions.map((r) => r.recordId)]);
  const evidence = records.filter((r) => {
    const p = object(r.payload);
    return (
      p.kind === 'evidence' &&
      active(r) &&
      ['supports', 'refutes', 'assesses'].some((k) => list(p[k]).some((v) => ids.has(refId(v))))
    );
  });
  return { assertions, evidence };
}

function knowledge(view: ReadView, records: Row[], target: string | Reference) {
  const byId = new Map(records.map((r) => [r.recordId, r]));
  const { groups, owners } = conceptIndex(view, records);
  const name = typeof target === 'string' ? termKey(target) : undefined;
  const key = typeof target === 'string' ? '' : target.value;
  const concept = owners.get(key) ?? groups.get(key);
  const matches = (id: string) =>
    id === key || (!!concept && (id === concept.id || owners.get(id) === concept));
  const rows: unknown[] = [];
  for (const row of records) {
    const p = object(row.payload);
    if (!active(row)) continue;
    if (p.kind === 'material') {
      for (const v of list(p.activities)) {
        const activity = object(visibleData(view, v));
        if (!activity.term) continue;
        const mapping = activityMapping(activity);
        if (name ? mapping.targetKey === name : matches(row.recordId) || matches(refId(activity.term)))
          rows.push({ ...stamp(row), material: p.name, activity, mapping });
      }
    }
    if (p.kind !== 'claim') continue;
    const subject = visibleData(view, p.subject),
      obj = visibleData(view, p.object);
    if ((p.subject && !subject) || (p.object && !obj)) continue;
    const semantic = byId.get(refId(obj));
    const title =
      semantic && object(semantic.payload).kind === 'semantic-object'
        ? object(semantic.payload).title
        : undefined;
    const mapping = activityMapping(p, typeof title === 'string' ? title : undefined);
    if (
      name
        ? mapping.targetKey !== name
        : row.recordId !== key && !matches(refId(subject)) && !matches(refId(obj))
    )
      continue;
    const { assertions, evidence } = linkedEvidence(records, row.recordId);
    rows.push({
      ...stamp(row),
      statement: p.statement,
      subject,
      predicate: p.predicate,
      object: obj,
      ontologySource: p.ontologySource,
      mapping,
      assertions: assertions.map((r) => {
        const a = object(r.payload);
        return {
          ...stamp(r),
          statement: a.statement,
          scope: a.scope,
          context_refs: a.context_refs,
          outcome: a.outcome,
          qualifiers: a.qualifiers,
        };
      }),
      evidence: evidence.map((r) => {
        const e = object(r.payload);
        return {
          ...stamp(r),
          supports: e.supports,
          refutes: e.refutes,
          assesses: e.assesses,
          sources: e.sources,
        };
      }),
    });
  }
  return { entries: rows, gaps: rows.length ? [] : ['no-visible-knowledge'] };
}

function history(view: ReadView, rows: Row[], topic: string, target: Reference) {
  const records: StatePublication['records'] = rows.map((r) => {
    const p = object(r.payload);
    return {
      ...p,
      id: r.recordId,
      name: String(p.name ?? p.title ?? r.recordId),
      revision: r.revision,
    } as StatePublication['records'][number];
  });
  // Older outputs carry a back-reference. Reviewed derivations can also point
  // at pre-existing instances. Only infer a reverse link when it is unique.
  const producers = new Map<string, string[]>();
  for (const r of records)
    if (r.kind === 'material-derivation')
      for (const output of r.outputs) producers.set(output.id, [...(producers.get(output.id) ?? []), r.id]);
  for (const r of records)
    if (r.kind === 'material-instance' && !r.derivation_ref) {
      const choices = producers.get(r.id);
      if (choices?.length === 1) r.derivation_ref = { kind: 'record', id: choices[0]! };
      else if (choices?.length) r.derivation_ref = { kind: 'record', id: '' };
    }
  let budget = 10000;
  const result = stateReader({
    snapshot: view.commit || 'current',
    project: 'current',
    asOf: new Date().toISOString(),
    records,
    aliases: {},
    origins: [],
    declarations: [],
    observations: [],
    denominators: [],
  }).inspect(topic, target, (n = 1) => {
    if ((budget -= n) < 0) throw new ProjectionError('Too many lineage links.');
  });
  if (!result) throw new ProjectionError('Material history unavailable.');
  return result;
}

export async function scientificRead(
  view: ReadView,
  topic: string,
  target: string | Reference,
  limit: number,
  pin: (sources: { recordId: string; revision: string }[]) => Promise<void>,
) {
  const kinds =
    topic === 'KNOWLEDGE'
      ? [...materialKinds, ...knowledgeKinds, 'semantic-object']
      : ['material', 'material-spec', 'material-instance', 'material-derivation', 'protocol', 'event-graph'];
  const records = await readPins(
    view,
    [...view.ids].filter((id) => kinds.includes(view.entries.get(id)?.kind ?? '')).sort(),
  );
  const result =
    topic === 'KNOWLEDGE'
      ? knowledge(view, records, target)
      : typeof target === 'string'
        ? null
        : history(view, records, topic, target);
  if (!result) throw new ProjectionError('Expected an accessible record.');
  if (records.length) await pin(records.map(stamp));
  return {
    rows: result.entries.slice(0, limit).map((r) => visibleData(view, r)),
    partial: result.entries.length > limit,
    ...(view.commit ? { snapshot: view.commit } : {}),
    hint: {
      gaps: result.gaps,
      scope: 'Visible records only. Grouping does not establish equivalence or experimental efficacy.',
    },
  };
}
