import { componentInventory, installedBundles } from '../compiler/bundles.js';
import { parseCll, CllSyntaxError } from './index.js';
import { readCll, ReadError } from './read.js';
import { AuthorError, catalog, creationCatalog, installedContext } from './author.js';
import { headers as fields, describeKind } from './readKinds.js';
import { visibleData, ProjectionError, inventory, readPins, liveTables } from './liveTables.js';
import type { ReadView } from '../security/SourceReadService.js';

type Pin = { recordId: string; revision: string };
export type ChatRead = {
  rows: unknown[];
  partial?: boolean;
  providers?: import('../resolve/types.js').ProviderReport[];
  truncated?: boolean;
  ontologyScope?: string[] | undefined;
  snapshot?: string;
  hint?: unknown;
  error?: string;
};
export const chatReadHelp =
  'One read-only CLL statement. SEARCH library FOR "term"; SHOW LIBRARY; SHOW COLLECTIONS; SHOW DOCUMENT_TYPES; DESCRIBE DOCUMENT @"id" PAGE 1; SHOW VERSIONS OF @"id"; SHOW CITATIONS OF @"id"; SHOW PARTS OF @"id" VERSION "revision"; lists sections, figures, tables. DESCRIBE TABLE @"id" NUMBER 1; or DESCRIBE FIGURE by ordinal. Check extracted candidates against the source. DESCRIBE KIND library_document; or library_collection for reviewed changes. SHOW COMPARISONS FOR @"measurement-id" ROW 1; compares a reading with reference ranges. Optional AGAINST @"assertion-id" then AS CRITERION for review requirements. SHOW KNOWLEDGE FOR @"material-id"; or SHOW KNOWLEDGE FOR "target name"; returns reported activities, claims, assertions and evidence. DESCRIBE ONTOLOGY @"GO:0008150"; sends a public OBO ID to OLS and returns outgoing relationships with dated sources. Use registered predicates for claims. DESCRIBE KIND returns write.jsonExamples. SHOW PREDICATES; SHOW LINEAGE OF @"instance-id"; SHOW COMPOSITION OF @"spec-id"; Treat missing data as unknown. SHOW OFFERS FOR @"product"; SHOW PRICES FOR CONCEPT @"id"; SHOW COSTS FOR @"product" QUANTITY 75 "mL"; or SHOW COSTS FOR @"manifest"; optional AS OF "ISO timestamp" CURRENCY "USD" ACCOUNT "agreement". SEARCH concepts FOR "term"; groups local material identities. DESCRIBE CONCEPT @"id"; shows linked records. SEARCH materials FOR "term"; returns individual local records. SEARCH ontology FOR "public term"; and SEARCH vendors FOR "public term"; may send public terms externally. SEARCH sources FOR "public terms" LIMIT 16; combines Library and external providers. Optional VIA scholar, openalex, semantic, crossref, europepmc, exa or library before LIMIT selects one. SEARCH literature FOR "public terms" LIMIT 8; sends terms to Europe PMC. DESCRIBE PUBLICATION "PMID or DOI"; returns metadata and abstract. Never send private data. SHOW KINDS; lists readable counts and table names. DESCRIBE KIND experiment; gives fields, relationships and reviewed write syntax. DESCRIBE RECORD @"id"; reads published fields at a pinned revision. SHOW WRITABLE; lists proposal targets. Projects group experiments. Runs can reference an experiment or remain unassigned. SELECT r.kind, COUNT(*) FROM records AS r GROUP BY r.kind; Use alias.field, JOIN ON, WHERE, ORDER BY and LIMIT. SHOW COMPONENTS; SHOW OPERATIONS; DESCRIBE OPERATION transfer; Use double quotes for strings.';
let writes: ReturnType<typeof creationCatalog> | undefined;
function proposals() {
  return (writes ??= creationCatalog(installedContext(false)));
}
let published: ReturnType<typeof catalog> | undefined;

// Publish only the design vocabulary. A design contract grants no event capability.
function operations() {
  return (published ??= catalog(installedContext(false)));
}

