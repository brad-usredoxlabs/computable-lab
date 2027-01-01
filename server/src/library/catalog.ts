import { contentHash, object } from '../revisions/RecordRevisionService.js';
import type { ReadView } from '../security/SourceReadService.js';
import { readPins, visibleData } from '../cll/liveTables.js';
import { types } from './registry.js';

export const kinds = [
  'library-document',
  'library-collection',
  'paper-source-review',
  'protocol',
  'local-protocol',
  'controlled-document',
  'vendor-pdf',
  'vendor-product',
  'material-instance',
];
export const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
export function key(id: string, attachment?: string) {
  return attachment ? 'ATT-' + contentHash([id, attachment]).slice(0, 32) : id;
}
export function refKey(value: unknown) {
  const r = object(value);
  return key(String(r.id ?? ''), r.attachmentId as string | undefined);
}
export async function library(view: ReadView) {
  const ids = [...view.ids].filter((id) => kinds.includes(view.entries.get(id)?.kind ?? ''));
  const sources = await readPins(view, ids);
  return projectLibrary(view, sources);
}
export function projectLibrary(view: { actor: { userId: string }; ids: ReadonlySet<string> }, sources: { recordId: string; revision: string; payload: unknown }[]) {
  const collections: { id: string; title: string; purpose: string; members: string[] }[] = [];
  const entries = new Map<
    string,
    {
      id: string;
      recordId: string;
      revision: string;
      kind: string;
      attachmentId?: string;
      title: string;
      documentType: string;
      family: string;
      status: string;
      version: string;
      identifier: string;
      author: string;
      tags: string[];
      collections: string[];
      classificationId?: string;
    }
  >();
  const metadata = [];
  const hashes = new Map<string, string>();
  const attached = new Set<string>();
  for (const { recordId, revision, payload } of sources) {
    const p = object(payload),
      kind = String(p.kind);
    if (
      kind === 'paper-source-review' &&
      (p.ownerUserId !== view.actor.userId ||
        list(p.versions).some((v) => !view.ids.has(String(object(v).id))))
    )
      continue;
    if (kind === 'library-collection') {
      collections.push({
        id: recordId,
        title: String(p.title),
        purpose: String(p.purpose ?? ''),
        members: list(p.members).map(refKey),
      });
      continue;
    }
    if (kind === 'library-document' && p.sourceRef) {
      metadata.push({ recordId, p });
      continue;
    }
    const sha =
      kind === 'paper-source-review' && p.status === 'ready'
        ? p.pdfSha256
        : kind === 'vendor-pdf'
          ? object(p.file).sha256
          : undefined;
    if (typeof sha === 'string' && /^[a-f0-9]{64}$/.test(sha)) hashes.set(recordId, sha);
    const citation = object(p.citation);
    const add = (type: string, title: string, attachmentId?: string) => {
      const id = key(recordId, attachmentId);
      entries.set(id, {
        id,
        recordId,
        revision,
        kind,
        ...(attachmentId ? { attachmentId } : {}),
        title,
        documentType: type,
        family: types.get(type) ?? 'Other',
        status:
          kind === 'paper-source-review' &&
          p.status === 'needs-upload' &&
          !list(p.versions).length &&
          String(citation.abstract ?? '').trim()
            ? 'abstract-only'
            : String(p.status ?? p.state ?? ''),
        version: String(object(object(list(p.versions).at(-1)).revisionRef).id ?? revision),
        author: String(p.author ?? citation.authors ?? ''),
        identifier: String(p.identifier ?? citation.doi ?? citation.pmid ?? object(p.selection).value ?? ''),
        tags: list(p.tags).map(String),
        collections: [],
      });
    };
    if (['vendor-product', 'material-instance'].includes(kind)) {
      for (const item of list(p.documents)) {
        const d = object(item),
          source = object(d.source_ref).id;
        if (!d.id || (source && !view.ids.has(String(source)))) continue;
        if (source) attached.add(String(source));
        add(
          String(d.document_kind ?? 'other'),
          String(d.title ?? object(d.file_ref).file_name ?? d.id),
          String(d.id),
        );
      }
    } else
      add(
        String(
          p.documentType ??
            p.docType ??
            (kind.includes('protocol')
              ? 'protocol'
              : kind === 'paper-source-review'
                ? 'scientific_paper'
                : 'other'),
        ),
        String(p.title ?? citation.title ?? recordId),
      );
  }
  for (const { recordId, p } of metadata) {
    const item = entries.get(refKey(p.sourceRef));
    if (!item) continue;
    item.classificationId = recordId;
    if (p.documentType) {
      item.documentType = String(p.documentType);
      item.family = types.get(item.documentType) ?? 'Other';
    }
    item.tags.push(...list(p.tags).map(String));
  }
  for (const collection of collections) {
    collection.members = collection.members.filter((id) => entries.has(id));
    for (const id of collection.members) entries.get(id)!.collections.push(collection.id);
  }
  // Coalesce the shelf only. Every original ID, version and citation remains addressable.
  const canonical = new Map<string, string>();
  function rank(id: string) {
    const e = entries.get(id)!;
    return e.kind === 'paper-source-review' ? (e.identifier.startsWith('10.') ? 3 : 2) : 1;
  }
  for (const [id, sha] of hashes) {
    const prior = canonical.get(sha);
    if (!prior) {
      canonical.set(sha, id);
      continue;
    }
    if (rank(id) > rank(prior)) {
      attached.add(prior);
      canonical.set(sha, id);
    } else attached.add(id);
  }
  const rows = [...entries.values()]
    .filter((r) => !attached.has(r.id) || r.collections.length || r.classificationId)
    .sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  return { rows, collections, entries, sources };
}
export type Catalog = Awaited<ReturnType<typeof library>>;
export function documentBody(view: ReadView, c: Catalog, id: string) {
  const item = c.entries.get(id);
  if (!item) return;
  const p = object(visibleData(view, c.sources.find((s) => s.recordId === item.recordId)?.payload));
  const d = item.attachmentId ? object(list(p.documents).find((v) => object(v).id === item.attachmentId)) : p;
  const file = object(d.file_ref ?? d.file);
  const citation = object(d.citation);
  const bibliography = object(citation.bibliography);
  return {
    ...item,
    edition: d.edition ?? d.revision,
    provenance:
      d.originNote ?? d.provenance ?? object(d.selection).method ?? object(d.source).url ?? item.kind,
    url: d.url ?? file.source_url ?? object(d.source).url ?? object(d.citation).url,
    ...(citation.source
      ? {
          abstractSource: citation.source,
          retrievedAt: citation.retrievedAt,
          journal: citation.journal,
          year: citation.year,
          pmid: citation.pmid,
          doi: citation.doi,
          referenceCount: list(bibliography.references).length,
        }
      : {}),
    ...(Array.isArray(d.supplements)
      ? {
          supplements: d.supplements.map((s) => ({
            name: s.name,
            url: s.url,
            sha256: s.saved?.sha256,
            size: s.saved?.size,
          })),
        }
      : {}),
    bibliography: list(bibliography.references).map((r) => ({
      ...object(r),
      source: bibliography.source,
      retrievedAt: bibliography.retrievedAt,
    })),
    sha256: file.sha256,
    sourceId: object(d.source_ref).id,
    summary: d.overview ?? d.description ?? object(d.citation).abstract,
    text:
      d.text ??
      d.body ??
      object(d.extraction).text_excerpt ??
      list(d.steps)
        .map((s) => [object(s).label, object(s).description].filter(Boolean).join(' — '))
        .join('\n'),
    pages: list(d.extractedText),
    versions: list(d.versions).map((v) => String(object(object(v).revisionRef).id)),
    selections: list(d.selections),
  };
}
