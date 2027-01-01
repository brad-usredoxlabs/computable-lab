// Read projection of already authorized, revision-pinned records. The host
// supplies evidence and temporal coverage; the language cannot mint either.
import type { Reference } from './ast.js';
import type { ParsedCompositionEntry as Component } from '../materials/composition.js';

type Ref = { kind: 'record'; id: string };
type Entry = Pick<Component, 'role' | 'participation' | 'concentration' | 'source'> & {
  component_ref: Component['componentRef'];
  concentration_range?: Component['concentrationRange'];
  composition?: Entry[];
};
type Pinned = { id: string; name: string; revision: string };
type MaterialRecord = Pinned &
  (
    | {
        kind: 'material-instance';
        material_spec_ref?: Ref;
        derivation_ref?: Ref;
        parent_material_instance_ref?: Ref;
      }
    | { kind: 'material-spec'; formulation?: { composition?: Entry[] } }
    | {
        kind: 'material-derivation';
        derivation_type: string;
        inputs: Ref[];
        outputs: Ref[];
        protocol_ref?: Ref;
        source_event_graph_ref?: Ref;
      }
    | { kind: 'protocol' | 'event-graph' | 'material' }
  );
type ClaimValue =
  | { type: 'decimal'; value: string; unit: string }
  | { type: 'text'; value: string }
  | { type: 'boolean'; value: boolean }
  | { gap: string };
export interface Claim {
  id: string;
  revision: string;
  subject: string;
  property: string;
  value: ClaimValue;
  scope: string;
  valid: { at: string } | { milestone: string };
  recordedAt: string;
  evidence: string[];
  role: 'required' | 'desired' | 'planned' | 'observed' | 'adjudicated';
  basis: 'statement' | 'record' | 'measurement' | 'publication' | 'convention' | 'calculation' | 'prediction';
  resolution: 'bound' | 'open' | 'ambiguous' | 'conflicting' | 'unsupported';
  authority: 'proposed' | 'confirmed' | 'approved' | 'superseded';
  dependencies: string[];
  assumption?: boolean;
  model?: {
    id: string;
    version: string;
    inputs: string[];
    assumptions: string[];
    conditions: string[];
    uncertainty: string | null;
  };
  adoption?: {
    decision: string;
    version: string;
    scope: string;
    effectiveFrom: string;
    effectiveUntil: string;
  };
}
export interface StatePublication {
  snapshot: string;
  project: string;
  asOf: string;
  // At most one revision per identity in this knowledge snapshot.
  records: MaterialRecord[];
  aliases: Record<string, string>;
  // A lineage terminates only at an explicitly documented source.
  origins: string[];
  declarations: { name: string; claims: Claim[]; complete: boolean }[];
  observations: {
    subject: string;
    revision: string;
    evidence: string[];
    composition: Entry[];
    complete: boolean;
  }[];
  denominators: { subject: string; revision: string; path: string; basis: 'final' | 'starting' }[];
}
type Inspection = { entries: unknown[]; gaps: string[] };
export interface StateReader {
  asOf: string;
  snapshot: string;
  project: string;
  inspect: (topic: string, target: string | Reference, charge: (cost?: number) => void) => Inspection | null;
}
function index<T extends { id: string }>(items: T[]) {
  const result = new Map<string, T>();
  for (const item of items) {
    if (!item.id || result.has(item.id)) throw new Error('Invalid or ambiguous state identity');
    result.set(item.id, item);
  }
  return result;
}
const identity = ({ id, name, revision, kind }: MaterialRecord) => ({ id, name, revision, kind });
const instant = (s: string) => (/(Z|[+-]\d\d:\d\d)$/.test(s) ? Date.parse(s) : NaN);

