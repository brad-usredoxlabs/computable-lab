import { governed } from '../../integrity/Boundary.js';
/**
 * SignatureHandlers — e-signature minting with password re-authentication.
 *
 * A signature binds a person (from the SESSION, never the request body), an
 * explicit meaning, and an immutable snapshot of the subject record at
 * signing time. Signatures are append-only governance records.
 *
 * Route registration lives in routes.ts (wired by the server bootstrap).
 */

import { RecordRevisionService, revisionRef, RevisionError, contentHash } from '../../revisions/RecordRevisionService.js';
import { randomUUID } from 'node:crypto';
import type { FastifyRequest, FastifyReply } from 'fastify';
import type { RecordStore } from '../../store/types.js';
import type { CredentialStore } from '../../security/CredentialStore.js';
import { verifyPassword } from '../../security/CredentialStore.js';
import type { LocalIdentityService } from '../../security/LocalIdentityService.js';
import type { AuthorizationService } from '../../security/AuthorizationService.js';
import type { AuditEventService } from '../../governance/AuditEventService.js';

const SIGNATURE_SCHEMA_ID = 'https://computable-lab.com/schema/computable-lab/signature.schema.yaml';

export interface SignatureHandlerOptions {
  store: RecordStore;
  credentialStore: CredentialStore;
  identityService: LocalIdentityService;
  auditService?: AuditEventService;
  authorizationService?: AuthorizationService;
  /**
   * Plan 4 (M1.1): live policy-bundle accessor. When the active bundle
   * denies header-spoofed identity (POL-REGULATED), minting a signature
   * requires a verified x-cl-session; a bare x-user-id fails closed with
   * 401 IDENTITY_REQUIRED. Absent accessor → the rule stands down (the
   * system works with the wiring ripped out).
   */
  getPolicySettings?: () => { requireVerifiedSessionIdentity?: import('../../policy/types.js').PolicyDisposition };
}

/** Signed-revision binding the mint always stamps into the subject (2026-10-03 contract). */
export interface SignedRevisionSubject {
  revisionRef: { kind: 'record'; type: 'record-revision'; id: string };
  contentHash: string;
}

