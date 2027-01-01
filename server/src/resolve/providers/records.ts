import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
/**
 * Tier 1 — existing workspace records ("local saved terms").
 *
 * Searches the record store for records whose name/label/synonyms match the
 * term, including previously-minted local concept materials. Each hit becomes
 * a `local:<recordId>` CURIE so downstream consumers treat it like any other
 * grounded term. This is what makes "prefer what the lab already has" work and
 * what the mint-gate dedups against.
 */

import type { RecordStore } from '../../store/types.js';
import type { MaterialLevel, ProviderHit, ResolveProvider } from '../types.js';

/** Record kinds searched by default, ordered roughly concept → physical. */
const DEFAULT_KINDS = [
  'material',
  'material-spec',
  'formulation',
  'material-instance',
  'aliquot',
  'vendor-product',
  'labware',
  'labware-definition',
];

const KIND_LEVEL: Record<string, MaterialLevel> = {
  material: 'concept',
  'material-spec': 'spec',
  formulation: 'spec',
  'material-instance': 'instance',
  aliquot: 'aliquot',
  'vendor-product': 'vendor-product',
};

function matchableStrings(payload: Record<string, unknown>): string[] {
  const out: string[] = [];
  // `display_name` (snake_case) is the served labware-definition field: seeded
  // labware-definition records carry it and NO name/title/label, so the tier-1
  // law must match on it (g3 D2). It extends the set after name/title/label.
  for (const key of ['name', 'title', 'label', 'display_name'] as const) {
    const v = payload[key];
    if (typeof v === 'string' && v) out.push(v.toLowerCase());
  }
  const synonyms = payload.synonyms;
  if (Array.isArray(synonyms)) {
    for (const s of synonyms) if (typeof s === 'string' && s) out.push(s.toLowerCase());
  }
  return out;
}

function firstString(...values: unknown[]): string | undefined {
  for (const v of values) {
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return undefined;
}

/**
 * Return true iff the payload structurally declares a testable formulation:
 * required structure follows the formulation-evidence declaration.
 * Kind-agnostic structural read — no schema import, no kind switch.
 */
function declaresFormulation(payload: Record<string, unknown>): boolean {
  const form = payload.formulation;
  if (typeof form !== 'object' || form === null) return false;
  const policy = parse(readFileSync(new URL('../../../../config/drafting/formulation-evidence.yaml',import.meta.url),'utf8')) as {
    alternatives:Array<{objects?:string[]; collection?:string; minimum?:number; requiredPaths?:string[]}>;
  };
  const at = (value:unknown,path:string):unknown => path.split('.').reduce<unknown>((node,key) =>
    node && typeof node === 'object' ? (node as Record<string,unknown>)[key] : undefined,value);
  return policy.alternatives.some(arm => {
    if (arm.objects) return arm.objects.every(path => { const value=at(form,path); return value !== null && typeof value === 'object'; });
    const entries = arm.collection ? at(form,arm.collection) : undefined;
    return Array.isArray(entries) && typeof arm.minimum === 'number' && entries.length >= arm.minimum &&
      Array.isArray(arm.requiredPaths) && entries.every(entry => arm.requiredPaths!.every(path => at(entry,path) !== undefined && at(entry,path) !== null));
  });
}

/** A physical stock inherits its declared formulation by an actual saved
 * specification reference. A concentration or a recipe-shaped name alone is
 * insufficient evidence. This flag never changes the stock's record identity. */
export async function recordDeclaresFormulation(store: RecordStore, payload: Record<string, unknown>): Promise<boolean> {
  if (declaresFormulation(payload)) return true;
  const ref = payload.material_spec_ref as {kind?: string; id?: string} | undefined;
  if (ref?.kind !== 'record' || typeof ref.id !== 'string') return false;
  const spec = await store.get(ref.id);
  return Boolean(spec && declaresFormulation(spec.payload as Record<string, unknown>));
}

/**
 * Build a tier-1 record provider over the given store. `kinds` overrides the
 * default kind set (e.g. when a surface restricts to labware).
 */
export function createRecordProvider(store: RecordStore, kinds: string[] = DEFAULT_KINDS, extraKinds: string[] = []): ResolveProvider {
  const searchKinds = [...new Set([...kinds, ...extraKinds])];
  return async (term, limit): Promise<ProviderHit[]> => {
    const needle = term.toLowerCase();
    const hits: ProviderHit[] = [];

    for (const kind of searchKinds) {
      let records;
      try {
        records = await store.list({ kind });
      } catch {
        continue; // a missing kind index must not sink the rest
      }
      for (const record of records) {
        const payload = record.payload as Record<string, unknown>;
        const fields = [record.recordId.toLowerCase(), ...matchableStrings(payload)];
        const matchedAlias = fields.find(f => f === needle) ?? fields.find(f => f.includes(needle));
        if (!matchedAlias) continue;
        const label = String(payload.name ?? payload.title ?? payload.label ?? payload.display_name ?? record.recordId);
        const definition = firstString(payload.definition, payload.description);
        const iri = firstString(payload.iri, payload.uri);
        hits.push({
          curie: `local:${record.recordId}`,
          label,
          namespace: 'local',
          level: KIND_LEVEL[kind] ?? 'unknown',
          matchedAlias,
          ...(definition ? { definition } : {}),
          ...(iri ? { uri: iri } : {}),
          // L2-P1-AMBIGUITY-TIER-RULE-1 u1: the record kind rides the existing
          // termKind field for the declared candidatePrecedence rule (absent, never undefined).
          ...(kind ? { termKind: kind } : {}),
          ...(await recordDeclaresFormulation(store, payload) ? { formulationDeclared: true } : {}),
        });
        if (hits.length >= limit) return hits;
      }
    }
    return hits;
  };
}