function facts(
  p: StatePublication,
  topic: string,
  name: string,
  charge: (n?: number) => void,
): Inspection | null {
  const declarations = p.declarations.filter((d) => d.name === name);
  if (declarations.length !== 1) return null;
  const { claims, complete } = declarations[0]!;
  charge(claims.length);
  const byId = index(claims);
  const gaps = new Set<string>();
  if (!complete) gaps.add('incomplete-coverage');
  const cache = new Map<string, Claim>();
  const active = new Set<string>();
  function resolve(c: Claim): Claim {
    charge();
    const known = cache.get(c.id);
    if (known) return known;
    const gap = (reason: string): Claim => ({
      ...c,
      value: { gap: reason },
      resolution: 'unsupported',
      authority: 'proposed',
    });
    if (active.has(c.id) || active.size >= 32) return gap('unsupported-dependency');
    active.add(c.id);
    const model = c.model;
    const deps = [...c.dependencies, ...(model?.inputs ?? []), ...(model?.assumptions ?? [])];
    let result = c;
    if (
      !c.scope ||
      !c.revision ||
      !c.subject ||
      !c.property ||
      !c.evidence.length ||
      !Number.isFinite(instant(c.recordedAt)) ||
      ('at' in c.valid ? !Number.isFinite(instant(c.valid.at)) : !c.valid.milestone)
    )
      result = gap('missing-evidence');
    else if (
      c.basis === 'prediction' &&
      (!model?.id ||
        !model.version ||
        !model.inputs?.length ||
        !Array.isArray(model.assumptions) ||
        !model.conditions?.length ||
        model.uncertainty === undefined ||
        c.role === 'observed')
    )
      result = gap('unsupported-prediction');
    else if (c.basis === 'publication' && c.authority === 'approved') {
      // A citation alone cannot adopt a lab rule.
      result = { ...c, authority: 'proposed' };
    } else if (c.basis === 'convention') {
      const a = c.adoption,
        at = instant(p.asOf);
      const adopted =
        a?.decision &&
        a.version &&
        a.scope === c.scope &&
        a.scope === p.project &&
        instant(a.effectiveFrom) <= at &&
        at < instant(a.effectiveUntil);
      if (c.authority !== 'superseded' && !adopted) result = { ...c, authority: 'proposed' };
    }
    charge(deps.length);
    if (
      deps.some((id) => {
        const input = byId.get(id);
        if (!input) return true;
        const resolved = resolve(input);
        return (
          resolved.resolution !== 'bound' ||
          'gap' in resolved.value ||
          resolved.authority === 'superseded' ||
          (resolved.basis === 'convention' && resolved.authority !== 'approved') ||
          (model?.assumptions?.includes(id) && resolved.authority === 'proposed')
        );
      })
    )
      result = gap('unsupported-dependency');
    active.delete(c.id);
    cache.set(c.id, result);
    return result;
  }
  const assumptions = new Set(claims.flatMap((c) => c.model?.assumptions ?? []));
  const selected = claims.filter(
    (c) => topic === 'FACTS' || c.assumption || c.basis === 'convention' || assumptions.has(c.id),
  );
  const entries = selected.map((c) => {
    const fact = resolve(c);
    if (fact.resolution !== 'bound' || 'gap' in fact.value) gaps.add('unresolved-claim');
    if (topic === 'FACTS') return fact;
    charge(claims.length);
    return {
      ...fact,
      affected: claims
        .filter(
          (other) =>
            other.dependencies.includes(c.id) ||
            other.model?.assumptions?.includes(c.id) ||
            other.model?.inputs?.includes(c.id),
        )
        .map((other) => other.id),
    };
  });
  return { entries, gaps: [...gaps] };
}

