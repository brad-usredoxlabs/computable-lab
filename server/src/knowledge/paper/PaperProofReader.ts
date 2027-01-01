import { execFile } from 'node:child_process';
import type { AppContext } from '../../server.js';
import type { ArtifactBlobStore } from '../../ingestion/ArtifactBlobStore.js';
import { AccessControlService } from '../../security/AccessControlService.js';
import { SourceVersions } from '../../retrieval/SourceVersions.js';
import { projectPassages, selectedPaperCitations } from '../../retrieval/PassageAdapters.js';
import { loadPassagePolicy } from '../../retrieval/policy.js';
import { SourceUnavailable, type SourceVersion } from '../../retrieval/types.js';
import { currentReadActor, type ReadView } from '../../security/SourceReadService.js';
import { contentHash, object } from '../../revisions/RecordRevisionService.js';
import type { PublicationReceipt } from './PaperPublication.js';
import type { SourcePin } from '../../provenance/types.js';
import { reopenPaperText, type PaperSelection, type PaperPage } from './PaperEvidence.js';
import { paperPolicy } from './PaperAcquisition.js';

const base = 'https://computable-lab.com/schema/computable-lab/';
interface Figure {
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
}
export interface PaperAnchor {
  id: string;
  source: SourcePin;
  text: PaperSelection;
  quote: string;
  figure?: Figure;
}
interface Paper {
  title: string;
  pdfSha256: string;
  extractedText: PaperPage[];
  acquisition?: { deviceId: string };
}
interface Cited {
  type: string;
  ref: SourcePin;
  paperAnchors?: PaperAnchor[];
  paperSelections?: PaperSelection[];
}

