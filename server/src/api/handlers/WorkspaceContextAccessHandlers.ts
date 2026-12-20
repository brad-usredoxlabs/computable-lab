/**
 * WorkspaceContextAccessHandlers — the narrow, self-only, TARGET-SCOPED
 * capability read behind the workspace-context Access panel.
 *
 * ONE question, ONE target: "what can the CURRENT viewer do on THIS record?"
 * Every capability is a real AuthorizationService.canAccess decision for the
 * resolved request user — nothing is inferred from kind, role names, or the
 * organization aggregate (GET /settings/permissions is unsuitable per record).
 *
 * Leakage rules (the Access panel's hard boundary):
 *  - a record the viewer may NOT read answers 404 with NO kind, NO title, NO
 *    membership — existence is not revealed (same posture as
 *    IdentityHandlers.getAccessPolicy's unreadable branch);
 *  - grant/role explanations are echoed only when the viewer may read the
 *    target (they describe the target's own policy, which the read already
 *    licensed);
 *  - an anonymous / system context gets an accurate label ('system'), never a
 *    fabricated user;
 *  - readable NEVER implies save/export/sign: each capability is its own
 *    canAccess check ('write' covers editing; there is no export/sign action
 *    in the declared vocabulary, so those capabilities are simply absent —
 *    the panel must not invent them).
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { RecordStore } from '../../store/types.js';
import type { LocalIdentityService } from '../../security/LocalIdentityService.js';
import type { AuthorizationService } from '../../security/AuthorizationService.js';
import type { AccessAction, AccessRole } from '../../security/AccessControlService.js';

/** The action vocabulary the panel may ask about — the DECLARED AccessAction
 *  set, mapped to plain-language capability keys. Adding an action here is a
 *  data edit, never a TS branch. */
const CAPABILITY_ACTIONS: ReadonlyArray<{ capability: string; action: AccessAction }> = [
  { capability: 'read', action: 'read' },
  { capability: 'edit', action: 'write' },
  { capability: 'operate', action: 'operate' },
  { capability: 'quality-review', action: 'quality-review' },
  { capability: 'admin', action: 'admin' },
];

export interface WorkspaceContextAccessCapabilities {
  read: boolean
  edit: boolean
  operate: boolean
  'quality-review': boolean
  admin: boolean
}

export interface WorkspaceContextAccessGrantView {
  principalType: 'user' | 'group' | 'project'
  principalId: string
  role: AccessRole
}

export interface WorkspaceContextAccessResponse {
  recordId: string
  /** Record kind ONLY when the viewer may read it (never on the 404 path). */
  kind: string | null
  /** The viewer this summary is scoped to — the server-resolved identity. */
  viewer: {
    userId: string | null
    /** 'user' = authenticated/local user; 'system' = anonymous/system context. */
    context: 'user' | 'system'
  }
  capabilities: WorkspaceContextAccessCapabilities
  /** Effective policy grants (secondary detail) — only on the readable path. */
  grants: WorkspaceContextAccessGrantView[]
  /** True when access flows through an inherited (parent) policy. */
  inherited: boolean
}

export interface WorkspaceContextAccessHandlerOptions {
  store: RecordStore
  identityService: LocalIdentityService
  authorizationService: AuthorizationService
}

/** The parent-scope answer for the workspace strip's "verified parent" field.
 *  `denied`/`unknown` carry NO studyId and NO title — a relationship the
 *  viewer may not see is never named (leak posture identical to the access
 *  read's 404 branch). */
export interface WorkspaceContextParentAnswer {
  relationship: 'authorized' | 'denied' | 'unknown'
  /** Present ONLY on the authorized path. */
  studyId?: string
  /** Display text ONLY on the authorized path. */
  title?: string
}

export interface WorkspaceContextParentResponse {
  recordId: string
  /** null = the target names no parent project (e.g. a study itself) — there
   *  is no parent question, which is NOT the same as an inaccessible one. */
  parent: WorkspaceContextParentAnswer | null
}

export interface WorkspaceContextAccessHandlers {
  getTargetAccess(
    request: FastifyRequest<{ Querystring: { recordId?: string } }>,
    reply: FastifyReply,
  ): Promise<unknown>
  getParentScope(
    request: FastifyRequest<{ Querystring: { recordId?: string } }>,
    reply: FastifyReply,
  ): Promise<unknown>
}

