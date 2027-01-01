import { extractParts } from './parts.js';
import type { ReadView } from '../security/SourceReadService.js';
import type { AppContext } from '../server.js';
import { object, RecordRevisionReader } from '../revisions/RecordRevisionService.js';
import { PaperSourceReader } from '../knowledge/paper/PaperSourceWorkbench.js';
import { ProjectionError, readPins } from '../cll/liveTables.js';
import type { Statement } from '../cll/ast.js';
import type { ChatRead } from '../cll/chatRead.js';
import { types } from './registry.js';
import { library, projectLibrary, documentBody, list, type Catalog } from './catalog.js';

export async function contents(view: ReadView, c: Catalog, id: string, version?: string, host?: AppContext) {
  let body = documentBody(view, c, id);
  if (!body) throw new ProjectionError('Document unavailable.');
  const v = version ?? body.version;
  if (body.kind === 'paper-source-review' && body.versions.length) {
    if (!host || !body.versions.includes(v)) throw new ProjectionError('Paper version unavailable.');
    try {
      const { paper } = await new PaperSourceReader(host).version(view.actor.userId, id, v);
      body = {
        ...body,
        pages: paper.extractedText,
        sha256: paper.pdfSha256,
        version: v,
        selections: body.selections.filter((s) => object(object(object(s).source).revisionRef).id === v),
      };
    } catch {
      throw new ProjectionError('Paper version unavailable.');
    }
  } else if (v !== body.version) {
    if (!view.ids.has(v)) throw new ProjectionError('Revision unavailable.');
    try {
      const r = await new RecordRevisionReader(view.store).read({ id: v }, body.recordId);
      const previous = documentBody(
        view,
        projectLibrary(view, [{ recordId: body.recordId, revision: v, payload: r.payload.snapshot }]),
        id,
      );
      if (!previous || object(r.payload.snapshot).kind !== body.kind) throw Error();
      body = { ...previous, version: v };
    } catch {
      throw new ProjectionError('Revision unavailable.');
    }
  }
  const pages = body.pages.length
    ? body.pages.map((x) => ({
        pageNumber: Number(object(x).pageNumber),
        text: String(object(x).text ?? ''),
      }))
    : String(body.text || body.summary || '')
        .split('\f')
        .map((text, i) => ({ pageNumber: i + 1, text }));
  return { body, pages };
}

export async function libraryRead(
  view: ReadView,
  s: Extract<Statement, { kind: 'inspect' }>,
  limit: number,
  pin: (sources: { recordId: string; revision: string }[]) => Promise<void>,
  host?: AppContext,
): Promise<ChatRead> {
  const offset = s.offset ?? 0;
  const page = (rows: unknown[]) => ({
    rows: rows.slice(offset, offset + limit),
    partial: rows.length > offset + limit,
    hint: { total: rows.length, nextOffset: rows.length > offset + limit ? offset + limit : null },
  });
  if (s.topic === 'DOCUMENT_TYPES')
    return page(Array.from(types, ([documentType, family]) => ({ documentType, family })));
  const c = await library(view);
  const id = typeof s.target === 'object' ? (s.target?.value ?? '') : '';
  const item = c.entries.get(id);
  const selected = c.sources.filter(
    (source) =>
      !id ||
      source.recordId === item?.recordId ||
      source.recordId === item?.classificationId ||
      item?.collections.includes(source.recordId),
  );
  if (selected.length) await pin(selected.map(({ recordId, revision }) => ({ recordId, revision })));
  if (s.topic === 'COLLECTIONS') return page(c.collections);
  if (s.topic === 'LIBRARY') {
    const q = String(s.target ?? '').toLowerCase();
    return page(
      c.rows.filter((r) =>
        [
          r.id,
          r.kind,
          r.documentType,
          r.family,
          r.title,
          r.author,
          r.identifier,
          ...r.tags,
          ...r.collections,
        ].some((v) => v.toLowerCase().includes(q)),
      ),
    );
  }
  if (!item) throw new ProjectionError('Document unavailable.');
  const body = documentBody(view, c, id)!;
  if (s.topic === 'VERSIONS') {
    if (body.versions.length)
      return page(body.versions.map((version) => ({ id, version, current: version === item.version })));
    const history = await new RecordRevisionReader(view.store).list(item.recordId);
    return page([
      { id, version: item.version, current: true },
      ...history
        .filter((r) => view.ids.has(r.recordId))
        .map((r) => ({ id, version: r.recordId, createdAt: r.payload.createdAt })),
    ]);
  }
  if (s.topic === 'CITATIONS') {
    const identifiers = new Set([
      item.recordId,
      ...(item.kind === 'paper-source-review' ? ['PAPER-' + id.slice(4)] : []),
    ]);
    const records = await readPins(
      view,
      [...view.ids].filter((k) => view.entries.get(k)?.kind === 'evidence'),
    );
    const found = records.filter((r) =>
      list(object(r.payload).sources).some((v) => identifiers.has(String(object(object(v).ref).id))),
    );
    if (found.length) await pin(found.map(({ recordId, revision }) => ({ recordId, revision })));
    return page(found.map(({ recordId, revision }) => ({ recordId, revision })));
  }
  const result = await contents(view, c, id, s.version, host);
  if (s.topic !== 'DOCUMENT') {
    if (s.topic === 'REFERENCES' && result.body.bibliography.length) return page(result.body.bibliography);
    const counters = { table: 0, figure: 0, section: 0 };
    const parts = extractParts(
      result.body.version,
      result.body.status === 'abstract-only' ? [] : result.pages,
      result.body.selections,
    ).map((p) => ({
      ...p,
      number: ++counters[p.kind],
      version: result.body.version,
      documentId: id,
    }));
    if (s.topic === 'REFERENCES')
      return page(
        parts.flatMap((p) => (p.references ?? []).map((ref) => ({ ...ref, part: p.id, label: p.label }))),
      );
    const filtered = parts.filter(
      (p) => s.topic === 'PARTS' || s.topic.replace(/S$/, '') === p.kind.toUpperCase(),
    );
    if (s.number) {
      const part = filtered.find((p) => p.number === s.number);
      if (!part)
        throw new ProjectionError('Part unavailable. Check SHOW PARTS for the correct version and number.');
      return {
        rows: [part],
        hint: 'Compare candidates with the original page. Ordinals describe reading order.',
      };
    }
    return page(filtered.map(({ rows, quote, references, ...p }) => ({ ...p, rowCount: rows?.length })));
  }
  const { pages: _, selections, text, bibliography: _references, ...info } = result.body;
  const current = result.pages.find((p) => p.pageNumber === (s.page ?? 1));
  if (!current && s.page) throw new ProjectionError('Page unavailable.');
  const full = current?.text ?? '';
  return {
    rows: [
      {
        ...info,
        pageCount: result.pages.length,
        page: current?.pageNumber,
        text: full.slice(offset, offset + 16000),
      },
    ],
    partial: full.length > offset + 16000,
    hint: { nextOffset: full.length > offset + 16000 ? offset + 16000 : null },
  };
}