function raster(bytes: Buffer, page: number, clip: string[] = []): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const process = execFile(
      'pdftoppm',
      [
        '-cropbox',
        '-scale-to',
        '1400',
        '-f',
        String(page),
        '-l',
        String(page),
        '-singlefile',
        ...clip,
        '-png',
        '-',
      ],
      { timeout: 15000, maxBuffer: 10 * 1024 * 1024, encoding: 'buffer' },
      (error, out) => (error ? reject(new Error('The cited panel could not be rendered.')) : resolve(out)),
    );
    process.stdin?.on('error', () => {});
    process.stdin?.end(bytes);
  });
}
export async function crop(bytes: Buffer, figure: Figure) {
  const { x, y, width, height, page } = figure;
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    ![x, y, width, height].every(Number.isFinite) ||
    x < 0 ||
    y < 0 ||
    width <= 0 ||
    height <= 0 ||
    x + width > 1 ||
    y + height > 1
  )
    throw new SourceUnavailable();
  const full = await raster(bytes, page);
  if (full.length < 24 || full.toString('ascii', 12, 16) !== 'IHDR') throw new SourceUnavailable();
  const w = full.readUInt32BE(16),
    h = full.readUInt32BE(20),
    left = Math.floor(x * w),
    top = Math.floor(y * h);
  return raster(bytes, page, [
    '-x',
    String(left),
    '-y',
    String(top),
    '-W',
    String(Math.ceil((x + width) * w) - left),
    '-H',
    String(Math.ceil((y + height) * h) - top),
  ]);
}
export class PaperProofReader {
  private versions: SourceVersions;
  private policy;
  constructor(
    private ctx: AppContext,
    private blobs: ArtifactBlobStore,
  ) {
    this.policy = loadPassagePolicy(ctx.validator);
    this.versions = new SourceVersions(ctx.repoAdapter, this.policy, ctx.validator);
  }
  private async read<T>(actor: string, work: (view: ReadView) => Promise<T>) {
    if (!this.ctx.sourceReads) throw new SourceUnavailable();
    const transport = currentReadActor();
    if (transport && transport.userId !== actor) throw new SourceUnavailable();
    const reader = transport ?? { userId: actor };
    const view = await this.ctx.sourceReads.view(reader);
    if (!view.commit) throw new SourceUnavailable();
    const result = await work(view),
      current = await this.ctx.sourceReads.view(reader);
    if (
      current.commit !== view.commit ||
      contentHash([...current.ids].sort()) !== contentHash([...view.ids].sort())
    )
      throw new SourceUnavailable();
    return result;
  }
  private async version(view: ReadView, version: SourceVersion, kind: string) {
    const id = version.kind === 'record' ? version.ref.id : version.recordId,
      entry = view.entries.get(id),
      schema = base + kind + '.schema.yaml';
    if (!view.ids.has(id) || entry?.schemaId !== schema) throw new SourceUnavailable();
    if (version.kind === 'record')
      return (await this.versions.recordVersion(version.ref, view, new Set([schema]))).payload;
    if (version.schemaId !== schema || version.path !== entry.path) throw new SourceUnavailable();
    return this.versions.committed(version);
  }
  private async original(view: ReadView, source: SourcePin, paper: Paper) {
    const policy = await this.ctx.authorizationService.findPolicyForRecord(source.id);
    const value = object(policy?.payload),
      owner = value.ownerUserId;
    if (typeof owner !== 'string') throw new SourceUnavailable();
    const acl = await this.ctx.authorizationService.buildAclSnapshot();
    const effective = await this.ctx.authorizationService.resolveEffectivePolicy(
      (await view.store.get(source.id))!,
      new Set(),
      acl,
    );
    if (!effective) throw new SourceUnavailable();
    const allowed = new AccessControlService(acl.groups).canAccess({
      policy: {
        ...effective,
        visibility: 'private',
        grants: effective.grants.filter(
          (g) => g.originalPdf === paper.pdfSha256 && (g.requiresRead ?? []).every((id) => view.ids.has(id)),
        ),
      },
      userId: view.actor.userId,
      action: 'read',
      projectPolicies: acl.projectPolicies,
    });
    return { owner, allowed };
  }
  async proof(actor: string, version: SourceVersion, anchorId?: string, asset?: 'panel' | 'pdf') {
    return this.read(actor, async (view) => {
      const evidence = await this.version(view, version, 'evidence'),
        sources = evidence.sources as Cited[];
      const projected = asset ? undefined : await projectPassages(evidence, 'paper-evidence', this.policy);
      const entries = [];
      for (const citation of sources.filter(
        (c) => c.type === 'publication' && c.ref.type === 'paper-source',
      )) {
        const paper = (await this.version(
          view,
          { kind: 'record', ref: citation.ref },
          'paper-source',
        )) as unknown as Paper;
        const permission = await this.original(view, citation.ref, paper);
        const anchors =
          citation.paperAnchors ??
          (citation.paperSelections ?? []).map(
            (text) =>
              ({
                id: contentHash([citation.ref, text, undefined]),
                source: citation.ref,
                text,
                quote: reopenPaperText(paper.extractedText, text),
              }) as PaperAnchor,
          );
        for (const a of anchors) {
          if (anchorId && a.id !== anchorId) continue;
          if (
            contentHash(a.source) !== contentHash(citation.ref) ||
            a.id !== contentHash([citation.ref, a.text, a.figure]) ||
            a.quote !== reopenPaperText(paper.extractedText, a.text)
          )
            throw new SourceUnavailable();
          if (asset) {
            if (
              !anchorId ||
              !paper.acquisition ||
              (asset === 'pdf' && !permission.allowed) ||
              (asset === 'panel' && !a.figure)
            )
              throw new SourceUnavailable();
            const bytes = await this.blobs.readPaper(
              permission.owner,
              paper.acquisition.deviceId,
              paper.pdfSha256,
              paperPolicy.maxPdfBytes,
            );
            return asset === 'pdf' ? bytes : crop(bytes, a.figure!);
          }
          const path =
            '$.sources[' + sources.indexOf(citation) + '].paperAnchors[' + anchors.indexOf(a) + '].quote';
          const citations = selectedPaperCitations(
            projected?.passages ?? [],
            path,
            version,
            this.policy,
            contentHash(evidence),
          );
          entries.push({
            citations,
            id: a.id,
            paper: paper.title,
            text: a.text,
            quote: a.quote,
            figure: a.figure,
            originalPdf: permission.allowed,
          });
        }
      }
      if (asset || !entries.length) throw new SourceUnavailable();
      return { entries };
    });
  }
  /** Read only authorized contributions; the private intake manifest is never a search seed. */
  async contributions(actor: string, claimId: string) {
    return this.read(actor, async (view) => {
      if (!view.ids.has(claimId) || view.entries.get(claimId)?.kind !== 'claim')
        throw new SourceUnavailable();
      const linked = new Set<string>();
      const headers = [...view.entries.values()].filter((e) => view.ids.has(e.recordId));
      for (const e of headers.filter(
        (e) => e.kind === 'relationship' && e.targetId === claimId && e.verb === 'supports_generalization',
      ))
        if (e.sourceId) linked.add(e.sourceId);
      const ids = headers
        .filter(
          (e) =>
            e.kind === 'assertion' && (!e.claimRefId || e.claimRefId === claimId || linked.has(e.recordId)),
        )
        .map((e) => e.recordId);
      if (ids.length > 500) throw new SourceUnavailable('budget-exceeded');
      const contributions = [];
      for (const a of await view.records(ids)) {
        const p = object(a.payload);
        if (object(p.claim_ref).id !== claimId && !linked.has(a.recordId)) continue;
        for (const ev of (p.evidence_refs ?? []) as { id: string }[]) {
          const entry = view.entries.get(ev.id);
          if (!view.ids.has(ev.id) || entry?.kind !== 'evidence') continue;
          const evidence = await view.store.get(ev.id),
            body = object(evidence?.payload);
          if (!(body.supports as { id: string }[]).some((target) => target.id === a.recordId)) continue;
          const cited = (body.sources as Cited[]).filter(
            (s) => s.type === 'publication' && s.ref.type === 'paper-source',
          );
          if (!cited.length || cited.some((s) => !view.ids.has(s.ref.id))) continue;
          contributions.push({
            statement: p.statement,
            assertion: a.recordId,
            evidence: await this.versions.header(entry, view.commit),
          });
        }
      }
      const shares = [];
      for (const h of headers.filter((e) => e.kind === 'paper-publication')) {
        const record = await view.store.get(h.recordId),
          p = record?.payload as PublicationReceipt | undefined;
        if (p?.ownerUserId !== actor) continue;
        for (const f of p.findings)
          if (f.claim.id === claimId || f.broaderClaim?.id === claimId)
            shares.push({ publication: p.id, candidate: f.candidateId, claim: claimId });
      }
      return { contributions, shares };
    });
  }
}
