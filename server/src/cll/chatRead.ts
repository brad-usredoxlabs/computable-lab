import { componentInventory, installedBundles } from '../compiler/bundles.js';
import { parseCll, CllSyntaxError } from './index.js';
import { readCll, ReadError, type Table } from './read.js';
import { catalog, installedContext } from './author.js';
import { token } from '../revisions/RecordRevisionService.js';
import type { ReadView } from '../security/SourceReadService.js';

type Pin = { recordId: string; revision: string };
export type ChatRead = { rows: unknown[]; partial?: boolean; error?: string };
const fields = { id: 'text', title: 'text', kind: 'text' } as const;
export const chatReadHelp =
  'Read-only CLL. Pass one statement directly as query text. DESCRIBE TYPE records; SHOW COMPONENTS; SHOW OPERATIONS; DESCRIBE OPERATION transfer; or SELECT r.id, r.title FROM records AS r WHERE r.kind = "study" ORDER BY r.title ASC; Readable metadata only (id, title, kind). Use double quotes for text. Results never select or edit records.';
let published: ReturnType<typeof catalog> | undefined;

// Publish only the design vocabulary. A design contract grants no event capability.
function operations() {
  return published ??= catalog(installedContext(false));
}

export async function chatRead(
  query: string,
  limit: number,
  open: () => Promise<ReadView>,
  pin: (sources: Pin[]) => Promise<void>,
): Promise<ChatRead> {
  const invalid = (error: string) => ({ rows: [], error });
  try {
    // Chat already delimits the statement. Keep the underlying file grammar strict.
    const doc = parseCll(query.trimEnd().endsWith(';') ? query : query + '\n;');
    const s = doc.statements[0];
    if (doc.statements.length !== 1 || !s) return invalid(chatReadHelp);
    if (s.kind === 'inspect') {
      if (s.command === 'SHOW' && s.topic === 'COMPONENTS') {
        const rows = componentInventory();
        return rows.length > limit ? { rows: rows.slice(0, limit), partial: true } : { rows };
      }
      if (s.command === 'SHOW' && s.topic === 'TYPES') return { rows: [{ types: ['records'] }] };
      if (s.command === 'DESCRIBE' && s.topic === 'TYPE' && s.target === 'records')
        return { rows: [{ name: 'records', fields, limit, scope: 'All readable record metadata',
          syntax: 'SELECT r.id, r.title FROM records AS r WHERE r.kind = "study" ORDER BY r.title ASC;',
          guidance: 'Use an alias. WHERE and ORDER BY are optional. No joins or historical snapshots. Narrow partial results with WHERE.' }] };
      if (s.command === 'SHOW' && s.topic === 'OPERATIONS')
        return { rows: [{ designOperations: operations().map(o => o.name), bundleOperations: installedBundles().list().map(c => c.operation) }] };
      if (s.command === 'DESCRIBE' && s.topic === 'OPERATION') {
        const operation = operations().find(o => o.name === s.target)
          ?? installedBundles().list().find(c => c.operation === s.target);
        return operation ? { rows: [operation] } : invalid('Unknown design operation. Try SHOW OPERATIONS;');
      }
    }
    if (s.kind !== 'select' || s.joins.length || s.asOf || s.from.kind !== 'name' || s.from.value !== 'records')
      return invalid(chatReadHelp);

    const view = await open();
    const table: Table = { name: 'records', fields, rows: [] };
    for (const id of view.ids) {
      const entry = view.entries.get(id);
      if (!entry || entry.recordId !== id) return invalid('Record snapshot unavailable.');
      table.rows.push({
        key: id, evidence: [id],
        values: { id, title: entry.title ?? { reason: 'absent' }, kind: entry.kind ?? { reason: 'absent' } },
      });
    }
    const { results, complete } = readCll(doc, {
      id: view.commit ?? 'current', project: 'current', tables: [table], relations: [], units: {},
    });
    const result = results[0];
    if (result?.kind !== 'select') return invalid(chatReadHelp);
    const selected = result.rows.slice(0, limit);
    if (!selected.length) return { rows: [], partial: !complete };
    const ids = selected.map(row => row.evidence[0]!);
    const records = await view.records(ids);
    const sources: Pin[] = [];
    for (const [i, recordId] of ids.entries()) {
      const record = records[i];
      const revision = record && token(record);
      if (!revision || record?.recordId !== recordId) return invalid('Record snapshot unavailable.');
      sources.push({ recordId, revision });
    }
    await pin(sources);
    return {
      partial: !complete || selected.length < result.rows.length,
      rows: selected.map(({ values }, i) => ({
        ...sources[i], columns: result.columns.map(c => c.name), values,
      })),
    };
  } catch (error) {
    if (error instanceof CllSyntaxError || error instanceof ReadError)
      return invalid(error.message.slice(0, 180) + ' ' + chatReadHelp);
    throw error;
  }
}