export function createWorkspaceContextAccessHandlers(
  options: WorkspaceContextAccessHandlerOptions,
): WorkspaceContextAccessHandlers {
  const { store, identityService, authorizationService } = options;

  return {
    async getTargetAccess(request, reply) {
      const recordId = request.query?.recordId;
      if (!recordId) {
        reply.status(400);
        return { error: 'MISSING_RECORD_ID', message: 'query.recordId is required' };
      }

      // Self-only: the viewer is ALWAYS the resolved request identity — a
      // caller can never ask about another user's effective access here.
      const resolved = await identityService.resolveRequestUser(request);
      const viewerId = resolved.userId;

      const record = await store.get(recordId);
      if (!record) {
        reply.status(404);
        return { error: 'NOT_FOUND', message: `Record not found: ${recordId}` };
      }

      // Read gate: an unreadable target answers 404 with NO kind/title/
      // membership — existence is not revealed beyond the id the caller
      // already supplied.
      if (!(await authorizationService.canAccess(viewerId, 'read', record))) {
        reply.status(404);
        return { error: 'NOT_FOUND', message: `Record not found: ${recordId}` };
      }

      // Every capability is its OWN server decision for this viewer — no
      // inference, no organization aggregate.
      const decided: Record<string, boolean> = {};
      for (const { capability, action } of CAPABILITY_ACTIONS) {
        decided[capability] = await authorizationService.canAccess(viewerId, action, record);
      }
      const capabilities = decided as unknown as WorkspaceContextAccessCapabilities;

      const kindPayload = record.payload as { kind?: unknown } | undefined;
      const kind =
        typeof kindPayload?.kind === 'string' ? kindPayload.kind : (record.meta?.kind ?? null);

      // Grant explanations: only the effective policy's own grants, echoed for
      // a viewer who may read the target. Inherited = no direct policy but an
      // effective one resolved from a parent.
      const direct = await authorizationService.findPolicyForRecord(recordId);
      const effective = await authorizationService.resolveEffectivePolicy(record);
      const grants: WorkspaceContextAccessGrantView[] = (effective?.grants ?? [])
        .filter((grant) => grant && typeof grant === 'object')
        .map((grant) => ({
          principalType: grant.principalType,
          principalId: grant.principalId,
          role: grant.role,
        }));

      return {
        recordId,
        kind,
        viewer: {
          userId: viewerId ?? null,
          context: resolved.isSystem || viewerId == null ? 'system' : 'user',
        },
        capabilities,
        grants,
        inherited: !direct && Boolean(effective),
      } satisfies WorkspaceContextAccessResponse;
    },

    /**
     * The workspace strip's PARENT question: "which project (study) owns this
     * target, and may the CURRENT viewer see it?" The parent chain is READ
     * from the record's declared data (payload.studyId / links.studyId — the
     * same candidate fields AuthorizationService's parent chain uses), and
     * visibility is a real canAccess('read') decision on the parent record —
     * never inferred from the child's own readability.
     *
     * Answers:
     *  - target unreadable/absent            => { relationship: 'unknown' }
     *    (the relationship cannot be established; nothing else is revealed);
     *  - target readable, names no studyId    => { parent: null }
     *    (no parent question — distinct from inaccessible);
     *  - parent readable                      => authorized + studyId + title;
     *  - parent present but unreadable/absent => { relationship: 'denied' }
     *    with NO studyId and NO title (existence not revealed).
     */
    async getParentScope(request, reply) {
      const recordId = request.query?.recordId;
      if (!recordId) {
        reply.status(400);
        return { error: 'MISSING_RECORD_ID', message: 'query.recordId is required' };
      }

      const resolved = await identityService.resolveRequestUser(request);
      const viewerId = resolved.userId;

      const record = await store.get(recordId);
      if (!record || !(await authorizationService.canAccess(viewerId, 'read', record))) {
        // Unreadable target: the relationship cannot be established, and no
        // further fact about the target is echoed.
        return { recordId, parent: { relationship: 'unknown' } } satisfies WorkspaceContextParentResponse;
      }

      const payload = record.payload as { studyId?: unknown; links?: unknown } | undefined;
      const links = payload?.links && typeof payload.links === 'object' ? (payload.links as Record<string, unknown>) : {};
      const parentStudyId =
        (typeof payload?.studyId === 'string' && payload.studyId) ||
        (typeof links.studyId === 'string' && links.studyId) ||
        null;
      if (!parentStudyId || parentStudyId === recordId) {
        return { recordId, parent: null } satisfies WorkspaceContextParentResponse;
      }

      const parent = await store.get(parentStudyId);
      if (!parent || !(await authorizationService.canAccess(viewerId, 'read', parent))) {
        // Denied: no studyId, no title — the parent is never named.
        return { recordId, parent: { relationship: 'denied' } } satisfies WorkspaceContextParentResponse;
      }

      const parentPayload = parent.payload as { name?: unknown; title?: unknown } | undefined;
      const title =
        (typeof parentPayload?.name === 'string' && parentPayload.name) ||
        (typeof parentPayload?.title === 'string' && parentPayload.title) ||
        undefined;
      return {
        recordId,
        parent: {
          relationship: 'authorized',
          studyId: parentStudyId,
          ...(title !== undefined ? { title } : {}),
        },
      } satisfies WorkspaceContextParentResponse;
    },
  };
}