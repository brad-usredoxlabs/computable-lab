import type { Expression, Select } from './ast.js';
import type { Table } from './read.js';
import { headers, lookupKind, readKinds } from './readKinds.js';
import type { ReadView } from '../security/SourceReadService.js';
import { retrievalPolicy } from '../security/SourceReadService.js';
import { object, token } from '../revisions/RecordRevisionService.js';

export class ProjectionError extends Error {}
export function inventory(view: ReadView) {
  const counts = new Map<string, number>();
  for (const id of view.ids) {
    const kind = view.entries.get(id)?.kind;
    if (kind) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  // Public schema names are discoverable even if there are no readable instances.
  const published = readKinds().map((k) => {
    const count = counts.get(k.kind) ?? 0;
    counts.delete(k.kind);
    return { kind: k.kind, table: k.table, count, terms: k.terms };
  });
  return [...published, ...Array.from(counts, ([kind, count]) => ({ kind, table: 'records', count }))];
}

export async function readPins(view: ReadView, ids: string[]) {
  if (ids.length > retrievalPolicy.query.maxRecordReads)
    throw new ProjectionError('Too many source records. Narrow the query.');
  const records = ids.length ? await view.records(ids) : [];
  return ids.map((recordId, i) => {
    const record = records[i];
    const revision = record && token(record);
    if (!revision || record?.recordId !== recordId) throw new ProjectionError('Record snapshot unavailable.');
    return { recordId, revision, payload: record.payload };
  });
}

// Metadata-only queries can count large tables without loading any record bodies.
function needsPayload(q: Select, name: string) {
  const aliases = new Set(
    [q, ...q.joins.map((j) => ({ from: j.source, alias: j.alias }))]
      .filter((s) => s.from.kind === 'name' && s.from.value === name)
      .map((s) => s.alias),
  );
  function uses(e: Expression | string | null): boolean {
    if (!e || typeof e === 'string') return false;
    switch (e.kind) {
      case 'name':
        return aliases.has(e.value);
      case 'field':
        return !Object.hasOwn(headers, e.name) && uses(e.object);
      case 'group':
        return uses(e.value);
      case 'binary':
        return uses(e.left) || uses(e.right);
      case 'unary':
        return uses(e.operand);
      case 'call':
        return e.args.some((a) => uses(a.value));
      default:
        return false;
    }
  }
  return [
    ...q.columns,
    q.where,
    ...q.joins.map((j) => j.condition),
    ...(q.groupBy ?? []),
    ...q.order.map((o) => o.value),
  ].some(uses);
}

// Suppress inaccessible record references in nested, published data as well.
export function visibleData(view: ReadView, value: unknown): unknown {
  if (Array.isArray(value)) return value.map((v) => visibleData(view, v));
  if (!value || typeof value !== 'object') return value;
  const o = object(value);
  if (o.kind === 'record' && typeof o.id === 'string' && !view.ids.has(o.id)) return null;
  // Do not expose embedded quotations or selections through an inaccessible source.
  if (o.paperAnchors || o.paperSelections || o.quote || o.selections)
    for (const ref of [object(o.ref), object(o.source)])
      if (ref.kind === 'record' && typeof ref.id === 'string' && !view.ids.has(ref.id)) return null;
  return Object.fromEntries(
    Object.entries(o)
      .filter(
        ([key, v]) =>
          !/(password|secret|token|credential|privateKey)/i.test(key) &&
          !(typeof v === 'string' && view.entries.has(v) && !view.ids.has(v)),
      )
      .map(([key, v]) => [key, visibleData(view, v)]),
  );
}
export async function liveTables(view: ReadView, q: Select) {
  const tables: Table[] = [];
  const loaded = new Map<string, string>();
  const names = new Set(
    [q.from, ...q.joins.map((j) => j.source)].map((e) => (e.kind === 'name' ? e.value : '')),
  );
  const extended = new Set<string>();
  for (const name of names) {
    const k = name === 'records' ? undefined : lookupKind(name);
    if (!k && name !== 'records') throw new ProjectionError('Unknown table. Try SHOW KINDS;');
    const table: Table = { name, fields: k?.fields ?? headers, rows: [] };
    for (const src of [q, ...q.joins.map((j) => ({ from: j.source, alias: j.alias }))]) {
      if (src.from.kind !== 'name' || src.from.value !== name) continue;
      for (const e of q.columns)
        if (
          e.kind === 'field' &&
          e.object.kind === 'name' &&
          e.object.value === src.alias &&
          !Object.hasOwn(table.fields, e.name)
        )
          throw new ProjectionError(
            'Unknown field ' +
              name +
              '.' +
              e.name +
              '. Available fields include ' +
              Object.keys(table.fields).join(', ') +
              '. Try DESCRIBE KIND ' +
              name +
              ';',
          );
    }
    tables.push(table);
    const load =
      k &&
      (k.jsonFields.length || k.statuses || k.textFields.length || Object.keys(k.links).length) &&
      needsPayload(q, name);
    for (const id of view.ids) {
      const e = view.entries.get(id);
      if (!e || e.recordId !== id) throw new ProjectionError('Record snapshot unavailable.');
      if (k && e.kind !== k.kind) continue;
      table.rows.push({
        key: id,
        evidence: [id],
        values: { id, kind: e.kind ?? { reason: 'absent' }, title: e.title ?? { reason: 'absent' } },
      });
      if (load) extended.add(id);
    }
  }
  // Only published fields leave this projection. Filing status is not scientific status.
  const sources = await readPins(view, [...extended]);
  const payloads = new Map(sources.map((s) => [s.recordId, object(s.payload)]));
  for (const s of sources) loaded.set(s.recordId, s.revision);
  for (const table of tables) {
    const k = lookupKind(table.name);
    if (!k) continue;
    for (const row of table.rows) {
      const p = payloads.get(row.key);
      if (!p) continue;
      if (k.statuses && typeof p.status === 'string' && k.statuses.includes(p.status))
        row.values.status = p.status;
      for (const field of k.jsonFields)
        if (Object.hasOwn(p, field)) row.values[field] = JSON.stringify(visibleData(view, p[field]));
      for (const field of k.textFields) {
        const text = p[field];
        if (typeof text === 'string') row.values[field] = text;
      }
      for (const [field, target] of Object.entries(k.links)) {
        const id = p[field];
        if (
          typeof id === 'string' &&
          view.ids.has(id) &&
          view.entries.get(id)?.kind === lookupKind(target)?.kind
        ) {
          row.values[field] = id;
          for (const [alias, source] of Object.entries(k.linkAliases))
            if (source === field) row.values[alias] = id;
        }
      }
    }
  }
  return { tables, loaded };
}
