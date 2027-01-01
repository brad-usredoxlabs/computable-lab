import { contentHash, object } from '../revisions/RecordRevisionService.js';
type ReadView = {actor:{userId:string};ids:ReadonlySet<string>};
type Pin={recordId:string;revision:string;payload:unknown};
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
export function projectLibrary(view: ReadView, sources: Pin[]) {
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
export type Catalog = ReturnType<typeof projectLibrary>;
