// Server-only bridge. The host supplies a scoped publication and the native
// executor bound to its current read actor. CLL cannot supply native selectors.
import { contentHash } from '../revisions/RecordRevisionService.js';
import type {
  BindingCell,
  BindingProof,
  ComposableGraphQuery,
  ComposableGraphResult,
  ComposableQueryError,
  QueryValue,
} from '../graph-query/composableTypes.js';
import type { Document } from './ast.js';
import {
  checkReadDocument,
  readCll,
  ReadError,
  type Table,
  type Snapshot,
  type Scalar,
  type Value,
} from './read.js';

export interface GraphPublication {
  project: string;
  state?: NonNullable<Snapshot['state']>;
  scope?: NonNullable<ComposableGraphQuery['scope']>;
  tables: { name: string; kind: string; fields: Record<string, Scalar> }[];
  relations: { name: string; from: string; to: string }[];
  units: Snapshot['units'];
}
const ref = (node: string): QueryValue => ({ kind: 'reference', node, equality: 'version' });

export async function readGraphCll(
  document: Document,
  publication: GraphPublication,
  execute: (query: ComposableGraphQuery) => Promise<ComposableGraphResult | ComposableQueryError>,
) {
  checkReadDocument(document);
  const proofs = new Map<string, BindingProof>();
  let id = '';
  const tables: Table[] = [],
    relations: Snapshot['relations'] = [];
  function stop(): never {
    throw new ReadError('CLL_UNAVAILABLE', 'No complete authorized graph snapshot.', document.span);
  }
  async function match(pattern: ComposableGraphQuery['match'], columns: ComposableGraphQuery['return']) {
    const result = await execute({
      queryVersion: 2,
      op: 'match',
      match: pattern,
      return: columns,
      ...(publication.scope ? { scope: publication.scope } : {}),
    });
    if ('error' in result || !result.snapshot || result.nextCursor || result.coverage.state !== 'complete')
      return stop();
    const { repositoryId, commit, graphGeneration, permissionScopeHash, sourceSetHash } = result.snapshot;
    const key = contentHash({ repositoryId, commit, graphGeneration, permissionScopeHash, sourceSetHash });
    if (id && id !== key) stop();
    id = key;
    for (const p of result.proofs) proofs.set(p.id, p);
    return result.rows;
  }
  function key(c?: BindingCell) {
    return c?.type === 'reference' ? contentHash(c.value) : stop();
  }
  function value(c: BindingCell | undefined, t: Scalar): Value {
    if (!c) return stop();
    if (c.type === 'null') return { reason: c.reason };
    if (c.type === 'boolean' && t === 'boolean') return c.value;
    if ((c.type === 'datetime' || c.type === 'text') && c.type === t) return c.value;
    if ((c.type === 'number' && t === 'decimal') || (c.type === 'quantity' && t === `[${c.unit}]`)) {
      if (!/^-?\d+(\.\d+)?$/.test(String(c.value)) || Math.abs(c.value) > Number.MAX_SAFE_INTEGER)
        return stop();
      return String(c.value);
    }
    return stop();
  }
  const kinds = new Map(publication.tables.map((t) => [t.name, t.kind]));
  if (kinds.size !== publication.tables.length || !kinds.size) stop();
  for (const { name, kind, fields } of publication.tables) {
    const columns = Object.keys(fields).map((field, i) => ({
      as: 'f' + i,
      expression: { kind: 'field' as const, node: 'n', field },
    }));
    const rows = await match({ nodes: [{ as: 'n', kind }], edges: [] }, [
      { as: 'n', expression: ref('n') },
      ...columns,
    ]);
    tables.push({
      name,
      fields,
      rows: rows.map((row) => ({
        key: key(row.values.n),
        evidence: row.proofIds,
        values: Object.fromEntries(
          Object.entries(fields).map(([field, t], i) => [field, value(row.values['f' + i], t)]),
        ),
      })),
    });
  }
  for (const { name, from, to } of publication.relations) {
    const rows = await match(
      {
        nodes: [
          { as: 'a', kind: kinds.get(from) ?? stop() },
          { as: 'b', kind: kinds.get(to) ?? stop() },
        ],
        edges: [{ from: 'a', via: name, to: 'b' }],
      },
      [
        { as: 'a', expression: ref('a') },
        { as: 'b', expression: ref('b') },
      ],
    );
    relations.push({
      name,
      from,
      to,
      edges: rows.map((row) => ({ from: key(row.values.a), to: key(row.values.b), evidence: row.proofIds })),
    });
  }
  const result = readCll(document, {
    id,
    tables,
    relations,
    project: publication.project,
    units: publication.units,
    ...(publication.state ? { state: publication.state } : {}),
  });
  const used = new Set(
    result.results.flatMap((r) => (r.kind === 'select' ? r.rows.flatMap((row) => row.evidence) : [])),
  );
  return { ...result, proofs: [...used].map((k) => proofs.get(k) ?? stop()) };
}