export interface MintSignatureBody {
  subject: { recordId: string; lifecycleId?: string; targetState?: string };
  action: string;
  statement?: string;
  password: string;
  expectedContentHash?:string;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export function createSignatureHandlers(options: SignatureHandlerOptions) {
  const { store, credentialStore, identityService, auditService, getPolicySettings } = options;

  return {
    /**
     * POST /signatures
     * Mint an electronic signature over a subject record after verifying the
     * caller's password (step-up re-auth). The signer identity ALWAYS comes
     * from the resolved session user — body fields claiming a signer are
     * ignored.
     */
    async mintSignature(
      request: FastifyRequest<{ Body: MintSignatureBody }>,
      reply: FastifyReply,
    ): Promise<unknown> {
      try {
        const body = request.body ?? ({} as MintSignatureBody);
        const subjectRecordId = asString(body.subject?.recordId);
        const action = asString(body.action);
        const password = asString(body.password);

        // Plan 4 (M1.1): under a bundle that denies header-spoofed identity
        // (POL-REGULATED), a signature may only be minted by a verified
        // x-cl-session — a bare x-user-id fails closed (21 CFR 11 identity).
        const requireSessionIdentity =
          getPolicySettings?.().requireVerifiedSessionIdentity === 'deny';
        const user = await identityService.resolveRequestUser(request, {
          ...(requireSessionIdentity ? { requireSessionIdentity: true } : {}),
        });
        if (!user.userId) {
          reply.status(401);
          if (requireSessionIdentity && user.reason === 'IDENTITY_REQUIRED') {
            return { error: 'IDENTITY_REQUIRED', message: 'A verified session is required to sign under the active policy bundle.' };
          }
          return { error: 'UNAUTHENTICATED', message: 'A signed-in user is required to sign' };
        }

        if (!subjectRecordId || !action || !password) {
          reply.status(400);
          return { error: 'BAD_REQUEST', message: 'subject.recordId, action and password are required' };
        }

        const subject = await store.get(subjectRecordId);
        if (!subject) {
          reply.status(404);
          return { error: 'SUBJECT_NOT_FOUND', message: `Subject record not found: ${subjectRecordId}` };
        }

        if (options.authorizationService && !(await options.authorizationService.canAccess(user.userId, 'read', subject))) {
          reply.status(404); return { error: 'SUBJECT_NOT_FOUND', message: 'Subject record not found' };
        }

        // A mutable working subject must still contain the values shown in its
        // final review. Capture the already-read subject below, never a newer
        // replacement that arrives during password verification.
        if(body.expectedContentHash!==undefined&&body.expectedContentHash!==contentHash(subject.payload)){
          reply.status(409);return {error:'SUBJECT_CHANGED',message:'The reviewed subject changed. Review its current values before signing.'};
        }

        // Step-up re-auth: the password must verify against the CURRENT user's
        // credential. Uniform failure message — never leak which check missed.
        const verifier = await credentialStore.getVerifier(user.userId);
        if (!verifier || !verifyPassword(password, verifier)) {
          reply.status(403);
          return { error: 'REAUTH_FAILED', message: 'Re-authentication failed' };
        }

        // Preserve the signed content independently of repository history.
        // A legacy meta.commitSha is a content token, not a verified commit.
        const revision = await governed(request, user.userId, subjectRecordId, 'snapshot', subject.payload, [], () => new RecordRevisionService(store).capture(subject, user.userId!, 'signature'));
        const signedRevision: SignedRevisionSubject = { revisionRef: revisionRef(revision.recordId), contentHash: revision.payload.contentHash };
        const gitCommit = revision.payload.gitCommit;

        const now = new Date().toISOString();
        const recordId = `SIG-${randomUUID().replace(/-/g, '').slice(0, 16).toUpperCase()}`;
        const statement = asString(body.statement);
        const lifecycleId = asString(body.subject?.lifecycleId);
        const targetState = asString(body.subject?.targetState);

        const result = await governed(request, user.userId, subjectRecordId, 'sign', subject.payload, [], () => store.create({
          envelope: {
            recordId,
            schemaId: SIGNATURE_SCHEMA_ID,
            payload: {
              kind: 'signature',
              recordId,
              signedBy: user.userId,
              action,
              meaning: {
                code: action,
                ...(statement !== undefined ? { statement } : {}),
              },
              subject: {
                recordId: subjectRecordId,
                ...signedRevision,
                ...(gitCommit !== undefined ? { gitCommit } : {}),
                ...(lifecycleId !== undefined ? { lifecycleId } : {}),
                ...(targetState !== undefined ? { targetState } : {}),
              },
              signedAt: now,
              authentication: { method: 'password_reauthentication' },
            },
            meta: { createdAt: now, updatedAt: now, createdBy: user.userId! },
          },
          message: `Sign ${subjectRecordId} (${action})`,
        }));

        if (!result.success) {
          reply.status(422);
          return {
            success: false,
            error: result.error || 'Failed to create signature',
            ...(result.validation !== undefined ? { validation: result.validation } : {}),
            ...(result.lint !== undefined ? { lint: result.lint } : {}),
          };
        }

        // Best-effort audit trail (append swallows its own failures).
        await auditService?.append({
          actor: user.userId,
          action: 'signature_applied',
          subjectType: 'signature',
          subjectId: recordId,
          data: {
            subjectRecordId,
            ...(gitCommit !== undefined ? { gitCommit } : {}),
          },
        });

        return {
          success: true,
          signatureId: recordId,
          subject: {
            recordId: subjectRecordId,
                ...signedRevision,
            ...(gitCommit !== undefined ? { gitCommit } : {}),
          },
        };
      } catch (err) {
        if (err instanceof RevisionError) { reply.status(err.status); return { success: false, error: err.code, message: err.message }; }
        const message = err instanceof Error ? err.message : String(err);
        reply.status(500);
        return { error: 'INTERNAL_ERROR', message: `Failed to create signature: ${message}` };
      }
    },
  };
}

export type SignatureHandlers = ReturnType<typeof createSignatureHandlers>;