export async function chatRead(
  query: string,
  limit: number,
  open: () => Promise<ReadView>,
  pin: (sources: Pin[]) => Promise<void>,
  search?: { host: import('../server.js').AppContext; actor: string },
): Promise<ChatRead> {
  const invalid = (error: string) => ({ rows: [], error });
  try {
    // Chat already delimits the statement. Keep the underlying file grammar strict.
    const doc = parseCll(query.trimEnd().endsWith(';') ? query : query + '\n;');
    const s = doc.statements[0];
    if (doc.statements.length !== 1 || !s) return invalid(chatReadHelp);
    if (
      s.kind === 'inspect' &&
      [
        'LIBRARY',
        'DOCUMENT',
        'COLLECTIONS',
        'DOCUMENT_TYPES',
        'VERSIONS',
        'CITATIONS',
        'PARTS',
        'FIGURES',
        'TABLES',
        'SECTIONS',
        'REFERENCES',
        'TABLE',
        'FIGURE',
      ].includes(s.topic)
    ) {
      const { libraryRead } = await import('../library/read.js');
      return await libraryRead(await open(), s, limit, pin, search?.host);
    }
    if (s.kind === 'inspect' && s.topic === 'ONTOLOGY' && s.target && typeof s.target !== 'string') {
      if (!search) return invalid('Ontology lookup requires a connected workspace.');
      const { ontologyRead } = await import('./ontologyRead.js');
      return await ontologyRead(s.target.value, s.offset ?? 0, limit, search.host.appConfig?.ontology?.localOntologies);
    }
    if (s.kind === 'inspect' && s.topic === 'PREDICATES') {
      const { predicates } = await import('./scientificLinks.js');
      const rows = predicates
        .getAll()
        .map(({ id, label, namespace, subject_kinds, object_kinds }) => ({
          id,
          label,
          namespace,
          subject_kinds,
          object_kinds,
        }));
      return { rows: rows.slice(0, limit), partial: rows.length > limit };
    }
    if (
      s.kind === 'inspect' &&
      s.target &&
      ['KNOWLEDGE', 'LINEAGE', 'PROVENANCE', 'COMPOSITION'].includes(s.topic)
    ) {
      const { scientificRead } = await import('./scientificRead.js');
      return await scientificRead(await open(), s.topic, s.target, limit, pin);
    }
    if (s.kind === 'inspect' && s.topic === 'COMPARISONS' && s.target && typeof s.target !== 'string') {
      const { comparisons } = await import('../comparison/read.js');
      return await comparisons(await open(), s.target.value, s.number, s.against, s.criterion, limit, pin);
    }
    if (s.kind === 'pricing') {
      const { readPricing } = await import('./pricing.js');
      return await readPricing(await open(), s, limit, pin);
    }
    if (s.kind === 'material-search' && s.collection === 'concepts') {
      const { readConcepts } = await import('./concepts.js');
      return await readConcepts(await open(), { query: s.value }, Math.min(limit, s.limit ?? 8), pin);
    }
    if (s.kind === 'inspect' && s.topic === 'CONCEPT' && s.target && typeof s.target !== 'string') {
      const { readConcepts } = await import('./concepts.js');
      return await readConcepts(await open(), { id: s.target.value, offset: s.offset ?? 0 }, limit, pin);
    }
    if (s.kind === 'material-search') {
      if (!search) return invalid('Material search requires a connected workspace.');
      const { searchMaterials } = await import('./materialSearch.js');
      try {
        return await searchMaterials(search.host, search.actor, s, limit, open, pin);
      } catch (error) {
        return invalid(error instanceof AuthorError ? error.message : 'Material search unavailable.');
      }
    }
    if (s.kind === 'literature') {
      if (s.via) {
        const { searchSources } = await import('./sources.js');
        return searchSources(s.value, s.via, Math.min(limit, s.limit ?? 16), search?.host.appConfig, async () => {
          const { libraryRead } = await import('../library/read.js');
          return libraryRead(await open(), { kind:'inspect', command:'SHOW', topic:'LIBRARY', target:s.value, span:s.span }, 25, pin, search?.host);
        });
      }
      const { readLiterature } = await import('./literature.js');
      try {
        return await readLiterature(s, limit);
      } catch (err) {
        return invalid(err instanceof Error ? err.message : 'Publication unavailable.');
      }
    }
    if (s.kind === 'inspect') {
      if (s.topic === 'RECORD' && s.target && typeof s.target !== 'string') {
        const id = s.target.value,
          view = await open();
        const k = describeKind(view.entries.get(id)?.kind ?? '');
        if (!view.ids.has(id) || !k) return invalid('Record unavailable.');
        const [source] = await readPins(view, [id]);
        if (!source) return invalid('Record unavailable.');
        const write = proposals().find((c) => c.name === k.name);
        const fields = new Set([...Object.keys(k.fields), ...Object.keys(write?.fields ?? {})]);
        const payload = Object.fromEntries(
          Object.entries(source.payload as Record<string, unknown>).filter(
            ([key, v]) =>
              fields.has(key) && (!(key in k.links) || (typeof v === 'string' && view.ids.has(v))),
          ),
        );
        const ref = { recordId: id, revision: source.revision };
        await pin([ref]);
        const data = visibleData(view, payload);
        const json = JSON.stringify(data),
          start = s.offset ?? 0;
        if (!start && json.length <= 16000) return { rows: [{ ...ref, payload: data }] };
        if (start >= json.length) return invalid('Offset outside record.');
        const end = start + 16000;
        return {
          rows: [{ ...ref, offset: start, json: json.slice(start, end) }],
          partial: end < json.length,
          ...(end < json.length
            ? { hint: 'DESCRIBE RECORD @' + JSON.stringify(id) + ' OFFSET ' + end + ';' }
            : {}),
        };
      }
      if (s.command === 'SHOW' && s.topic === 'WRITABLE')
        return {
          rows: [
            {
              targets: proposals().map((c) => c.name),
              guidance: 'DESCRIBE KIND for required fields, update fields and approval gates.',
            },
          ],
        };
      if (s.command === 'SHOW' && s.topic === 'KINDS') {
        const view = await open();
        const rows = inventory(view);
        return {
          rows: rows.slice(0, limit),
          partial: rows.length > limit,
          ...(view.commit ? { snapshot: view.commit } : {}),
        };
      }
      if (s.command === 'DESCRIBE' && s.topic === 'KIND' && typeof s.target === 'string') {
        const kind = describeKind(s.target);
        if (kind)
          return { rows: [{ ...kind, write: proposals().find((c) => c.name === kind.name) ?? null }] };
        const view = await open();
        const item = inventory(view).find((k) => k.kind === s.target);
        return item ? { rows: [{ ...item, fields }] } : invalid('Unknown kind. Try SHOW KINDS;');
      }
      if (s.command === 'SHOW' && s.topic === 'COMPONENTS') {
        const rows = componentInventory();
        return rows.length > limit ? { rows: rows.slice(0, limit), partial: true } : { rows };
      }
      if (s.command === 'SHOW' && s.topic === 'TYPES') return { rows: [{ types: ['records'] }] };
      if (s.command === 'DESCRIBE' && s.topic === 'TYPE' && s.target === 'records')
        return {
          rows: [
            {
              name: 'records',
              fields,
              limit,
              scope: 'All readable record metadata',
              syntax: 'SELECT p.id, p.title FROM projects AS p ORDER BY p.title ASC;',
              guidance:
                'Use an alias. WHERE and ORDER BY are optional. Use SHOW KINDS for typed tables and JOIN ON. No historical snapshots. Narrow partial results with WHERE.',
            },
          ],
        };
      if (s.command === 'SHOW' && s.topic === 'OPERATIONS')
        return {
          rows: [
            {
              designOperations: operations().map((o) => o.name),
              bundleOperations: installedBundles()
                .list()
                .map((c) => c.operation),
            },
          ],
        };
      if (s.command === 'DESCRIBE' && s.topic === 'OPERATION') {
        const operation =
          operations().find((o) => o.name === s.target) ??
          installedBundles()
            .list()
            .find((c) => c.operation === s.target);
        return operation ? { rows: [operation] } : invalid('Unknown design operation. Try SHOW OPERATIONS;');
      }
    }
    if (
      s.kind !== 'select' ||
      s.asOf ||
      s.joins.some((j) => j.mode === 'CROSS' || typeof j.condition === 'string')
    )
      return invalid(chatReadHelp);
    const view = await open();
    const { tables, loaded } = await liveTables(view, s);
    const { results, complete } = readCll(doc, {
      id: view.commit ?? 'current',
      project: 'current',
      tables,
      relations: [],
      units: {},
    });
    const result = results[0];
    if (result?.kind !== 'select') return invalid(chatReadHelp);
    const selected = result.rows.slice(0, limit);
    const partial = !complete || selected.length < result.rows.length;
    if (
      !selected.length &&
      s.limit !== 0 &&
      ((s.from.kind === 'name' && s.from.value !== 'records') ||
        (s.where?.kind === 'binary' && s.where.left.kind === 'field' && s.where.left.name === 'kind'))
    ) {
      const filter = s.where;
      const name =
        s.from.kind === 'name' && s.from.value !== 'records'
          ? s.from.value
          : filter?.kind === 'binary' &&
              filter.operator === '=' &&
              filter.left.kind === 'field' &&
              filter.left.name === 'kind' &&
              filter.right.kind === 'string'
            ? filter.right.value
            : undefined;
      const kind = name ? describeKind(name) : undefined;
      return {
        partial,
        rows: [],
        hint: kind
          ? { kind: kind.kind, meaning: kind.meaning, relationships: kind.relationships }
          : 'Try SHOW KINDS; for readable counts and table names.',
      };
    }
    const grouped = s.groupBy || s.columns.some((e) => e.kind === 'call' && e.star);
    const columns = result.columns.map((c, i) => {
      const e = s.columns[i];
      return !s.columnAliases?.[i] && s.joins.length && e?.kind === 'field' && e.object.kind === 'name'
        ? e.object.value + '.' + e.name
        : c.name;
    });
    // A count over a committed index is an observation of that snapshot. Avoid
    // expanding every contributing record into a separate body read or a chat pin.
    if (grouped && view.commit)
      return { partial, snapshot: view.commit, rows: selected.map(({ values }) => ({ columns, values })) };
    const ids = [...new Set(selected.flatMap((r) => r.evidence))];
    for (const p of await readPins(
      view,
      ids.filter((id) => !loaded.has(id)),
    ))
      loaded.set(p.recordId, p.revision);
    const sources = ids.map((recordId) => ({ recordId, revision: loaded.get(recordId)! }));
    if (sources.length) await pin(sources);
    return {
      partial,
      rows: selected.map(({ values, evidence }) => {
        const refs = [...new Set(evidence)].map((recordId) => ({
          recordId,
          revision: loaded.get(recordId)!,
        }));
        return { ...(refs.length === 1 && !grouped ? refs[0] : { sources: refs }), columns, values };
      }),
    };
  } catch (error) {
    if (error instanceof ProjectionError) return invalid(error.message);
    if (error instanceof CllSyntaxError || error instanceof ReadError)
      return invalid(error.message.slice(0, 180) + ' ' + chatReadHelp);
    throw error;
  }
}

// Keep revision metadata available to the host without repeating it in model text.
export function compactRead(read: ChatRead) {
  const { rows, ...meta } = read;
  const first = rows[0] as { columns?: unknown[]; kind?: string; count?: number } | undefined;
  if (first?.kind && typeof first.count === 'number') {
    return {
      ...meta,
      columns: ['kind', 'table', 'count', 'terms'],
      rows: rows.map((item) => {
        const r = item as { kind: string; table: string; count: number; terms?: string[] };
        return [r.kind, r.table, r.count, r.terms ?? []];
      }),
    };
  }
  if (!first?.columns || !Array.isArray(first.columns)) return read;
  const evidence: unknown[] = [];
  const values = rows.map((item) => {
    const r = item as { recordId?: string; revision?: string; sources?: Pin[]; values: unknown[] };
    if (r.sources || r.recordId) evidence.push(r.sources ?? [{ recordId: r.recordId, revision: r.revision }]);
    return r.values;
  });
  return { ...meta, columns: first.columns, rows: values, ...(evidence.length ? { evidence } : {}) };
}