export function stateReader(publication: StatePublication): StateReader {
  const p = structuredClone(publication);
  if (!p.snapshot || !p.project || !Number.isFinite(instant(p.asOf)))
    throw new Error('Unpinned state snapshot');
  const records = index(p.records);
  if (p.records.some((r) => !r.revision)) throw new Error('Unpinned state record');
  const origins = new Set(p.origins);
  const denominators = new Map<string, string>();
  for (const item of p.denominators) {
    const key = JSON.stringify([item.subject, item.revision, item.path]);
    if (denominators.has(key)) throw new Error('Ambiguous denominator');
    denominators.set(key, item.basis);
  }
  return {
    asOf: p.asOf,
    snapshot: p.snapshot,
    project: p.project,
    inspect(topic, target, charge) {
      if (typeof target === 'string') return facts(p, topic, target, charge);
      const id =
        target.form === 'key'
          ? target.value
          : Object.hasOwn(p.aliases, target.value)
            ? p.aliases[target.value]
            : undefined;
      const root = id ? records.get(id) : undefined;
      if (!root) return null;
      const gaps = new Set<string>();
      const entries: unknown[] = [];
      function lookup(ref: Ref) {
        const record = ref.kind === 'record' ? records.get(ref.id) : undefined;
        if (!record) gaps.add('unavailable-evidence');
        return record;
      }
      function pin(ref: Ref | undefined, kind: MaterialRecord['kind']) {
        if (!ref) return null;
        const record = lookup(ref);
        if (record?.kind !== kind) {
          gaps.add('unavailable-evidence');
          return null;
        }
        return identity(record);
      }
      const active = new Set<string>();
      function lineage(record: MaterialRecord, depth: number): unknown {
        charge();
        if (depth >= 32 || active.has(record.id)) {
          gaps.add(depth >= 32 ? 'depth-limit' : 'lineage-cycle');
          return null;
        }
        if (
          record.kind === 'material-instance' &&
          origins.has(record.id) &&
          !record.derivation_ref &&
          !record.parent_material_instance_ref
        )
          return identity(record);
        active.add(record.id);
        const next = (ref: Ref) => {
          const item = lookup(ref);
          return item ? lineage(item, depth + 1) : null;
        };
        let detail: unknown = null;
        if (record.kind === 'material-instance') {
          if (record.derivation_ref) {
            const d = lookup(record.derivation_ref);
            if (
              d?.kind === 'material-derivation' &&
              d.outputs.some((o) => o.kind === 'record' && o.id === record.id)
            )
              detail = lineage(d, depth + 1);
            else gaps.add('unverified-derivation');
          } else if (record.parent_material_instance_ref) detail = next(record.parent_material_instance_ref);
          else gaps.add('unknown-origin');
        } else if (record.kind === 'material-derivation') {
          if (!record.inputs.length) gaps.add('unknown-origin');
          if (!record.protocol_ref) gaps.add('unknown-protocol');
          if (!record.source_event_graph_ref) gaps.add('unknown-execution');
          detail = {
            transformation: record.derivation_type,
            protocol: pin(record.protocol_ref, 'protocol'),
            execution: pin(record.source_event_graph_ref, 'event-graph'),
            inputs: record.inputs.map(next),
          };
        } else if (!origins.has(record.id)) gaps.add('unknown-origin');
        active.delete(record.id);
        return { ...identity(record), history: detail };
      }
      function components(
        items: Entry[],
        subject: string,
        revision: string,
        path = '',
        depth = 0,
      ): unknown[] {
        if (depth >= 32) {
          gaps.add('depth-limit');
          return [];
        }
        return items.map((item, i) => {
          charge();
          const key = path + '/' + i;
          const amount = item.concentration ?? item.concentration_range;
          const denominator = denominators.get(JSON.stringify([subject, revision, key])) ?? null;
          if (!amount) gaps.add('unknown-quantity');
          if (amount?.unit.includes('%') && !denominator) gaps.add('unknown-denominator');
          const { component_ref, role, participation, concentration, concentration_range, source } = item;
          return {
            component_ref,
            role,
            participation,
            concentration,
            concentration_range,
            source,
            denominator,
            ...(item.composition
              ? { composition: components(item.composition, subject, revision, key, depth + 1) }
              : {}),
          };
        });
      }
      if (topic === 'HISTORY') {
        charge();
        entries.push({ ...identity(root), current: true });
      } else if (topic === 'LINEAGE' || topic === 'PROVENANCE') {
        if (root.kind === 'material-instance' || root.kind === 'material-derivation' || topic === 'LINEAGE')
          entries.push(lineage(root, 0));
        else entries.push(identity(root));
        if (topic === 'PROVENANCE') {
          charge(p.observations.length);
          for (const o of p.observations.filter((o) => o.subject === root.id)) {
            if (!o.revision || !o.evidence.length) gaps.add('missing-evidence');
            else entries.push({ observation: o.revision, evidence: o.evidence });
          }
        }
        if (topic === 'PROVENANCE' && root.kind === 'material-instance' && root.material_spec_ref)
          entries.push({ specification: pin(root.material_spec_ref, 'material-spec') });
      } else if (topic === 'COMPOSITION') {
        const spec =
          root.kind === 'material-instance' && root.material_spec_ref ? lookup(root.material_spec_ref) : root;
        if (spec?.kind === 'material-spec') {
          const items = spec.formulation?.composition;
          if (!items?.length) gaps.add('unknown-formulation');
          entries.push({
            basis: 'specified',
            subject: identity(spec),
            composition: components(items ?? [], spec.id, spec.revision),
          });
        }
        if (root.kind === 'material-instance' && root.material_spec_ref && spec?.kind !== 'material-spec')
          gaps.add('unavailable-evidence');
        if (root.kind === 'material-instance') {
          charge(p.observations.length);
          const observations = p.observations.filter((o) => o.subject === root.id);
          if (!observations.length) gaps.add('unmeasured-composition');
          for (const o of observations) {
            charge();
            if (!o.evidence.length || !o.revision) {
              gaps.add('missing-evidence');
              continue;
            }
            if (!o.complete || !o.composition.length) gaps.add('partial-composition');
            entries.push({
              basis: 'observed',
              subject: identity(root),
              revision: o.revision,
              evidence: o.evidence,
              composition: components(o.composition, o.subject, o.revision),
            });
          }
        } else if (root.kind !== 'material-spec') gaps.add('unknown-composition');
      } else return null;
      return { entries, gaps: [...gaps] };
    },
  };
}
