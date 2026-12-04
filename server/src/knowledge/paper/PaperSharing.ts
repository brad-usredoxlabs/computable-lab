import type { AppContext } from '../../server.js';
import { contentHash, object, RecordRevisionService, token } from '../../revisions/RecordRevisionService.js';
import { retryRecordDecision } from '../../transactions/recordOperation.js';
import { SourceUnavailable } from '../../retrieval/types.js';
import type { AccessGrant } from '../../security/AccessControlService.js';
import type { PublicationReceipt } from './PaperPublication.js';
import type { SourcePin } from '../../provenance/types.js';

export type ShareMode = 'claim' | 'evidence' | 'pdf' | 'revoke';
export interface ShareChoice {
  publication: string;
  candidate: string;
  claim: string;
  principalType: 'user' | 'group';
  principalId: string;
  mode: ShareMode;
}
type Context = Pick<AppContext, 'store' | 'authorizationService'>;
interface Resource {
  pin: SourcePin;
  requiresRead: string[];
  include: boolean;
  originalPdf?: string;
}
const base = 'https://computable-lab.com/schema/computable-lab/';

export class PaperSharing {
  constructor(private ctx: Context) {}
  private async selection(actor: string, choice: ShareChoice) {
    const { store, authorizationService: auth } = this.ctx,
      record = await store.get(choice.publication);
    if (
      record?.schemaId !== base + 'paper-publication.schema.yaml' ||
      !(await auth.canAccess(actor, 'admin', record))
    )
      throw new SourceUnavailable();
    const p = record.payload as PublicationReceipt,
      f = p.findings.find((f) => f.candidateId === choice.candidate);
    if (p.ownerUserId !== actor || !f) throw new SourceUnavailable();
    const claim = [f.claim, f.broaderClaim].find((pin) => pin?.id === choice.claim);
    if (!claim) throw new SourceUnavailable();
    const principal = await store.get(choice.principalId);
    if (!principal || object(principal.payload).kind !== choice.principalType) throw new SourceUnavailable();
    const tag = contentHash([p.id, f.candidateId, claim.id]);
    const include = choice.mode === 'pdf' || choice.mode === 'evidence';
    const resources: Resource[] = [
      { pin: claim, include: choice.mode !== 'revoke', requiresRead: [] },
      { pin: f.assertion, include, requiresRead: [claim.id] },
      { pin: f.evidence, include, requiresRead: [f.assertion.id, p.source.id] },
      { pin: p.source, include, requiresRead: [claim.id] },
    ];
    if (claim.id === f.broaderClaim?.id && f.broaderRelation)
      resources.push({ pin: f.broaderRelation, include, requiresRead: [claim.id, f.assertion.id] });
    const revisions = new RecordRevisionService(store);
    const rows = [];
    for (const resource of resources) {
      const id = resource.pin.id,
        head = await store.get(id),
        acl = await auth.findPolicyForRecord(id);
      if (
        !head ||
        !acl ||
        object(acl.payload).ownerUserId !== actor ||
        !(await auth.canAccess(actor, 'admin', head))
      )
        throw new SourceUnavailable();
      const policy = object(acl.payload),
        grants = policy.grants as AccessGrant[];
      const old = grants.filter(
        (g) =>
          g.principalId === choice.principalId &&
          g.principalType === choice.principalType &&
          g.paperShare === tag,
      );
      if (!resource.include && !old.length) continue;
      if (resource.include) {
        const revision = await revisions.read(resource.pin.revisionRef, id);
        if (
          revision.payload.contentHash !== resource.pin.contentHash ||
          revision.payload.sourceSchemaId !== head.schemaId
        )
          throw new SourceUnavailable();
        if (id !== p.source.id && contentHash(head.payload) !== resource.pin.contentHash)
          throw new Error('The selected contribution has changed. Review its current version.');
        if (id === p.source.id && choice.mode === 'pdf')
          resource.originalPdf = String(object(revision.payload.snapshot).pdfSha256);
      }
      const replacement: AccessGrant[] = resource.include
        ? [
            {
              principalId: choice.principalId,
              principalType: choice.principalType,
              role: 'viewer',
              paperShare: tag,
              ...(resource.requiresRead.length ? { requiresRead: resource.requiresRead } : {}),
              ...(resource.originalPdf ? { originalPdf: resource.originalPdf } : {}),
            },
          ]
        : [];
      const next =
        contentHash(old) === contentHash(replacement)
          ? grants
          : grants.filter((g) => !old.includes(g)).concat(replacement);
      rows.push({
        id,
        type: resource.pin.type,
        include: resource.include,
        originalPdf: !!resource.originalPdf,
        acl,
        grants: next,
        changed: contentHash(grants) !== contentHash(next),
      });
    }
    return {
      rows,
      preview: {
        choice,
        records: rows.map(({ id, type, include, originalPdf }) => ({ id, type, include, originalPdf })),
        reviewHash: contentHash([choice, rows.map((r) => [r.id, token(r.acl), r.grants])]),
      },
    };
  }
  async preview(actor: string, choice: ShareChoice) {
    return (await this.selection(actor, choice)).preview;
  }
  async apply(actor: string, choice: ShareChoice, reviewHash: string) {
    const { store } = this.ctx;
    if (!store.transactionRequest || !store.transaction)
      throw new Error('Sharing requires transactional records.');
    const result = await retryRecordDecision(
      store,
      {
        actorId: actor,
        operationId: 'paper-share/' + reviewHash,
        input: choice,
        message: 'Update selected paper claim access',
      },
      async () => {
        const { rows, preview } = await this.selection(actor, choice);
        if (preview.reviewHash !== reviewHash)
          throw Object.assign(new Error('Sharing changed. Preview the selection again.'), { status: 409 });
        for (const row of rows) {
          if (!row.changed) continue;
          const result = await store.update({
            envelope: {
              ...row.acl,
              payload: {
                ...object(row.acl.payload),
                grants: row.grants,
                updatedAt: new Date().toISOString(),
              },
            },
            expectedSha: token(row.acl)!,
          });
          if (!result.success) throw new Error('Could not update the selected access policies.');
        }
        return { saved: true };
      },
    );
    // A replayed transaction receipt confirms the prior write. Check current access too.
    if ((await this.selection(actor, choice)).rows.some((r) => r.changed))
      throw Object.assign(new Error('Access changed since that review. Preview sharing again.'), {
        status: 409,
      });
    return result;
  }
}
