import type { ReadView } from '../security/SourceReadService.js';
import { object } from '../revisions/RecordRevisionService.js';
import { ProjectionError, readPins } from './liveTables.js';
import { identityRef } from './materialSearch.js';

const kinds = ['material', 'vendor-product', 'material-spec', 'material-instance'] as const;
type Kind = (typeof kinds)[number];
type Member = {
  recordId: string;
  revision: string;
  kind: Kind;
  name: string;
  vendor?: string;
  catalogNumber?: string;
  status?: string;
};
type Group = {
  id: string;
  name: string;
  identity: string | null;
  terms: Set<string>;
  members: Member[];
  ingredientsOf: Member[];
};
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const fold = (s: string) => s.normalize('NFKC').toLowerCase();

export function conceptIndex(view: ReadView, records: Awaited<ReturnType<typeof readPins>>) {
  const groups = new Map<string, Group>();
  const owners = new Map<string, Group>();
  const group = (id: string, name: string, identity: string | null) => {
    let g = groups.get(id);
    if (!g) {
      g = { id, name: name || id, identity, terms: new Set([id]), members: [], ingredientsOf: [] };
      groups.set(id, g);
    }
    if (name) g.terms.add(name);
    return g;
  };
  function resolve(value: unknown, create = false) {
    const ref = object(value);
    const id = text(ref.id);
    if (!id) return;
    if (ref.kind === 'record') return owners.get(id);
    if (ref.kind === 'ontology') return create ? group(id, text(ref.label), id) : groups.get(id);
    return;
  }

  // Resolve concepts first, then products, specifications and finally physical instances.
  // A product may refer directly to an ontology without a local material record.
  for (const kind of kinds) {
    for (const { recordId, revision, payload } of records) {
      if (view.entries.get(recordId)?.kind !== kind) continue;
      const p = object(payload);
      const name = text(p.name) || recordId;
      let g: Group | undefined;
      if (kind === 'material') {
        const ref = object(identityRef(p.ontology_links));
        const curie = ref.kind === 'ontology' && text(ref.id);
        g = curie ? group(curie, text(ref.label) || name, curie) : group(recordId, name, null);
      } else if (p.material_ref) {
        g = resolve(p.material_ref, true);
      } else if (kind === 'material-instance') {
        g = resolve(p.material_spec_ref) ?? resolve(p.vendor_product_ref);
      }
      if (!g) continue;
      owners.set(recordId, g);
      g.members.push({
        recordId,
        revision,
        kind,
        name,
        ...(text(p.status) ? { status: text(p.status) } : {}),
        ...(text(p.vendor) ? { vendor: text(p.vendor) } : {}),
        ...(text(p.catalog_number) ? { catalogNumber: text(p.catalog_number) } : {}),
      });
      if (kind === 'material') {
        // An abbreviation in a label is a search term only. It never changes membership.
        for (const match of name.matchAll(/\(([A-Z][A-Z0-9-]{1,15})\)/g)) g.terms.add(match[1]!);
      }
      if (kind === 'material' || kind === 'vendor-product') {
        g.terms.add(name);
        g.terms.add(recordId);
        if (Array.isArray(p.synonyms)) for (const alias of p.synonyms) g.terms.add(text(alias));
        if (text(p.catalog_number)) g.terms.add(text(p.catalog_number));
      }
    }
  }

  // Membership and participation are different relations. Never inherit the mixture's stock.
  for (const { recordId, revision, payload } of records) {
    if (view.entries.get(recordId)?.kind !== 'material-spec') continue;
    const p = object(payload);
    const formulation = object(p.formulation);
    const components = Array.isArray(formulation.composition) ? formulation.composition : [];
    const refs = [formulation.solvent_ref, ...components.map((c) => object(c).component_ref)];
    for (const g of new Set(refs.map((ref) => resolve(ref)))) {
      if (g && g !== owners.get(recordId))
        g.ingredientsOf.push({ recordId, revision, kind: 'material-spec', name: text(p.name) || recordId });
    }
  }
  return { groups, owners };
}

export async function readConcepts(
  view: ReadView,
  request: { query: string } | { id: string; offset: number },
  limit: number,
  pin: (sources: { recordId: string; revision: string }[]) => Promise<void>,
) {
  // Group before limiting. readPins enforces the shared read budget and rejects incomplete snapshots.
  const ids = [...view.ids].filter((id) => kinds.some((k) => k === view.entries.get(id)?.kind)).sort();
  const records = await readPins(view, ids);
  const { groups, owners } = conceptIndex(view, records);
  function summary(g: Group) {
    const count = (kind: Kind) => g.members.filter((m) => m.kind === kind).length;
    return {
      id: g.id,
      name: g.name,
      identity: g.identity,
      materials: count('material'),
      products: count('vendor-product'),
      formulations: count('material-spec'),
      instances: count('material-instance'),
      ingredientIn: g.ingredientsOf.length,
    };
  }
  const snapshot = view.commit ? { snapshot: view.commit } : {};
  const evidence = async (selected: Group[]) => {
    const sources = selected.flatMap((g) => [...g.members, ...g.ingredientsOf]);
    const revisions = new Map(sources.map((m) => [m.recordId, m.revision]));
    if (revisions.size) await pin([...revisions].map(([recordId, revision]) => ({ recordId, revision })));
  };
  if ('id' in request) {
    const g = groups.get(request.id) ?? owners.get(request.id);
    if (!g) throw new ProjectionError('Concept unavailable.');
    await evidence([g]);
    const details = [...g.members, ...g.ingredientsOf.map((m) => ({ ...m, relation: 'ingredient-in' }))];
    const end = request.offset + limit;
    const partial = end < details.length;
    return {
      ...snapshot,
      partial,
      rows: [{ ...summary(g), records: details.slice(request.offset, end) }],
      ...(partial
        ? {
            hint: 'DESCRIBE CONCEPT @' + JSON.stringify(g.id) + ' OFFSET ' + end + ';',
          }
        : {}),
    };
  }
  const q = fold(request.query);
  const matches = [...groups.values()]
    .map((g) => {
      const names = [...g.terms].map(fold);
      return { g, exact: names.includes(q), match: names.some((n) => n.includes(q)) };
    })
    .filter((m) => m.match)
    .sort((a, b) => a.g.name.localeCompare(b.g.name) || a.g.id.localeCompare(b.g.id));
  // A specific name or synonym should not also return every mixture whose name contains it.
  const exact = matches.filter((m) => m.exact);
  const candidates = exact.length ? exact : matches;
  const selected = candidates.slice(0, limit).map((m) => m.g);
  await evidence(selected);
  return {
    ...snapshot,
    partial: candidates.length > limit,
    rows: selected.map(summary),
    hint:
      (exact.length ? 'Exact matches. ' : '') +
      'DESCRIBE CONCEPT @"id"; lists linked records. Counts cover readable records. Ingredient uses are separate.',
  };
}
