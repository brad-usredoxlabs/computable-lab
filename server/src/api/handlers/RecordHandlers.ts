import { controlled, governed } from '../../integrity/Boundary.js';
import { validateMoves } from '../../workspace/validateMoves.js'
import {retrievalPolicy,ReadAccessError} from '../../security/SourceReadService.js';
import type {SourceReadService,ReadView} from '../../security/SourceReadService.js';
import { RecordAuthoringBoundary } from './RecordAuthoringBoundary.js';
/**
 * RecordHandlers — HTTP handlers for record CRUD operations.
 * 
 * These handlers are thin wrappers around RecordStore.
 * Lightweight normalization hooks are permitted where the product needs
 * ergonomic record authoring without exposing backend logistics.
 */

import type { FastifyRequest, FastifyReply } from 'fastify';
import type { RecordEnvelope, RecordStore } from '../../store/types.js';
import type { IndexManager } from '../../index/IndexManager.js';
import { createEnvelope, extractRecordId } from '../../types/RecordEnvelope.js';
import type {
  CreateRecordRequest,
  UpdateRecordRequest,
  ListRecordsQuery,
  RecordResponse,
  RecordMutationResponse,
  ListRecordsResponse,
  ApiError,
} from '../types.js';
import type { ResolvedIdentity } from '../../identity/GitHubIdentity.js';
import type { MaterialTrackingConfig } from '../../config/types.js';
import { MaterialUsagePolicyError, normalizeEventGraphMaterialUsage } from '../../materials/AddMaterialSupport.js';
import { withPlacementInputs } from '../../run-workspace/placementInputs.js';
import { askInquiry, projectLinks, type InquiryModel } from '../../knowledge/InquiryRead.js';
import { LOCAL_SCHEMA, ProtocolDesign } from '../../knowledge/ProtocolDesign.js';
import { proposalsFor } from '../../knowledge/InquiryProposal.js';
import { findOutcomes } from '../../knowledge/InquiryOutcome.js';
import { checkExperimentIntent, prepareInquiry } from '../../knowledge/ProjectInquiry.js';
import { randomUUID } from 'node:crypto';
import { RecordRevisionService, RevisionError, contentHash, controlledContent, object, revisionRef, token } from '../../revisions/RecordRevisionService.js';
import { acceptProtocolGraph } from '../../revisions/ProtocolUseService.js';
import { LifecycleEngine } from '../../lifecycle/LifecycleEngine.js';
import { defaultContentLockedStates } from '../../lifecycle/contentLockDefault.js';
import { checkLifecycleTransition } from '../../lifecycle/lifecycleMiddleware.js';
import type { LocalIdentityService, ResolvedRequestUser } from '../../security/LocalIdentityService.js';
import { LOCAL_ADMIN_USER_ID } from '../../security/LocalIdentityService.js';
import type { AuthorizationService, AclSnapshot, MintPrincipalRefusal } from '../../security/AuthorizationService.js';
import type { OwnershipPolicyService } from '../../security/OwnershipPolicyService.js';
import type { AccessAction } from '../../security/AccessControlService.js';
import type { RoleResolver } from '../../security/RoleResolver.js';
import type { AuthoringPolicy } from '../../lint/types.js';
import { authoringGateActive, authoringGuardFiresOnUpdate, authoringPolicyPasses } from '../../lint/AuthoringGuard.js';
import type { PolicyDisposition } from '../../policy/types.js';
import type { AuditEventService } from '../../governance/AuditEventService.js';
import type { KindLifecycleRegistry } from '../../registry/KindLifecycleRegistry.js';
import { findDanglingReferences } from '../../store/referenceCascade.js';
import { validateEmpiricalCompetency } from '../../validation/EmpiricalCompetency.js';
import { getLabwareDefinitionRegistry } from '../../registry/LabwareDefinitionRegistry.js';

/** Schema-driven provenance check: describes which fields the target schema accepts */
interface SchemaProvenanceCheck {
  hasCreatedAt: boolean;
  hasUpdatedAt: boolean;
  hasCreatedBy: boolean;
  allowsAny: boolean;
}

interface RecordHandlerSecurityOptions {
  platformRegistry?: import('../../platform-registry/PlatformRegistry.js').PlatformRegistry;
  actionProvenance?:()=>import('../../provenance/ActionProvenanceService.js').ActionProvenanceService|undefined;
  sourceReads?:SourceReadService|undefined;
  identityService?: Pick<LocalIdentityService,'resolveRequestUser'>;
  inquiryModel?: () => InquiryModel | undefined;
  authorizationService?: AuthorizationService;
  verifyDocumentSession?: (request: FastifyRequest, id: string) => Promise<boolean>;
  ownershipPolicyService?: OwnershipPolicyService;
  roleResolver?: RoleResolver;
  getPolicySettings?: () => { enforceTransitionRoles: PolicyDisposition; authoringGate?: PolicyDisposition; requireVerifiedSessionIdentity?: PolicyDisposition };
  /** Appends join Git authoring transactions; legacy filesystem appends remain best-effort. */
  auditService?: AuditEventService;
  /**
   * Kinds that can never be updated or deleted (append-only governance
   * records). Absent accessor → nothing is protected (system works with the
   * config ripped out).
   */
  getAppendOnlyKinds?: () => string[];
  /** W2-5 OQ1: kinds whose ordinary review edits capture a revision + audit event. */
  getRevisionOnEditKinds?: () => string[];
  /** Kinds whose new snapshot is also preserved with the acting author. */
  getRevisionAfterEditKinds?: () => string[];
  /**
   * Declarative actor-side authoring gates, keyed by schema id. Sourced from
   * *.lint.yaml `authoring:` blocks via the LintEngine; absent accessor →
   * no authoring gates (system works with the wiring ripped out).
   */
  getAuthoringPolicy?: (schemaId: string) => AuthoringPolicy | undefined;
  /**
   * Schema-driven provenance check: which fields the target schema accepts.
   * Absent accessor → kind-based fallback (backward compat; system works with
   * the wiring ripped out). NO kind names in TS — the schema shape decides.
   */
  getSchemaProperties?: (schemaId: string) => SchemaProvenanceCheck | undefined;
  /**
   * QMS7-3: registry-kind lifecycle coverage, loaded from
   * schema/registry/registry-kinds.registry.yaml via KindLifecycleRegistry.
   * Absent accessor → no stamp-at-create (every existing path is unchanged;
   * the system works with the wiring ripped out). NO kind names in TS — the
   * coverage data decides which creates are stamped as governed drafts.
   */
  getKindLifecycleCoverage?: () => KindLifecycleRegistry | undefined;
}

/** Body of an update request extended with optional presented signature refs. */
type UpdateRecordBodyWithSignatures = UpdateRecordRequest & {
  inquiryProposalId?: string;
  signatureRefs?: string[];
};

function payloadObject(payload: unknown): Record<string, unknown> {
  return payload && typeof payload === 'object' ? payload as Record<string, unknown> : {};
}

function payloadKind(payload: unknown): string | undefined {
  const kind = payloadObject(payload).kind;
  return typeof kind === 'string' ? kind : undefined;
}

/**
 * PROTO-AI-5 — protocol step write gates for the whole-record PUT path.
 *
 * Mirrors the human editor's client-only gate module
 * (`app/src/event-editor/right-pane/protocol/protocolStepEditing.ts`:
 * ≥1-step :90, executed-undeletable :91-92 startedAt OR completedAt — the
 * stricter rule, the campaign's symmetry target — duplicate stepId :78) onto
 * the server, following the EXISTING server gate pattern: a route-level
 * conditional returning a stable machine-readable code BEFORE the store write
 * (cf. `MaterialPrepHandlers.ts:1153-1157` ≥1-step check and the
 * CONTROLLED_RECORD_LOCKED block below at :798-799). Ajv (`minItems:1`,
 * `schema/workflow/protocol.schema.yaml:301-303`) stays the structural
 * authority; this adds the STABLE CODE the schema path cannot name.
 *
 * Returns null when the write may proceed. Codes reuse the step endpoints'
 * vocabulary: MIN_STEPS_REMAIN / STEP_ALREADY_EXECUTED / DUPLICATE_STEP_ID.
 */
function protocolStepWriteGate(
  previousPayload: Record<string, unknown>,
  proposedPayload: Record<string, unknown>,
): { status: number; code: string; message: string } | null {
  if (previousPayload.kind !== 'protocol' || proposedPayload.kind !== 'protocol') return null;
  const asSteps = (v: unknown) => (Array.isArray(v) ? (v as Array<Record<string, unknown>>) : undefined);
  const previousSteps = asSteps(previousPayload.steps);
  const nextSteps = asSteps(proposedPayload.steps);

  // G3 ≥1 step must remain (client protocolStepEditing.ts:90; schema minItems 1).
  // Fires when the write would leave the protocol step-less: absent steps, or
  // a steps[] that DROPS from a non-empty previous. (A record already stored
  // without steps — a malformed legacy row, schema-illegal at creation — may
  // still be edited; this gate guards the deletion, not pre-existing rot.)
  if (!nextSteps || (previousSteps && previousSteps.length > 0 && nextSteps.length === 0)) {
    return { status: 422, code: 'MIN_STEPS_REMAIN', message: 'A protocol needs at least one step. Add another step before deleting this one.' };
  }
  if (previousSteps) {
    // G1 executed steps are undeletable (client protocolStepEditing.ts:91-92):
    // startedAt OR completedAt. Deletions on this path are payload-subtractive,
    // so comparing executed stepIds existing-vs-proposed is the whole gate.
    const surviving = new Set(nextSteps.map((s) => s.stepId));
    const deletedExecuted = previousSteps.find((s) => {
      const meta = s.executionMeta as { startedAt?: string; completedAt?: string } | undefined;
      return Boolean(meta && (meta.startedAt || meta.completedAt)) && !surviving.has(s.stepId);
    });
    if (deletedExecuted) {
      return { status: 400, code: 'STEP_ALREADY_EXECUTED', message: `Step '${deletedExecuted.stepId}' cannot be deleted — it has already been executed` };
    }
  }
  // G4 stepIds must be unique (client protocolStepEditing.ts:78; POST /steps
  // DUPLICATE_STEP_ID at protocol-steps.ts:426-429 — same code, same status).
  const ids = nextSteps.map((s) => s.stepId);
  if (new Set(ids).size !== ids.length) {
    const dup = ids.find((id, i) => ids.indexOf(id) !== i);
    return { status: 400, code: 'DUPLICATE_STEP_ID', message: `Step '${dup}' already exists in protocol '${previousPayload.recordId ?? ''}'` };
  }
  return null;
}

/**
 * W2-5 §3.4a — extraction-draft review-write gate. Mirrors
 * protocolStepWriteGate EXACTLY: runs AFTER the controlled lock and BEFORE
 * the store write, so a refusal persists nothing. Compares previous-vs-
 * proposed payload SHAPE only — no domain literals, no kind policy invented
 * in TS (the codes are the stable machine-readable contract).
 *
 * The MEANT drafts (candidates[].draft) are the ALLOWED edit surface; the
 * gate protects what a review edit must never move:
 * - XDR_SOURCE_LOCKED: the source_artifact object changed at all.
 * - XDR_CANDIDATE_STATUS_REGRESSION: a candidate status moves
 *   promoted/rejected -> absent or to the other terminal value.
 * - XDR_CANDIDATE_LOCKED: the draft body of a candidate whose status is
 *   promoted/rejected drifted (deep-equal of the candidate minus `status`).
 */
function extractionDraftWriteGate(
  previousPayload: Record<string, unknown>,
  proposedPayload: Record<string, unknown>,
): { status: number; code: string; message: string } | null {
  if (previousPayload.kind !== 'extraction-draft') return null;
  const asCandidates = (v: unknown) => (Array.isArray(v) ? (v as Array<Record<string, unknown>>) : undefined);
  const previousCandidates = asCandidates(previousPayload.candidates) ?? [];
  const nextCandidates = asCandidates(proposedPayload.candidates) ?? [];

  // Source artifact is immutable provenance: any change at all is refused.
  if (contentHash(previousPayload.source_artifact ?? null) !== contentHash(proposedPayload.source_artifact ?? null)) {
    return { status: 409, code: 'XDR_SOURCE_LOCKED', message: 'The source artifact of an extraction-draft is immutable.' };
  }

  // Candidate identity = its content minus `status` (content-addressed, so
  // pairing never depends on array order). A terminal candidate whose body
  // survives unchanged may only keep its terminal status; a body that drifts
  // or a candidate that vanishes is a locked-candidate violation.
  const stripStatus = (o: Record<string, unknown>): string => {
    const copy = { ...o };
    delete copy.status;
    return contentHash(copy);
  };
  for (const previous of previousCandidates) {
    const previousStatus = previous.status;
    if (previousStatus !== 'promoted' && previousStatus !== 'rejected') continue;
    const previousBody = stripStatus(previous);
    const match = nextCandidates.find((c) => stripStatus(c) === previousBody);
    if (match) {
      if (match.status !== previousStatus) {
        return { status: 409, code: 'XDR_CANDIDATE_STATUS_REGRESSION', message: `Candidate status '${previousStatus}' cannot move to '${String(match.status ?? 'unset')}'.` };
      }
      continue;
    }
    return { status: 409, code: 'XDR_CANDIDATE_LOCKED', message: `Candidate '${String(previous.target_kind)}' is already ${previousStatus}; its draft body is locked and it cannot be removed.` };
  }
  return null;
}

function parentRecordIds(payload: unknown): string[] {
  const p = payloadObject(payload);
  const links = p.links && typeof p.links === 'object' ? p.links as Record<string, unknown> : {};
  const candidates = [
    p.runId,
    links.runId,
    p.plannedRunId,
    links.plannedRunId,
    p.experimentId,
    links.experimentId,
    p.studyId,
    links.studyId,
  ];
  return [...new Set(candidates.filter((id): id is string => typeof id === 'string' && id.length > 0))];
}

function accessDeniedError(message: string): ApiError {
  return { error: 'FORBIDDEN', message };
}

/**
 * QMS7-4 (ruling B) — generic record-ref walk: collect the target ids of every
 * record-ref object in a payload (the declared ref shape: an object carrying a
 * string `type` and a string `id`, cf. schema/lab/datatypes/ref.schema.yaml —
 * the same generic shape extractRoleAssignments demonstrates). NO kind names:
 * the walk is structural, and only the coverage data decides what is covered.
 */
function collectRecordRefIds(payload: unknown): Set<string> {
  const ids = new Set<string>();
  const visit = (node: unknown, depth: number): void => {
    if (depth > 6) return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1);
      return;
    }
    if (!node || typeof node !== 'object') return;
    const obj = node as Record<string, unknown>;
    if (typeof obj.id === 'string' && obj.id.length > 0 && typeof obj.type === 'string' && obj.type.length > 0) {
      ids.add(obj.id);
    }
    for (const value of Object.values(obj)) visit(value, depth + 1);
  };
  visit(payload, 0);
  return ids;
}

/**
 * QMS7-4 archive guard (ruling B, API-level): a NEW operational assignment to
 * a record whose kind is COVERED (per the coverage data) and whose lifecycle
 * state is TERMINAL (per the lifecycle YAML, via the engine's read-only
 * terminalStates getter) is refused before anything durable.
 *
 * - exemptKinds come from the coverage file's archiveGuard block (evidence
 *   kinds are not operational assignments);
 * - the guard is scoped to COVERED kinds only — governed kinds' lifecycles are
 *   untouched (V7 coverage scope);
 * - reads are never guarded (ruling B: archived stays readable/referenceable);
 * - on update, refs already present in the previous payload are historical and
 *   stay legal — only refs NEWLY pointing at a terminal covered target fire;
 * - absent guard data / absent engine → the caller skips this entirely.
 *
 * Returns the denial message, or null when the write may proceed.
 */
export async function archivedTargetAssignmentDenial(
  store: RecordStore,
  coverage: KindLifecycleRegistry,
  engine: LifecycleEngine,
  sourcePayload: Record<string, unknown>,
  proposedRefIds: Set<string>,
  previousRefIds?: Set<string>,
): Promise<string | null> {
  const guard = coverage.archiveGuard;
  if (!guard) return null;
  const sourceKind = payloadKind(sourcePayload);
  if (sourceKind && guard.exemptKinds.includes(sourceKind)) return null;

  for (const targetId of proposedRefIds) {
    // Historical referenceability: a ref that already pointed here is not new.
    if (previousRefIds?.has(targetId)) continue;
    const target = await store.get(targetId);
    if (!target) continue;
    const targetPayload = payloadObject(target.payload);
    const targetKind = payloadKind(targetPayload);
    if (!targetKind) continue;
    const entry = coverage.entryFor(targetKind);
    if (!entry) continue; // not a covered kind — out of the guard's scope
    const targetLifecycleId = typeof targetPayload.lifecycleId === 'string' ? targetPayload.lifecycleId : undefined;
    if (!targetLifecycleId) continue;
    const terminal = engine.terminalStates(targetLifecycleId);
    if (!terminal) continue;
    // Lifecycle state only — never the DOMAIN status (the `state ?? status`
    // conflation is bait #5; covered records always carry an explicit state).
    const targetState = typeof targetPayload.state === 'string' ? targetPayload.state : undefined;
    if (targetState === undefined || !terminal.has(targetState)) continue;
    return `${targetId} is archived under the ${targetLifecycleId} lifecycle and cannot receive new assignments.`;
  }
  return null;
}

function unauthenticatedError(message: string): ApiError {
  return { error: 'UNAUTHENTICATED', message };
}

/**
 * Create record handlers bound to a RecordStore and optional IndexManager.
 */
const verified = new WeakSet<object>();
export function createRecordHandlers(
  store: RecordStore,
  indexManager?: IndexManager,
  identity?: ResolvedIdentity,
  getMaterialTracking?: () => MaterialTrackingConfig | undefined,
  lifecycleEngine?: LifecycleEngine,
  /**
   * Called after a successful event-graph record update with the linked run
   * id (manual edits, drag/drop, etc.) so the AI prompt warmer can refresh
   * its compiled context. Best-effort; debouncing happens in the warmer.
   */
  onEventGraphMutated?: (runId: string) => void,
  security?: RecordHandlerSecurityOptions,
  createClock: () => string = () => new Date().toISOString(),
) {
  const inquiryProposals = proposalsFor(store);
  const protocolDesign = new ProtocolDesign(store);
  const resolveRequestUser = async (request: FastifyRequest, reply: FastifyReply, readOnly = false): Promise<ResolvedRequestUser | null> => {
    if (!security?.identityService) return { userId: null, isSystem: true };
    // Plan 4 (M1.1): under a bundle that denies header-spoofed identity
    // (POL-REGULATED), governed writes/transitions/signatures require a
    // verified x-cl-session; a bare x-user-id fails closed with 401
    // IDENTITY_REQUIRED. Data-driven — the policy bundle decides, never TS.
    // Reads stay open (plan: "do not enforce on read routes") — the method
    // check is transport semantics, not domain policy.
    const isRead = readOnly || request.method === 'GET' || request.method === 'HEAD';
    const requireSessionIdentity =
      !isRead && security.getPolicySettings?.().requireVerifiedSessionIdentity === 'deny';
    const user = await security.identityService.resolveRequestUser(request, {
      // Reads resolve exactly like GET /api/me (session -> explicit header ->
      // active local fallback) so a fresh browser is never told "authenticated
      // session" while every record read 401s. Non-GET calls keep requiring an
      // explicit identity: governed writes never act as an anonymous caller.
      requireExplicitIdentity: !isRead,
      ...(requireSessionIdentity ? { requireSessionIdentity: true } : {}),
    });
    if (!user.userId) {
      if (requireSessionIdentity && user.reason === 'IDENTITY_REQUIRED') {
        // Fail closed with the stable code (precedent: ProtocolHandlers, run-execution).
        // The marker is read by identityRefusal() so handlers return the
        // IDENTITY_REQUIRED body exactly once (never a double send).
        (reply as FastifyReply & { __identityRequired?: boolean }).__identityRequired = true;
      }
      reply.status(401);
      return null;
    }
    if (security.verifyDocumentSession && await security.verifyDocumentSession(request, user.userId)) verified.add(user);
    return user;
  };

  /** Error body for an unresolved identity: IDENTITY_REQUIRED when the active
   * bundle demanded a verified session, otherwise the legacy UNAUTHENTICATED. */
  const identityRefusal = (reply: FastifyReply): ApiError =>
    (reply as FastifyReply & { __identityRequired?: boolean }).__identityRequired
      ? { error: 'IDENTITY_REQUIRED', message: 'A verified session is required under the active policy bundle.' }
      : unauthenticatedError('A valid local user is required');

  const readViews=new WeakMap<AclSnapshot,Promise<ReadView>>();
  const canAccess = async (
    user: ResolvedRequestUser,
    action: AccessAction,
    record: Awaited<ReturnType<RecordStore['get']>>,
    snapshot?: AclSnapshot,
  ): Promise<boolean> => {
    if (record && controlled(record) && security?.verifyDocumentSession) {
      if (!verified.has(user) || !security.authorizationService) return false;
      const payload = object(record.payload);
      const source = payload.kind === 'signature' ? await store.get(String(object(payload.subject).recordId))
        : payload.kind === 'record-revision' ? await store.get(String(payload.sourceRecordId)) : record;
      return !!source && !!await security.authorizationService.resolveEffectivePolicy(source,new Set(),snapshot)
        && security.authorizationService.canAccess(user.userId,action,source,snapshot);
    }
    if(action==='read'&&record&&security?.sourceReads){
      if(!user.userId)return false;
      let view=snapshot?readViews.get(snapshot):undefined;
      if(!view){view=security.sourceReads.view({userId:user.userId});if(snapshot)readViews.set(snapshot,view);}
      return (await view).canRead(record.recordId);
    }
    if (record && payloadKind(record.payload) === 'record-revision') {
      const source = await store.get(String(payloadObject(record.payload).sourceRecordId));
      if (!source) return false;
      return !security?.authorizationService || security.authorizationService.canAccess(user.userId, action, source, snapshot);
    }
    if (!record || !security?.authorizationService) return true;
    return security.authorizationService.canAccess(user.userId, action, record, snapshot);
  };

  /**
   * Evaluate a declarative authoring policy (from *.lint.yaml) against the
   * resolved session actor. Returns null when the actor passes (or no
   * policy is declared); otherwise the reply is set to 403 and the deny
   * code is returned. Values come from YAML; nothing here is kind- or
   * role-specific.
   *
   * `lifecycleId` scopes the role lookup exactly like the lifecycle-transition
   * leg does (rolesFor(userId, nextLifecycleId)): a grant bound to another
   * lifecycle is inert here, while an unscoped grant stays a superset
   * (RoleResolver's declared semantics). Absent scope ⇒ today's unscoped call.
   */
  const checkAuthoringPolicy = async (
    policy: AuthoringPolicy,
    user: ResolvedRequestUser,
    reply: FastifyReply,
    lifecycleId?: string,
  ): Promise<string | null> => {
    const actorContext = {
      userId: user.userId,
      isSystem: user.isSystem,
      isLocalAdmin: user.userId === LOCAL_ADMIN_USER_ID,
      roles:
        security?.roleResolver && user.userId
          ? await security.roleResolver.rolesFor(user.userId, lifecycleId)
          : [],
    };
    if (authoringPolicyPasses(policy, actorContext)) return null;
    reply.status(403);
    return policy.denyCode ?? 'AUTHORING_FORBIDDEN';
  };

  const boundary = new RecordAuthoringBoundary(store,security?.actionProvenance);
  const handlers = {
    async readInquiry(request: FastifyRequest<{ Params: { id: string }; Body: unknown }>, reply: FastifyReply) {
      reply.header('Cache-Control', 'private, no-store');
      const user = await resolveRequestUser(request, reply);
      if (!user) return identityRefusal(reply);
      if (!user.userId) {
        reply.status(401);
        return unauthenticatedError('Choose a local user to read project evidence.');
      }
      const snapshot = await security?.authorizationService?.buildAclSnapshot();
      const cache = new Map<string, RecordEnvelope | null>();
      async function read(id: string) {
        if (cache.has(id)) return cache.get(id) ?? null;
        const record = id ? await store.get(id) : null;
        const allowed = record && await canAccess(user!, 'read', record, snapshot) ? record : null;
        cache.set(id, allowed);
        return allowed;
      }
      try {
        const study = await read(request.params.id);
        if (!study || payloadKind(study.payload) !== 'study') throw new RevisionError('NOT_FOUND', 'Project unavailable.', 404);
        const body = object(request.body);
        if (!body.expectedSha || token(study) !== body.expectedSha) {
          throw new RevisionError('STALE_RECORD', 'Reload the project to review its latest revision.');
        }
        if (body.action === 'outcomes') return await findOutcomes(store, study, body, read);
        if (body.action === 'design') {
          return await protocolDesign.review(study, body, user.userId, read, security?.inquiryModel?.());
        }
        if (body.action === 'experiments') {
          const history = payloadObject(study.payload).inquiry;
          const entry = Array.isArray(history) && history.map(payloadObject).find(e => e.id === body.entryId);
          if (!entry || (entry.type !== 'gap' && entry.type !== 'intent')) {
            throw new RevisionError('INVALID_SCOPE', 'Choose a recorded gap or investigation.', 422);
          }
          const experiments = [];
          for (const experiment of await store.list({ kind: 'experiment' })) {
            const payload = payloadObject(experiment.payload);
            const link = payloadObject(payload.inquiryIntent);
            if (payload.studyId !== study.recordId || link.questionId !== entry.questionId ||
                (entry.type === 'gap' ? link.gapId : link.intentId) !== entry.id) continue;
            if (await canAccess(user, 'read', experiment, snapshot)) {
              experiments.push({ id: experiment.recordId, title: payload.title, state: payload.state });
            }
          }
          return { experiments };
        }
        if (body.action === 'links') return await projectLinks(study, store, read);
        if (body.action === 'reject') return inquiryProposals.reject(String(body.proposalId), study, user.userId);
        if (body.action === 'propose') {
          return await inquiryProposals.propose(study, body, user.userId, read, security?.inquiryModel?.());
        }
        if (body.action === 'ask') return await askInquiry(study, body, read, security?.inquiryModel?.());
        throw new RevisionError('INVALID_ACTION', 'Choose a project read action.', 422);
      } catch (err) {
        if (!(err instanceof RevisionError)) throw err;
        reply.status(err.status);
        return { error: err.code, message: err.message };
      }
    },
    async listRevisions(request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
      const user = await resolveRequestUser(request, reply);
      if (!user) return identityRefusal(reply);
      const source = await store.get(request.params.id);
      if (!source || !(await canAccess(user, 'read', source))) return reply.code(404).send({ error: 'NOT_FOUND' });
      return { records: await new RecordRevisionService(store).list(source.recordId) };
    },
    async draftCopy(request: FastifyRequest<{ Params: { id: string }; Body: { recordId?: string; payload?: Record<string, unknown>; expectedSha?: string } }>, reply: FastifyReply) {
      try {
        const draftMintRefusals: MintPrincipalRefusal[] = [];
        const user = await resolveRequestUser(request, reply);
        if (!user) return identityRefusal(reply);
        const source = await store.get(request.params.id);
        if (!source || !(await canAccess(user, 'write', source))) return reply.code(404).send({ error: 'NOT_FOUND' });
        if (!['protocol', 'controlled-document'].includes(String(payloadKind(source.payload)))) return reply.code(422).send({ error: 'DRAFT_COPY_UNSUPPORTED' });
        if (request.body.expectedSha && token(source) !== request.body.expectedSha) return reply.code(409).send({ error: 'STALE_RECORD', message: 'Reload before creating a draft copy.' });
        const revision = await governed(request, user.userId, source.recordId, 'snapshot', source.payload, [], () => new RecordRevisionService(store).capture(source, user.userId ?? 'system', 'derivation'));
        const recordId = request.body.recordId ?? `${payloadKind(source.payload) === 'protocol' ? 'PRT' : 'DOC'}-${randomUUID().replaceAll('-', '').slice(0, 16).toUpperCase()}`;
        const payload = { ...object(source.payload), ...request.body.payload, recordId, state: 'draft', createdBy: user.userId, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), derivedFromRevisionRef: revisionRef(revision.recordId) };
        for (const key of ['protocolRevisionRef', 'latestRevisionRef', 'signatureRefs', 'approvals', 'reviewerRef', 'approverRef', 'authorRef']) delete (payload as Record<string, unknown>)[key];
        if (payloadKind(source.payload) === 'protocol') {
          (payload as Record<string, unknown>).version = '0.1.1';
          if ('id' in payload) (payload as Record<string, unknown>).id = recordId;
        }
        if (payloadKind(source.payload) === 'controlled-document') {
          delete (payload as Record<string, unknown>).recordId;
          (payload as Record<string, unknown>).id = recordId;
        }
        const result = await governed(request, user.userId, recordId, 'copy', undefined, [], () => store.create({ envelope: { recordId, schemaId: source.schemaId, payload }, message: `Draft from ${source.recordId}` }));
        if (!result.success) return reply.code(422).send({ error: result.error, validation: result.validation });
        draftMintRefusals.push(...(result.mintRefusals ?? []));
        if (result.envelope && user.userId) {
          // OWN-15 FIX-2: mint refusals surface response-level here too (this
          // call site previously dropped them).
          await security?.authorizationService?.ensureOwnerPolicy(result.envelope, user.userId, draftMintRefusals);
        }
        return {
          success: true,
          record: result.envelope ?? await store.get(recordId),
          ...(draftMintRefusals.length > 0 ? { mintRefusals: draftMintRefusals } : {}),
        };
      } catch (error) { return reply.code(error instanceof RevisionError ? error.status : 500).send({ error: error instanceof RevisionError ? error.code : 'DRAFT_COPY_FAILED', message: String(error) }); }
    },
    async acceptGraph(request: FastifyRequest<{ Params: { id: string }; Body: { expectedSha: string } }>, reply: FastifyReply) {
      try {
        const user = await resolveRequestUser(request, reply);
        if (!user) return identityRefusal(reply);
        const graph = await store.get(request.params.id);
        if (!graph || !(await canAccess(user, 'write', graph))) return reply.code(404).send({ error: 'NOT_FOUND' });
        const sourceId = object(object(graph.payload).protocolSource).recordId;
        const source = typeof sourceId === 'string' ? await store.get(sourceId) : null;
        if (source && !(await canAccess(user, 'read', source))) return reply.code(403).send({ error: 'FORBIDDEN' });
        return { success: true, ...await acceptProtocolGraph(store, graph.recordId, user.userId ?? 'system', request.body.expectedSha) };
      } catch (error) { return reply.code(error instanceof RevisionError ? error.status : 500).send({ error: error instanceof RevisionError ? error.code : 'GRAPH_ACCEPT_FAILED', message: String(error) }); }
    },
    /**
     * GET /records
     * List records with optional filtering.
     */
    async listRecords(
      request: FastifyRequest<{ Querystring: ListRecordsQuery }>,
      reply: FastifyReply
    ): Promise<ListRecordsResponse | ApiError> {
      try {
        const { kind, schemaId, idPrefix, limit, offset, studyId, experimentId, runId } = request.query;
        
        const user = await resolveRequestUser(request, reply);
        if (!user) return identityRefusal(reply);

        if(security?.sourceReads&&user.userId){
          const view=await security.sourceReads.view({userId:user.userId});
          const matching=[...view.entries.values()].filter(entry=>view.ids.has(entry.recordId)
            &&(!kind||entry.kind===kind)&&(!schemaId||entry.schemaId===schemaId)&&(!idPrefix||entry.recordId.startsWith(idPrefix))
            &&(!studyId||entry.links?.studyId===studyId)&&(!experimentId||entry.links?.experimentId===experimentId)&&(!runId||entry.links?.runId===runId));
          const page=matching.slice(Number(offset??0),Number(offset??0)+Math.min(Number(limit??retrievalPolicy.query.maxRecordReads),retrievalPolicy.query.maxRecordReads));
          const records=await view.records(page.map(entry=>entry.recordId));
          return {records,total:matching.length,...(limit!==undefined?{limit:Number(limit)}:{}),...(offset!==undefined?{offset:Number(offset)}:{})};
        }
        const records = await store.list({
          ...(kind !== undefined ? { kind } : {}),
          ...(schemaId !== undefined ? { schemaId } : {}),
          ...(idPrefix !== undefined ? { idPrefix } : {}),

        });

        const linkMatches = (record: RecordEnvelope): boolean => {
          const payload = payloadObject(record.payload);
          const links = payload.links && typeof payload.links === 'object' ? payload.links as Record<string, unknown> : {};
          const recordStudyId = typeof links.studyId === 'string' ? links.studyId : typeof payload.studyId === 'string' ? payload.studyId : undefined;
          const recordExperimentId = typeof links.experimentId === 'string' ? links.experimentId : typeof payload.experimentId === 'string' ? payload.experimentId : undefined;
          const recordRunId = typeof links.runId === 'string' ? links.runId : typeof payload.runId === 'string' ? payload.runId : undefined;
          return (!studyId || recordStudyId === studyId)
            && (!experimentId || recordExperimentId === experimentId)
            && (!runId || recordRunId === runId);
        };

        const scopedRecords = (studyId || experimentId || runId)
          ? records.filter(linkMatches)
          : records;
        // IB-L1-PERF-1: build the request-scoped ACL snapshot ONCE for this
        // list request so the visibility loop never re-scans the access-policy
        // / group collections per record. Request lifetime only — the next
        // request rebuilds, so write-visibility is automatic.
        const aclSnapshot = security?.authorizationService
          ? await security.authorizationService.buildAclSnapshot()
          : undefined;

        const visibleRecords = [];
        for (const record of scopedRecords) {
          if (await canAccess(user, 'read', record, aclSnapshot)) visibleRecords.push(record);
        }
        
        return {
          records: visibleRecords.slice(Number(offset??0),Number(offset??0)+Number(limit??visibleRecords.length)),
          total: visibleRecords.length, // Note: This is the returned count, not total available
          ...(limit !== undefined ? { limit: Number(limit) } : {}),
          ...(offset !== undefined ? { offset: Number(offset) } : {}),
        };
      } catch (err) {
        if (err instanceof RevisionError) { reply.status(err.status); return { error: err.code, message: err.message }; }
        if (err instanceof MaterialUsagePolicyError) {
          reply.status(422);
          return {
            error: 'INVALID_MATERIAL_USAGE',
            message: err.message,
          };
        }
        const message = err instanceof Error ? err.message : String(err);
        reply.status(500);
        return {
          error: 'INTERNAL_ERROR',
          message: `Failed to list records: ${message}`,
        };
      }
    },
    
    async previewMoves(request: FastifyRequest<{Body: Record<string, unknown>}>, reply: FastifyReply) {
      // Read-only query with a JSON body. Apply still requires write identity.
      const user = await resolveRequestUser(request, reply, true);
      if (!user) return identityRefusal(reply);
      const view = security?.sourceReads && user.userId
        ? await security.sourceReads.view({userId: user.userId}) : undefined;
      const reader = view?.store ?? store;
      const graph = request.body;
      const layout = graph?.editorLayout as { placements?: unknown; equipments?: unknown } | undefined;
      const objects = (value: unknown) => Array.isArray(value) && value.every(item => item && typeof item === 'object');
      if (!objects(layout?.placements) || !objects(layout?.equipments) ||
          !Array.isArray(graph?.events) || !Array.isArray(graph.labwares) ||
          graph.events.some(e => !e || typeof e !== 'object') ||
          graph.labwares.some(l => !l || typeof l !== 'object')) {
        return reply.code(400).send({error:'INVALID_GRAPH', message:'Expected events and labwares.'});
      }
      if (graph.runId && (typeof graph.runId !== 'string' || !(await reader.get(graph.runId)))) {
        return reply.code(404).send({error:'NOT_FOUND', message:'Run unavailable.'});
      }
      const conflict = await validateMoves(graph, reader, security?.platformRegistry);
      return { conflict: conflict ?? null };
    },

    /**
     * GET /records/:id
     * Get a single record by ID.
     */
    async getRecord(
      request: FastifyRequest<{
        Params: { id: string };
        Querystring: { validate?: string; lint?: string };
      }>,
      reply: FastifyReply
    ): Promise<RecordResponse | ApiError> {
      try {
        const { id } = request.params;
        const validate = request.query.validate === 'true';
        const lint = request.query.lint === 'true';
        const user = await resolveRequestUser(request, reply);
        if(!user)return identityRefusal(reply);
        const view=security?.sourceReads&&user.userId?await security.sourceReads.view({userId:user.userId}):undefined;
        const reader=view?.store??store;
        if((validate||lint)&&view&&!view.ids.has(id)){reply.status(404);return {error:'NOT_FOUND',message:`Record not found: ${id}`};}

        
        if (validate || lint) {
          const result = await store.getWithValidation({
            recordId: id,
            validate,
            lint,
          });
          
          if (!result.success || !result.envelope) {
            reply.status(404);
            return {
              error: 'NOT_FOUND',
              message: result.error || `Record not found: ${id}`,
            };
          }

          if (!user) return identityRefusal(reply);
          if (!(await canAccess(user, 'read', result.envelope))) {
            reply.status(404);
            return { error: 'NOT_FOUND', message: `Record not found: ${id}` };
          }
          
          return {
            record: result.envelope,
            ...(result.validation !== undefined ? { validation: result.validation } : {}),
            ...(result.lint !== undefined ? { lint: result.lint } : {}),
          };
        }
        
        // The source-read projection is a committed metadata snapshot: a fork
        // commit landing mid-request makes verify() refuse the stale snapshot
        // with the named 503 "Source metadata is stale; refresh the projection
        // before establishing a result." (SourceReadService.ts). Refresh the
        // projection and retry once instead of surfacing that transient as a
        // failure; a still-stale read propagates as its typed refusal below,
        // never a 500 that misreports the failure class (attempt 08: two page
        // reads landing in the fork window surfaced as 500 INTERNAL_ERROR).
        let record: RecordEnvelope | null;
        try {
          record = await reader.get(id);
        } catch (err) {
          if (!(err instanceof ReadAccessError) || err.status !== 503) throw err;
          // The projection's committed metadata cache lags the repo head when
          // an external commit lands without going through this process's
          // write path; re-minting the view alone re-reads the stale cache.
          // A rebuild rescans the repo snapshot and republishes the cache
          // (IndexManager.rebuild), which is what lets the retry catch up
          // (attempt 11: the honest 503 followed a refresh that never moved).
          await indexManager?.rebuild();
          await new Promise(resolve => setTimeout(resolve, 100));
          const refreshed = security?.sourceReads && user.userId ? await security.sourceReads.view({ userId: user.userId }) : undefined;
          record = await (refreshed?.store ?? store).get(id);
        }

        // Answer channel (L2-P1-ANSWERCHANNEL-1, narrowed by L2-P1-STOCK-IS-A-RECORD-1):
        // the store is the record layer; the vendored labware-definition registry is
        // vocabulary. On a store MISS a registry entry only PRE-SELECTS a candidate
        // recordId — by exact recordId, then the bare definition id, then a declared
        // alias — and the STORE is re-read for it. A registry entry with no store
        // record is a 404, never a synthesized record-shaped 200. A store ERROR is
        // not a miss: it still surfaces as 500 below. The shape `record:<recordId>`
        // is NOT accepted — no double identity. Nothing is written, seeded or mutated.
        if (!record) {
          const registry = getLabwareDefinitionRegistry();
          const byRecordId = registry.list().find((entry) => entry.recordId === id);
          const hit = byRecordId ?? registry.get(id) ?? registry.getByAlias(id);
          if (hit) {
            record = await reader.get(hit.recordId);
          }
        }

        if (!record) {
          reply.status(404);
          return {
            error: 'NOT_FOUND',
            message: `Record not found: ${id}`,
          };
        }

        if (!user) return identityRefusal(reply);
        if (!(await canAccess(user, 'read', record))) {
          reply.status(404);
          return { error: 'NOT_FOUND', message: `Record not found: ${id}` };
        }
        
        return { record };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        // A typed read refusal (stale projection, read budget) keeps its own
        // status and message verbatim: relabelling it INTERNAL_ERROR would lie
        // about the failure class and hide the refresh-and-retry contract.
        if (err instanceof ReadAccessError) {
          reply.status(err.status);
          return { error: 'READ_REFUSED', message };
        }
        reply.status(500);
        return {
          error: 'INTERNAL_ERROR',
          message: `Failed to get record: ${message}`,
        };
      }
    },
    
    /**
     * POST /records
     * Create a new record.
     */
    async createRecord(
      request: FastifyRequest<{ Body: CreateRecordRequest & { protocolDesign?: unknown } }>,
      reply: FastifyReply
    ): Promise<RecordMutationResponse | ApiError> {
      try {
        const { schemaId, message } = request.body;
        // OWN-15 FIX-2: typed out-channel for honest mint refusals; surfaced in
        // the response envelope below when the mint stripped a declared grant.
        const mintRefusals: MintPrincipalRefusal[] = [];
        
        // Validate request
        if (!schemaId) {
          reply.status(400);
          return {
            error: 'BAD_REQUEST',
            message: 'schemaId is required',
          };
        }
        
        if (!request.body.payload) {
          reply.status(400);
          return {
            error: 'BAD_REQUEST',
            message: 'payload is required',
          };
        }

        const user = await resolveRequestUser(request, reply);
        if (!user) return identityRefusal(reply);

        // Declarative authoring gate (from *.lint.yaml `authoring:`): the
        // actor must satisfy the declared policy before the record is
        // authored at all. Absent policy/accessor -> no gate. A policy that
        // names a `gateOnPolicySetting` fires only when the ACTIVE bundle
        // resolves that setting to 'deny' (bundle semantics are data).
        // Role lookup is scoped to the lifecycle that GOVERNS the kind — the
        // coverage entry's lifecycleId, never the payload's own declaration:
        // letting a payload pick its own scope would let an actor self-select a
        // lifecycle where they hold a grant (the demo-grant leak again).
        // Kinds with no coverage entry (e.g. role-grant) resolve to no scope,
        // i.e. today's unscoped call — byte-identical. NO kind or lifecycle
        // names here; the coverage data decides.
        const authoringPolicy = security?.getAuthoringPolicy?.(schemaId);
        if (
          authoringPolicy &&
          authoringGateActive(authoringPolicy, security?.getPolicySettings?.())
        ) {
          const authoringScope = security
            ?.getKindLifecycleCoverage?.()
            ?.entryFor(String(payloadKind(request.body.payload) ?? ''))?.lifecycleId;
          const deny = await checkAuthoringPolicy(authoringPolicy, user, reply, authoringScope);
          if (deny) return { error: deny, message: `Authoring a ${schemaId} record is forbidden for this actor` };
        }

        const proposed = payloadObject(request.body.payload);
        if (proposed.designBasis !== undefined) {
          throw new RevisionError('SYSTEM_OWNED_DESIGN', 'Design provenance is assigned during review.', 422);
        }
        if (request.body.protocolDesign !== undefined) {
          const design = object(request.body.protocolDesign);
          const id = proposed.recordId;
          if (schemaId !== LOCAL_SCHEMA || proposed.kind !== 'local-protocol' || typeof id !== 'string' ||
              !/^LPR-[A-Za-z0-9_-]+$/.test(id) || typeof design.studyId !== 'string' ||
              Object.keys(proposed).some(k => !['kind', 'recordId'].includes(k))) {
            throw new RevisionError('INVALID_DESIGN', 'Only a new local protocol can be created from this review.', 422);
          }
          const snapshot = await security?.authorizationService?.buildAclSnapshot();
          const read = async (key: string) => {
            const record = key ? await store.get(key) : null;
            return record && await canAccess(user, 'read', record, snapshot) ? record : null;
          };
          const study = await read(design.studyId);
          const experiment = typeof design.experimentId === 'string' && await read(design.experimentId);
          if (!user.userId || !study || payloadKind(study.payload) !== 'study' || !experiment ||
              !await canAccess(user, 'write', study, snapshot) || !await canAccess(user, 'write', experiment, snapshot)) {
            throw new RevisionError('DESIGN_FORBIDDEN', 'Project and experiment write access are required.', 403);
          }
          if (await store.exists(id)) throw new RevisionError('DUPLICATE_DESIGN', 'This draft already exists. Reload the experiment.');
          request.body.payload = { kind: 'local-protocol', recordId: id,
            ...await protocolDesign.build(study, design, user.userId, read) };
        }

        const currentMaterialTracking = getMaterialTracking?.();
        const payload = await normalizeEventGraphMaterialUsage(
          store,
          schemaId,
          request.body.payload,
          currentMaterialTracking ? { materialTracking: currentMaterialTracking } : {},
        );
        
        // Extract recordId from payload
        const recordId = extractRecordId(payload);
        if (!recordId) {
          reply.status(400);
          return {
            error: 'BAD_REQUEST',
            message: 'payload must contain recordId or id field',
          };
        }

        const kind = payloadKind(payload);
        if (kind === 'experiment' && payloadObject(payload).inquiryIntent !== undefined) {
          await checkExperimentIntent(payloadObject(payload), null, async studyId => {
            const project = await store.get(studyId);
            return user.userId && project && await canAccess(user, 'read', project) && await canAccess(user, 'write', project)
              ? project : null;
          });
        }
        if (kind === 'study' && payloadObject(payload).inquiry !== undefined) {
          reply.status(422);
          return { error: 'INVALID_INQUIRY', message: 'Create the project first, then append its history.' };
        }
        if (['record-revision', 'signature', 'audit-event'].includes(String(kind))) {
          reply.status(403);
          return { error: 'SYSTEM_OWNED', message: 'Use the revision/signing service to create immutable evidence.' };
        }
        if (payloadObject(payload).protocolRevisionRef) return reply.code(422).send({ error: 'SYSTEM_OWNED_REVISION', message: 'Revision pins are assigned when a graph is accepted or a run starts.' });
        if (kind === 'protocol') {
          const p = payloadObject(payload);
          p.version = typeof p.version === 'string' && p.version.trim() ? p.version.trim() : '0.1.1';
          p.state = 'draft';
        }
        if (kind === 'controlled-document' && payloadObject(payload).state !== 'draft') {
          reply.status(422); return { error: 'INITIAL_STATE_REQUIRED', message: 'Create controlled documents as drafts, then use lifecycle transitions.' };
        }
        if (kind === 'access-policy') {
          const resourceRef = payloadObject(payload).resourceRef;
          const resourceId = resourceRef && typeof resourceRef === 'object'
            ? (resourceRef as Record<string, unknown>).id
            : undefined;
          if (typeof resourceId === 'string') {
            const resource = await store.get(resourceId);
            if (resource && !(await canAccess(user, 'admin', resource))) {
              reply.status(403);
              return accessDeniedError(`User ${user.userId} cannot administer ${resourceId}`);
            }
          }
        } else {
          for (const parentId of parentRecordIds(payload)) {
            const parent = await store.get(parentId);
            if (parent && !(await canAccess(user, 'write', parent))) {
              reply.status(403);
              return accessDeniedError(`User ${user.userId} cannot add child records under ${parentId}`);
            }
          }
        }

        // QMS7-3 generic stamp-at-create: covered kinds (declared in
        // schema/registry/registry-kinds.registry.yaml) arrive as governed
        // drafts. NO kind names here — the coverage data decides. Undeclared
        // kinds (every governed kind included) are UNCHANGED, full stop.
        // Absent accessor → skip entirely (existing paths byte-identical).
        {
          const coverage = security?.getKindLifecycleCoverage?.();
          const coverageEntry = coverage?.entryFor(String(kind));
          if (coverageEntry) {
            const stamped = payloadObject(payload);
            if (stamped.lifecycleId !== undefined && stamped.lifecycleId !== coverageEntry.lifecycleId) {
              reply.status(422);
              return {
                error: 'LIFECYCLE_COVERAGE_MISMATCH',
                message: `A ${kind} record is governed by the ${coverageEntry.lifecycleId} lifecycle; it cannot declare ${String(stamped.lifecycleId)}.`,
              };
            }
            if (stamped.state !== undefined && stamped.state !== coverageEntry.defaultState) {
              reply.status(422);
              return {
                error: 'INITIAL_STATE_REQUIRED',
                message: `Create ${kind} as ${coverageEntry.defaultState}, then use lifecycle transitions.`,
              };
            }
            // Always stamp BOTH: the create must land in the coverage file's
            // declared initial lifecycle state, and the state is the ONLY
            // lifecycle state the gate reads (QMS8-C retired the middleware's
            // `state ?? status` read — a domain status is never a lifecycle
            // state, so the stamp is what makes a governed record governable).
            stamped.lifecycleId = coverageEntry.lifecycleId;
            stamped.state = coverageEntry.defaultState;
          }
        }

        // QMS7-4 archive guard (ruling B) — CREATE leg: a NEW assignment whose
        // payload references a terminal-state COVERED record is refused 422
        // before anything durable. Terminal-ness comes from the lifecycle YAML
        // via the engine; exemptKinds come from the coverage file's
        // archiveGuard block. Absent coverage/guard data → skip entirely
        // (existing paths byte-identical). NO kind or state literals here.
        {
          const guardCoverage = security?.getKindLifecycleCoverage?.();
          if (guardCoverage?.archiveGuard && lifecycleEngine) {
            const denial = await archivedTargetAssignmentDenial(
              store,
              guardCoverage,
              lifecycleEngine,
              payloadObject(payload),
              collectRecordRefIds(payload),
            );
            if (denial) {
              reply.status(422);
              return { error: 'ARCHIVED_TARGET_ASSIGNMENT', message: denial };
            }
          }
        }

        // Plan 4 (M2): cross-record evidence-backed competency check — a
        // training record claiming observed-execution/method-validation must
        // reference EXISTING evidence records with assessment: supports.
        // Cross-record checks cannot live in per-record lint YAML (the DSL
        // has no store access), so this is the service-level enforcement.
        {
          const competencyError = await validateEmpiricalCompetency(
            { recordId: String(extractRecordId(payload) ?? ''), payload: payloadObject(payload) },
            store,
          );
          if (competencyError) {
            reply.status(422);
            return { error: competencyError.code, message: competencyError.message };
          }
        }
        
        // Inject payload provenance fields only where the target schema accepts them.
        // Actor provenance always exists in envelope meta; some FAIRCommon payloads
        // also carry createdBy for durable file-level provenance.
        const now = createClock();
        const creator = user.userId ?? identity?.username ?? 'system';
        // Schema-driven: inject createdAt/updatedAt/createdBy only when the target
        // schema accepts them. When the caller provides getSchemaProperties, we
        // consult it; otherwise we fall back to kind-based checks for backward
        // compatibility. Schemas with additionalProperties:false and no
        // createdAt/updatedAt/createdBy will reject injection — rely on envelope
        // meta for provenance instead.
        const payloadObj = payload as Record<string, unknown>;
        if (schemaId.includes('event-graph')) {
          const conflict = await validateMoves(payloadObj, store, security?.platformRegistry);
          if (conflict) {
            reply.status(422);
            return {error:'INVALID_WORKSPACE_MOVE', message:conflict};
          }
        }
        const schemaProps = security?.getSchemaProperties?.(schemaId);
        let acceptsCreatedAt: boolean, acceptsUpdatedAt: boolean, acceptsCreatedBy: boolean;
        if (schemaProps) {
          acceptsCreatedAt = schemaProps.hasCreatedAt || schemaProps.allowsAny;
          acceptsUpdatedAt = schemaProps.hasUpdatedAt || schemaProps.allowsAny;
          acceptsCreatedBy = schemaProps.hasCreatedBy || schemaProps.allowsAny;
        } else {
          // Backward-compat fallback when getSchemaProperties is unavailable:
          // material-instance and aliquot schemas reject extra fields, event-graph
          // declares createdAt/updatedAt but not createdBy.
          const kind = payloadObj.kind as string;
          acceptsCreatedAt = kind !== 'material-instance' && kind !== 'aliquot';
          acceptsUpdatedAt = kind !== 'material-instance' && kind !== 'aliquot';
          acceptsCreatedBy = kind !== 'material-instance' && kind !== 'aliquot' && kind !== 'event-graph';
        }
        const payloadWithProvenance = {
          ...payloadObj,
          ...(acceptsCreatedAt ? { createdAt: now } : {}),
          ...(acceptsUpdatedAt ? { updatedAt: now } : {}),
          ...(acceptsCreatedBy ? { createdBy: creator } : {}),
        };

        // Inherit FAIR fields from parent record
        const typedPayload = payloadWithProvenance as Record<string, unknown>;
        const parentId = (typedPayload.experimentId as string | undefined)
          ?? (typedPayload.studyId as string | undefined);

        if (parentId) {
          try {
            const parent = await store.get(parentId);
            if (parent) {
              const pp = parent.payload as Record<string, unknown>;
              if (!typedPayload.license && pp.license)
                typedPayload.license = pp.license;
              if (!(typedPayload.keywords as string[] | undefined)?.length && (pp.keywords as string[] | undefined)?.length)
                typedPayload.keywords = [...(pp.keywords as string[])];
              if (!(typedPayload.tags as string[] | undefined)?.length && (pp.tags as string[] | undefined)?.length)
                typedPayload.tags = [...(pp.tags as string[])];
            }
          } catch {
            // Non-fatal: proceed without inheritance
          }
        }

        // Declarative filing: a kind whose ownership rule declares
        // filedTo: active-project lands in the caller's project unless the
        // payload already names one. The rule decides; this code only applies.
        const filedStudyId = request.body.studyId;
        const filingRule =
          security?.ownershipPolicyService && user.userId && kind && typeof filedStudyId === 'string'
            ? await security.ownershipPolicyService.ruleFor(kind)
            : null;
        const currentLinks =
          typedPayload.links && typeof typedPayload.links === 'object'
            ? (typedPayload.links as Record<string, unknown>)
            : undefined;
        const payloadForEnvelope =
          filingRule?.filedTo === 'active-project' &&
          typeof filedStudyId === 'string' &&
          typeof currentLinks?.studyId !== 'string' &&
          typeof typedPayload.studyId !== 'string'
            ? { ...typedPayload, links: { ...(currentLinks ?? {}), studyId: filedStudyId } }
            : typedPayload;

        // Create envelope
        const envelope = createEnvelope(
          // Stamp the resolved actor into the declared provenance field
          // (e.g. grantedBy) when the authoring policy asks for it.
          authoringPolicy?.stampActorAs && user.userId
            ? { ...payloadForEnvelope, [authoringPolicy.stampActorAs]: user.userId }
            : payloadForEnvelope,
          schemaId,
          {
            createdAt: now,
            updatedAt: now,
            createdBy: creator,
          }
        );
        if (!envelope) {
          reply.status(400);
          return {
            error: 'BAD_REQUEST',
            message: 'Failed to create envelope from payload',
          };
        }
        
        // Create record
        const result = await governed(request, user.userId, envelope.recordId, 'save', undefined, [], () => withPlacementInputs(store, envelope.payload, undefined, record => canAccess(user, 'read', record), () => store.create({
          envelope,
          ...(message !== undefined ? { message } : {}),
        })));
        
        if (!result.success) {
          if (result.error?.startsWith('QMS_INTEGRITY:')) {
            reply.status(409);
            return { success: false, error: result.error };
          }
          // Check for validation/lint failures
          if (result.validation && !result.validation.valid) {
            reply.status(422);
            return {
              success: false,
              validation: result.validation,
              error: 'Validation failed',
            };
          }
          
          if (result.lint && !result.lint.valid) {
            reply.status(422);
            return {
              success: false,
              lint: result.lint,
              error: 'Lint failed',
            };
          }
          
          // Check for duplicate
          if (result.error?.includes('already exists')) {
            reply.status(409);
            return {
              success: false,
              error: result.error,
            };
          }
          
          reply.status(400);
          return {
            success: false,
            error: result.error || 'Failed to create record',
          };
        }
        
        reply.status(201);
        
        // Back-fill the run's method pointer: an event graph saved from a
        // run-bound canvas carries links.runId, and the run becomes
        // openable from the project tree only once methodEventGraphId is
        // set. Best-effort — a failure here never fails the graph create.
        const createdPayload = (result.envelope?.payload ?? {}) as Record<string, unknown>;
        const createdLinks = (createdPayload.links ?? {}) as Record<string, unknown>;
        const linkedRunId = typeof createdLinks.runId === 'string' ? createdLinks.runId : undefined;
        if (linkedRunId && schemaId.includes('event-graph')) {
          try {
            const runEnvelope = await store.get(linkedRunId);
            const runPayload = (runEnvelope?.payload ?? {}) as Record<string, unknown>;
            if (runEnvelope && !runPayload.methodEventGraphId) {
              await store.update({
                envelope: {
                  ...runEnvelope,
                  payload: {
                    ...runPayload,
                    methodEventGraphId: extractRecordId(createdPayload),
                  },
                },
                message: `Attach method ${extractRecordId(createdPayload)} to ${linkedRunId}`,
              });
            }
          } catch (attachErr) {
            if (boundary.active()) throw attachErr;
            console.warn(`Failed to attach event graph to run ${linkedRunId}:`, attachErr);
          }
        }

        if (result.envelope && user.userId) {
          // OWN-15 FIX-2: honest mint refusals (unresolvable declared principals
          // stripped at mint) surface response-level via `mintRefusals`, never
          // on the record and never as a silent drop.
          mintRefusals.push(...(result.mintRefusals ?? []));
          await security?.authorizationService?.ensureOwnerPolicy(result.envelope, user.userId, mintRefusals);
        }

        // Update index after successful create
        if (indexManager && !boundary.active() && result.envelope) {
          try {
            // Path is available in result.envelope.meta?.path if needed
            await indexManager.rebuild(); // For now, rebuild to ensure consistency
          } catch (indexErr) {
            console.error('Failed to update index after create:', indexErr);
          }
        }
        
        // Build response with conditional properties (exactOptionalPropertyTypes)
        const response: RecordMutationResponse = {
          success: true,
          ...(result.envelope !== undefined ? { record: result.envelope } : {}),
          ...(result.validation !== undefined ? { validation: result.validation } : {}),
          ...(result.lint !== undefined ? { lint: result.lint } : {}),
          ...(result.commit !== undefined ? { commit: result.commit } : {}),
          // OWN-15 FIX-2: response-level honest mint refusals (typed channel,
          // never smuggled onto the record). Create still succeeded.
          ...(mintRefusals.length > 0 ? { mintRefusals } : {}),
        };
        return response;
      } catch (err) {
        if (err instanceof RevisionError) { reply.status(err.status); return { error: err.code, message: err.message }; }
        if (err instanceof MaterialUsagePolicyError) {
          reply.status(422);
          return {
            error: 'INVALID_MATERIAL_USAGE',
            message: err.message,
          };
        }
        const message = err instanceof Error ? err.message : String(err);
        const stack = err instanceof Error ? err.stack : undefined;
        console.error('CREATE RECORD ERROR:', message);
        console.error('Stack:', stack);
        console.error('Request body:', JSON.stringify(request.body, null, 2));
        reply.status(500);
        return {
          error: 'INTERNAL_ERROR',
          message: `Failed to create record: ${message}`,
        };
      }
    },
    
    /**
     * PUT /records/:id
     * Update an existing record.
     */
    async updateRecord(
      request: FastifyRequest<{
        Params: { id: string };
        Body: UpdateRecordBodyWithSignatures;
      }>,
      reply: FastifyReply
    ): Promise<RecordMutationResponse | ApiError> {
      try {
        const { id } = request.params;
        const { message } = request.body;
        let { expectedSha } = request.body;
        
        // Validate request
        if (!request.body.payload) {
          reply.status(400);
          return {
            error: 'BAD_REQUEST',
            message: 'payload is required',
          };
        }
        
        // Get existing record to get schemaId
        const existing = await store.get(id);
        if (!existing) {
          reply.status(404);
          return {
            error: 'NOT_FOUND',
            message: `Record not found: ${id}`,
          };
        }

        const user = await resolveRequestUser(request, reply);
        if (!user) return identityRefusal(reply);
        const requiredAction: AccessAction = payloadKind(existing.payload) === 'access-policy' ? 'admin' : 'write';
        if (!(await canAccess(user, requiredAction, existing))) {
          reply.status(403);
          return accessDeniedError(`User ${user.userId} cannot update ${id}`);
        }
        
        // Append-only governance kinds (audit events, signatures) can never
        // be mutated through the record API.
        {
          const appendOnlyKinds = ['record-revision', 'signature', 'audit-event', 'analysis-decision', ...(security?.getAppendOnlyKinds?.() ?? [])];
          const existingKind = payloadKind(existing.payload);
          if (existingKind && appendOnlyKinds.includes(existingKind)) {
            reply.status(405);
            return {
              error: 'APPEND_ONLY',
              message: `${existing.recordId} is an append-only ${existingKind} record`,
            };
          }
        }

        // Declarative authoring gate on UPDATE: fires only when one of the
        // policy's guardWhenChanged payload paths actually changes, and (for
        // policies that name a `gateOnPolicySetting`) only when the ACTIVE
        // bundle resolves that setting to 'deny'. Role lookup is scoped to the
        // lifecycle that GOVERNS the stored record's kind (coverage data —
        // same source as the create leg), so a non-covered kind (e.g.
        // role-grant) stays unscoped and byte-identical.
        {
          const authoringPolicy = security?.getAuthoringPolicy?.(existing.schemaId);
          if (
            authoringPolicy &&
            authoringGateActive(authoringPolicy, security?.getPolicySettings?.()) &&
            authoringGuardFiresOnUpdate(
              authoringPolicy,
              existing.payload as Record<string, unknown>,
              request.body.payload as Record<string, unknown>,
            )
          ) {
            const authoringScope = security
              ?.getKindLifecycleCoverage?.()
              ?.entryFor(String(payloadKind(existing.payload) ?? ''))?.lifecycleId;
            const deny = await checkAuthoringPolicy(authoringPolicy, user, reply, authoringScope);
            if (deny) return { error: deny, message: `Updating ${id} is forbidden for this actor` };
          }
        }

        if (payloadKind(existing.payload) === 'experiment' || payloadKind(request.body.payload) === 'experiment') {
          await checkExperimentIntent(payloadObject(request.body.payload), existing, async () => null);
        }
        if (payloadKind(existing.payload) === 'study') {
          const readSource = async (sourceId: string) => {
            const source = await store.get(sourceId);
            return source && await canAccess(user, 'read', source) ? source : null;
          };
          const proposed = payloadObject(request.body.payload);
          const review = request.body.inquiryProposalId
            ? await inquiryProposals.review(request.body.inquiryProposalId, existing, proposed, user.userId, readSource)
            : undefined;
          await prepareInquiry(existing, proposed, expectedSha, user.userId, readSource, review, store);
          // A concurrent title or filing edit must not erase a newly appended entry.
          expectedSha ??= token(existing);
        }
        const previousPinned = payloadObject(existing.payload);
        const nextPinned = payloadObject(request.body.payload);
        if (previousPinned.kind === 'run' && previousPinned.status !== 'planned'
          && previousPinned.intendedUse !== nextPinned.intendedUse) {
          return reply.code(409).send({error:'USE_LOCKED',message:'Intended use cannot change after run start.'})
        }

        // Plan 4 (M2): cross-record evidence-backed competency check on the
        // UPDATE leg too — an edit cannot drop evidenceRefs from a
        // method-validation/observed-execution training record or point them
        // at non-supporting evidence.
        {
          const competencyError = await validateEmpiricalCompetency(
            { recordId: existing.recordId, payload: nextPinned },
            store,
          );
          if (competencyError) {
            reply.status(422);
            return { error: competencyError.code, message: competencyError.message };
          }
        }

        if (previousPinned.designBasis !== undefined || nextPinned.designBasis !== undefined) {
          for (const field of ['kind', 'recordId', 'designBasis', 'links', 'inherits_from']) {
            if (contentHash(previousPinned[field] ?? null) !== contentHash(nextPinned[field] ?? null)) {
              throw new RevisionError('DESIGN_IMMUTABLE', 'Create another draft to change the design sources or experiment.');
            }
          }
        }
        if (!previousPinned.protocolRevisionRef && nextPinned.protocolRevisionRef) return reply.code(422).send({ error: 'SYSTEM_OWNED_REVISION', message: 'Revision pins are assigned when a graph is accepted or a run starts.' });
        if (previousPinned.protocolRevisionRef && nextPinned.protocolRevisionRef && contentHash(previousPinned.protocolRevisionRef) !== contentHash(nextPinned.protocolRevisionRef)) {
          reply.status(409); return { error: 'REVISION_PIN_IMMUTABLE', message: 'Create a new record to change an accepted source revision.' };
        }
        if (previousPinned.protocolRevisionRef) nextPinned.protocolRevisionRef = previousPinned.protocolRevisionRef;
        if (previousPinned.kind === 'event-graph' && previousPinned.methodContext && !nextPinned.methodContext) nextPinned.methodContext = previousPinned.methodContext;
        if (previousPinned.protocolSource) {
          if (nextPinned.protocolSource && contentHash(nextPinned.protocolSource) !== contentHash(previousPinned.protocolSource)) return reply.code(409).send({ error: 'SOURCE_IMMUTABLE', message: 'Regenerate as a new graph to change its source.' });
          nextPinned.protocolSource = previousPinned.protocolSource;
        }
        if (previousPinned.lifecycleId && previousPinned.lifecycleId !== nextPinned.lifecycleId) {
          reply.status(409); return { error: 'LIFECYCLE_IMMUTABLE', message: 'A controlled record cannot discard its lifecycle.' };
        }

        // Validate presented signature refs BEFORE the lifecycle check: each
        // must be a signature record bound to THIS record and signed by the
        // acting user. The engine's requires_signature guard consumes the
        // resulting presentedSignatures list.
        let presentedSignatures: Array<{ id: string; action: string; subjectRecordId: string; signedBy: string }> | undefined;
        if (lifecycleEngine && Array.isArray((request.body as UpdateRecordBodyWithSignatures).signatureRefs)) {
          const actorIdForSignatures = user.userId ?? 'anonymous';
          const refs = (request.body as UpdateRecordBodyWithSignatures).signatureRefs ?? [];
          const validated: Array<{ id: string; action: string; subjectRecordId: string; signedBy: string }> = [];
          for (const ref of refs) {
            const sigRecord = await store.get(ref);
            const sigPayload = payloadObject(sigRecord?.payload);
            if (!sigRecord || sigPayload.kind !== 'signature') {
              reply.status(422);
              return { error: 'INVALID_SIGNATURE_REF', message: `${ref} is not a signature record` };
            }
            const subject = payloadObject(sigPayload.subject);
            if (subject.recordId !== id) {
              reply.status(422);
              return { error: 'SIGNATURE_SUBJECT_MISMATCH', message: `Signature ${ref} is not bound to ${id}` };
            }
            if (sigPayload.signedBy !== actorIdForSignatures) {
              reply.status(422);
              return { error: 'SIGNATURE_SIGNER_MISMATCH', message: `Signature ${ref} was not signed by the acting user` };
            }
            const refId = object(subject.revisionRef).id;
            if (typeof refId !== 'string' || typeof subject.contentHash !== 'string') {
              reply.status(422); return { error: 'SIGNATURE_REVISION_REQUIRED', message: 'This historical signature cannot authorize a new transition. Sign the saved revision again.' };
            }
            const signed = await new RecordRevisionService(store).read({ id: refId }, id);
            if (signed.payload.contentHash !== subject.contentHash || contentHash(existing.payload) !== subject.contentHash) {
              reply.status(409); return { error: 'STALE_SIGNATURE', message: 'The document changed after signing. Sign its current saved revision.' };
            }
            if (controlledContent(existing.payload) !== controlledContent(request.body.payload)) {
              reply.status(409); return { error: 'SIGNED_CONTENT_CHANGED', message: 'Save content edits before signing; a signed transition may only change state.' };
            }
            if (subject.targetState && subject.targetState !== payloadObject(request.body.payload).state) {
              reply.status(422); return { error: 'SIGNATURE_TARGET_MISMATCH', message: 'The signature is for a different transition.' };
            }
            validated.push({
              id: ref,
              action: typeof sigPayload.action === 'string' ? sigPayload.action : '',
              subjectRecordId: String(subject.recordId),
              signedBy: String(sigPayload.signedBy),
            });
          }
          presentedSignatures = validated;
        }

        // Check lifecycle transition if lifecycleEngine is available
        let lifecycleTransition: { from: string; to: string; event: string } | undefined;
        let nextLifecycleId: string | undefined;
        if (lifecycleEngine) {
          const actorId = user.userId ?? 'anonymous'
          const previousPayload = existing.payload as Record<string, unknown>
          const nextPayload = request.body.payload as Record<string, unknown>
          nextLifecycleId = (nextPayload.lifecycleId as string | undefined)
          const actorRoles = security?.roleResolver && user.userId
            ? await security.roleResolver.rolesFor(user.userId, nextLifecycleId)
            : []
          const enforceTransitionRoles = (security?.getPolicySettings?.().enforceTransitionRoles ?? 'allow') === 'deny'
          const lifecycleResult = checkLifecycleTransition(lifecycleEngine, {
            previousPayload,
            nextPayload,
            actorId,
            actorRoles,
            enforceTransitionRoles,
            ...(presentedSignatures !== undefined ? { presentedSignatures } : {}),
          })
          
          if (!lifecycleResult.allowed) {
            reply.status(422)
            return {
              error: 'LIFECYCLE_TRANSITION_DENIED',
              message: lifecycleResult.error || 'Lifecycle transition not allowed',
            }
          }
          lifecycleTransition = lifecycleResult.transition
        }
        
        const previous = payloadObject(existing.payload);
        const proposed = payloadObject(request.body.payload);
        // L1-RECORD-LOCK-GUARD-1 (U5): the controlled-content lock now consults
        // the DECLARED locked-state set through the same resolver channel as
        // the store and the step routes (`engine.contentLockedStates`, AM-2)
        // instead of a state-string literal. An undeclared lifecycleId
        // resolves `undefined` and the gate fails open BY DESIGN.
        const previousLifecycleId = typeof previous.lifecycleId === 'string' && previous.lifecycleId !== '' ? previous.lifecycleId : undefined;
        // Same engine-or-default channel as the store (U3) and the step
        // routes (U5): the injected engine when present, else the shared
        // default resolver over the worktree's declared lifecycle YAMLs.
        const resolver = lifecycleEngine ? (id: string) => lifecycleEngine.contentLockedStates(id) : defaultContentLockedStates;
        const lockedStates = previousLifecycleId ? resolver(previousLifecycleId) : undefined;
        if (lockedStates && lockedStates.has(String(previous.state)) && controlledContent(previous) !== controlledContent(proposed)) {
          reply.status(409); return { error: 'CONTROLLED_RECORD_LOCKED', message: 'Create a new draft to edit an approved or effective document.' };
        }
        // PROTO-AI-5 G1/G3/G4 — protocol step write gates (executed-step
        // delete, ≥1-step, duplicate stepId). Runs AFTER the controlled lock
        // (a locked edit is refused first, unchanged) and BEFORE the store
        // write, so a refusal persists nothing. Same pattern as the lock
        // above; see protocolStepWriteGate for the mirrored client rules.
        {
          const stepGate = protocolStepWriteGate(previous, proposed);
          if (stepGate) {
            reply.status(stepGate.status);
            return { error: stepGate.code, message: stepGate.message };
          }
        }
        // W2-5 §3.4a — extraction-draft review-write gate. Same placement
        // discipline as protocolStepWriteGate above: AFTER the controlled lock,
        // BEFORE the store write, so a refusal persists nothing.
        {
          const draftGate = extractionDraftWriteGate(previous, proposed);
          if (draftGate) {
            reply.status(draftGate.status);
            return { error: draftGate.code, message: draftGate.message };
          }
        }
        // QMS7-4 archive guard (ruling B) — UPDATE leg. Same placement
        // discipline as the gates above: AFTER the content lock, BEFORE the
        // store write. Refs are diffed previous -> proposed: a ref that ALREADY
        // pointed at the terminal covered record is historical and stays legal
        // (ruling B's "historically referenceable"); only refs NEWLY pointing at
        // a terminal covered target are refused. Absent guard data → skip.
        {
          const guardCoverage = security?.getKindLifecycleCoverage?.();
          if (guardCoverage?.archiveGuard && lifecycleEngine) {
            const denial = await archivedTargetAssignmentDenial(
              store,
              guardCoverage,
              lifecycleEngine,
              proposed,
              collectRecordRefIds(proposed),
              collectRecordRefIds(previous),
            );
            if (denial) {
              reply.status(422);
              return { error: 'ARCHIVED_TARGET_ASSIGNMENT', message: denial };
            }
          }
        }
        if (previous.kind === 'protocol' && !previous.lifecycleId) {
          const service = new RecordRevisionService(store);
          const versions = await service.list(id);
          proposed.version = versions.some(r => r.payload.purpose === 'research-use')
            ? await service.draftVersion(id, proposed)
            : typeof proposed.version === 'string' && proposed.version.trim() ? proposed.version.trim() : '0.1.1';
        }

        // Inject updatedAt in payload (schema-compatible provenance field).
        const currentMaterialTracking = getMaterialTracking?.();
        const normalizedPayload = await normalizeEventGraphMaterialUsage(
          store,
          existing.schemaId,
          request.body.payload,
          currentMaterialTracking ? { materialTracking: currentMaterialTracking } : {},
        );
        // NOTE: material-instance and aliquot schemas use unevaluatedProperties:false
        // at root level and do NOT include FAIRCommon via allOf. Ajv rejects
        // createdAt/createdBy/updatedAt for these types, so we skip injecting them
        // into the payload and rely on envelope meta instead.
        const payloadObj = normalizedPayload as Record<string, unknown>;
        if (existing.schemaId.includes('event-graph')) {
          const conflict = await validateMoves(payloadObj, store, security?.platformRegistry);
          if (conflict) {
            reply.status(422);
            return {error:'INVALID_WORKSPACE_MOVE', message:conflict};
          }
        }
        const isInventoryRecord = payloadObj.kind === 'material-instance' || payloadObj.kind === 'aliquot';
        const supportsPayloadCreatedBy = payloadObj.kind !== 'event-graph' && !existing.schemaId.includes('event-graph');
        const payloadWithProvenance = isInventoryRecord
          ? payloadObj
          : {
              ...payloadObj,
              updatedAt: new Date().toISOString(),
            };
        // createdBy is immutable after creation. The editor surfaces it as a
        // read-only field populated with a resolved display name, which the
        // client serializes back on save — never trust it. Restore the original
        // creator id from the stored record (preserving legacy absence).
        if (!isInventoryRecord && supportsPayloadCreatedBy) {
          const existingCreatedBy = (existing.payload as Record<string, unknown>).createdBy;
          if (typeof existingCreatedBy === 'string') {
            (payloadWithProvenance as Record<string, unknown>).createdBy = existingCreatedBy;
          } else {
            delete (payloadWithProvenance as Record<string, unknown>).createdBy;
          }
        } else {
          delete (payloadWithProvenance as Record<string, unknown>).createdBy;
        }

        // Origin filing is provenance, separate from editable projectIds.
        const existingOrigin = (existing.payload as Record<string, unknown>).originProjectIds;
        if (Object.hasOwn(payloadObj, 'originProjectIds') && JSON.stringify(payloadObj.originProjectIds) !== JSON.stringify(existingOrigin)) {
          reply.status(409);
          return { error: 'IMMUTABLE_ORIGIN', message: 'Project origin is recorded at creation. Change current project filing instead.' };
        }
        if (existingOrigin !== undefined) (payloadWithProvenance as Record<string, unknown>).originProjectIds = structuredClone(existingOrigin);

        // Create updated envelope (handle meta per exactOptionalPropertyTypes)
        const envelope = {
          recordId: id,
          schemaId: existing.schemaId,
          payload: payloadWithProvenance,
          ...(existing.meta !== undefined ? { meta: existing.meta } : {}),
        };
        
        // Update record
        const result = await governed(request, user.userId, id, 'save', existing.payload, presentedSignatures?.map(s => s.id) ?? [], () => withPlacementInputs(store, envelope.payload, existing.payload, record => canAccess(user, 'read', record), () => store.update({
          envelope, actor: user.userId ?? 'service:record-api',
          ...((expectedSha ?? (presentedSignatures?.length ? token(existing) : undefined)) ? { expectedSha: expectedSha ?? token(existing)! } : {}),
          ...(message !== undefined ? { message } : {}),
          // lifecycleTransition is only set when checkLifecycleTransition ran,
          // allowed, AND the state value actually changed — exactly when the
          // store's bypass detector must stand down.
          ...(lifecycleTransition !== undefined ? { viaLifecycleApi: true } : {}),
        })));
        
        if (!result.success) {
          if (result.error?.startsWith('QMS_INTEGRITY:')) {
            reply.status(409);
            return { success: false, error: result.error };
          }
          // Check for validation/lint failures
          if (result.validation && !result.validation.valid) {
            reply.status(422);
            return {
              success: false,
              validation: result.validation,
              error: 'Validation failed',
            };
          }
          
          if (result.lint && !result.lint.valid) {
            reply.status(422);
            return {
              success: false,
              lint: result.lint,
              error: 'Lint failed',
            };
          }
          
          // Check for SHA mismatch
          if (result.error?.includes('SHA mismatch')) {
            reply.status(409);
            return {
              success: false,
              error: result.error,
            };
          }
          
          reply.status(400);
          return {
            success: false,
            error: result.error || 'Failed to update record',
          };
        }
        
        // Update index after successful update — EXCEPT on the store's
        // explicit no-op (AM-3, fix cycle 1 / D1): a no-op wrote nothing, so
        // a full index rebuild would be wasted work for zero benefit;
        // real writes keep the existing rebuild behaviour unchanged.
        if (indexManager && !boundary.active() && result.envelope && result.unchanged !== true) {
          try {
            await indexManager.rebuild(); // For now, rebuild to ensure consistency
          } catch (indexErr) {
            console.error('Failed to update index after update:', indexErr);
          }
        }

        // W2-5 §3.4b — MEANT review edits ride ordinary revisions + audit.
        // Kinds listed in the revisionOnEditKinds config DATA knob (OQ1:
        // ['extraction-draft'] default) capture the SUPERSEDED snapshot
        // (previous-envelope capture, mirroring freezeProtocol's draft-
        // preservation pattern, RecordRevisionService.ts:93-94) and append a
        // record_revised audit event. Git saves commit them with the edit;
        // legacy filesystem saves retain best-effort handling.
        // L1-RECORD-LOCK-GUARD-1 (AM-3, fix cycle 2 / F2): gate the whole
        // revision/audit block on the store's explicit no-op marker — a no-op
        // PUT wrote nothing, so it must mint NO revision and NO audit event
        // (same `result.unchanged !== true` idiom as the rebuild gate above).
        // A real write (unchanged absent) still captures the superseded
        // snapshot + appends record_revised exactly once.
        {
          const revisionOnEditKinds = security?.getRevisionOnEditKinds?.() ?? [];
          const editedKind = payloadKind(existing.payload);
          if (result.unchanged !== true && editedKind && revisionOnEditKinds.includes(editedKind) && security?.auditService) {
            try {
              const revision = await new RecordRevisionService(store).capture(existing, user.userId ?? 'anonymous', 'edit');
              if (result.envelope && security.getRevisionAfterEditKinds?.().includes(editedKind)) {
                await new RecordRevisionService(store).capture(result.envelope, user.userId ?? 'anonymous', 'edit');
              }
              await security.auditService.append({
                actor: user.userId ?? 'anonymous',
                action: 'record_revised',
                subjectType: editedKind,
                subjectId: id,
                data: {
                  previous_sha: token(existing) ?? '',
                  new_sha: token(result.envelope ?? existing) ?? '',
                  revision_ref: revisionRef(revision.recordId),
                },
              });
            } catch (revisionErr) {
              if (boundary.active()) throw revisionErr;
              console.error(`Failed to record revision/audit for ${id}:`, revisionErr);
            }
          }
        }

        // QMS7-2 (OQ2 ruling): a promoted seed write records its provenance.
        // Handler-side so the actor is the authenticated acting user. Git
        // saves stage this provenance with the primary write; legacy filesystem
        // saves retain best-effort handling. 'seed_record_promoted' is DATA flowing into the free-form
        // audit-event `action` string (schema/governance/audit-event.schema
        // .yaml enforces only ^[a-z][a-z0-9_]*$ — no enum), so this rides
        // existing machinery rather than adding vocabulary.
        if (result.promotion && security?.auditService) {
          try {
            await security.auditService.append({
              actor: user.userId ?? 'anonymous',
              action: 'seed_record_promoted',
              subjectType: payloadKind(existing.payload) ?? 'record',
              subjectId: id,
              data: {
                seed_path: result.promotion.seedPath,
                seed_content_sha: result.promotion.seedContentSha,
                ...(result.envelope?.meta?.path !== undefined ? { promoted_path: result.envelope.meta.path } : {}),
                ...(result.commit?.sha !== undefined ? { commitSha: result.commit.sha } : {}),
              },
            });
          } catch (promotionAuditErr) {
            if (boundary.active()) throw promotionAuditErr;
            console.error(`Failed to append promotion audit event for ${id}:`, promotionAuditErr);
          }
        }

        // Record what the transition MEANT (append-only audit trail).
        // Failed scoped store writes abort the Git unit even when the legacy
        // AuditEventService swallows the exception.
        if (lifecycleTransition && security?.auditService) {
          await security.auditService.append({
            actor: user.userId ?? 'anonymous',
            action: 'lifecycle_transition',
            subjectType: payloadKind(existing.payload) ?? 'record',
            subjectId: id,
            data: {
              from: lifecycleTransition.from,
              to: lifecycleTransition.to,
              event: lifecycleTransition.event,
              ...(presentedSignatures?.length ? { signatureRefs: presentedSignatures.map(signature => signature.id) } : {}),
              ...(nextLifecycleId !== undefined ? { lifecycleId: nextLifecycleId } : {}),
              ...(result.commit?.sha !== undefined ? { commitSha: result.commit.sha } : {}),
            },
          });
        }

        // Graph mutated outside the Accept path (manual edits, drag/drop):
        // let the AI prompt warmer refresh its compiled context.
        if (onEventGraphMutated && existing.schemaId.includes('event-graph')) {
          const links = ((payloadWithProvenance as Record<string, unknown>).links ?? {}) as Record<string, unknown>;
          const linkedRunId = typeof links.runId === 'string' ? links.runId : undefined;
          if (linkedRunId) {
            try {
              boundary.afterCommit(() => onEventGraphMutated(linkedRunId));
            } catch {
              // Warming is best-effort; never fail the update for it.
            }
          }
        }
        
        // Build response with conditional properties (exactOptionalPropertyTypes)
        const response: RecordMutationResponse = {
          success: true,
          ...(result.envelope !== undefined ? { record: result.envelope } : {}),
          ...(result.validation !== undefined ? { validation: result.validation } : {}),
          ...(result.lint !== undefined ? { lint: result.lint } : {}),
          ...(result.commit !== undefined ? { commit: result.commit } : {}),
          ...(result.mintRefusals?.length ? { mintRefusals: result.mintRefusals } : {}),
        };
        return response;
      } catch (err) {
        if (err instanceof RevisionError) { reply.status(err.status); return { error: err.code, message: err.message }; }
        if (err instanceof MaterialUsagePolicyError) {
          reply.status(422);
          return {
            error: 'INVALID_MATERIAL_USAGE',
            message: err.message,
          };
        }
        const errMessage = err instanceof Error ? err.message : String(err);
        reply.status(500);
        return {
          error: 'INTERNAL_ERROR',
          message: `Failed to update record: ${errMessage}`,
        };
      }
    },
    
    /**
     * GET /claims
     * List all claim records with optional status-based filtering.
     * Claims are standalone knowledge records (not study-scoped).
     */
    async listClaims(
      request: FastifyRequest<{ Querystring: { status?: string; limit?: number; offset?: number } }>,
      reply: FastifyReply
    ): Promise<{ claims: RecordEnvelope[]; total?: number; offset?: number; limit?: number } | ApiError> {
      try {
        const { status, limit, offset } = request.query;

        const user = await resolveRequestUser(request, reply);
        if (!user) return identityRefusal(reply);

        const allClaims = await store.list({ kind: 'claim' });

        // Filter by status if provided
        const filtered = status
          ? allClaims.filter(env => {
              const p = env.payload as Record<string, unknown> | undefined;
              return p?.status === status;
            })
          : allClaims;

        // Apply access control
        const visibleClaims: RecordEnvelope[] = [];
        for (const claim of filtered) {
          if (await canAccess(user, 'read', claim)) visibleClaims.push(claim);
        }

        // Apply pagination
        const start = offset ?? 0;
        const end = limit !== undefined ? start + Number(limit) : visibleClaims.length;
        const paged = visibleClaims.slice(start, end);

        const result: { claims: RecordEnvelope[]; total?: number; offset?: number; limit?: number } = {
          claims: paged,
          total: visibleClaims.length,
        };
        if (limit !== undefined) result.limit = Number(limit);
        if (offset !== undefined) result.offset = Number(offset);

        return result;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        reply.status(500);
        return { error: 'INTERNAL_ERROR', message: `Failed to list claims: ${message}` };
      }
    },

    /**
     * POST /claims/check-duplicates
     * Check if any of the given SPO triples already exist as claims.
     */
    async checkClaimDuplicates(
      request: FastifyRequest<{
        Body: { triples: Array<{ subjectId: string; predicateId: string; objectId: string }> };
      }>,
      reply: FastifyReply
    ): Promise<{ duplicates: Record<string, string> } | ApiError> {
      try {
        const { triples } = request.body;
        if (!Array.isArray(triples)) {
          reply.status(400);
          return { error: 'BAD_REQUEST', message: 'triples must be an array' };
        }

        const user = await resolveRequestUser(request, reply);
        if (!user) return identityRefusal(reply);

        const existing = await store.list({ kind: 'claim' });
        // Build lookup: "subjectId|predicateId|objectId" → record ID
        const existingKeys = new Map<string, string>();
        for (const env of existing) {
          if (!(await canAccess(user, 'read', env))) continue;
          const p = env.payload as Record<string, unknown> | undefined;
          if (!p) continue;
          const subj = p.subject as Record<string, unknown> | undefined;
          const pred = p.predicate as Record<string, unknown> | undefined;
          const obj = p.object as Record<string, unknown> | undefined;
          if (subj?.id && pred?.id && obj?.id) {
            const key = `${String(subj.id)}|${String(pred.id)}|${String(obj.id)}`;
            existingKeys.set(key, String(p.id ?? env.recordId));
          }
        }

        const duplicates: Record<string, string> = {};
        for (const t of triples) {
          const key = `${t.subjectId}|${t.predicateId}|${t.objectId}`;
          const match = existingKeys.get(key);
          if (match) {
            duplicates[key] = match;
          }
        }

        return { duplicates };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        reply.status(500);
        return { error: 'INTERNAL_ERROR', message: `Failed to check duplicates: ${message}` };
      }
    },

    /**
     * DELETE /records/:id
     * Delete a record.
     */
    async deleteRecord(
      request: FastifyRequest<{
        Params: { id: string };
        Querystring: { expectedSha?: string };
      }>,
      reply: FastifyReply
    ): Promise<RecordMutationResponse | ApiError> {
      try {
        const { id } = request.params;
        const { expectedSha } = request.query;
        
        // Check if record exists
        const existing = await store.get(id);
        if (!existing) {
          reply.status(404);
          return {
            error: 'NOT_FOUND',
            message: `Record not found: ${id}`,
          };
        }

        const user = await resolveRequestUser(request, reply);
        if (!user) return identityRefusal(reply);
        const requiredAction: AccessAction = payloadKind(existing.payload) === 'access-policy' ? 'admin' : 'write';
        if (!(await canAccess(user, requiredAction, existing))) {
          reply.status(403);
          return accessDeniedError(`User ${user.userId} cannot delete ${id}`);
        }

        // Append-only governance kinds (audit events, signatures) can never
        // be deleted through the record API.
        {
          const appendOnlyKinds = ['record-revision', 'signature', 'audit-event', 'analysis-decision', ...(security?.getAppendOnlyKinds?.() ?? [])];
          const existingKind = payloadKind(existing.payload);
          if (existingKind && appendOnlyKinds.includes(existingKind)) {
            reply.status(405);
            return {
              error: 'APPEND_ONLY',
              message: `${existing.recordId} is an append-only ${existingKind} record`,
            };
          }
        }
        
        // Delete record
        if (controlled(existing)) {
          reply.status(405);
          return {error:'RETENTION',message:'Archive this document to preserve its history.'};
        }
        const result = await store.delete({
          recordId: id, actor: user.userId ?? 'service:record-api',
          ...(expectedSha !== undefined ? { expectedSha } : {}),
        });

        if (!result.success) {
          // Check for SHA mismatch
          if (result.error?.includes('SHA mismatch')) {
            reply.status(409);
            return {
              success: false,
              error: result.error,
            };
          }

          // L2-RECORD-DELETE-DEPENDENTS-1: HAS_DEPENDENTS refusal (409)
          if (result.error?.includes('HAS_DEPENDENTS')) {
            reply.status(409);
            return {
              success: false,
              error: 'HAS_DEPENDENTS',
              message: result.error,
              ...(result.referrers !== undefined ? { referrers: result.referrers } : {}),
            };
          }

          reply.status(400);
          return {
            success: false,
            error: result.error || 'Failed to delete record',
          };
        }

        // Update index after successful delete
        if (indexManager && !boundary.active()) {
          try {
            await indexManager.rebuild(); // For now, rebuild to ensure consistency
          } catch (indexErr) {
            console.error('Failed to update index after delete:', indexErr);
          }
        }

        // L2-RECORD-DELETE-DEPENDENTS-1: pass through cascaded array when present
        return {
          success: true,
          ...(result.commit !== undefined ? { commit: result.commit } : {}),
          ...(result.cascaded !== undefined ? { cascaded: result.cascaded } : {}),
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        reply.status(500);
        return {
          error: 'INTERNAL_ERROR',
          message: `Failed to delete record: ${message}`,
        };
      }
    },

    /**
     * GET /records/dangling-references
     * L2-RECORD-DELETE-DEPENDENTS-1 criterion (d) — read-only dangling-reference sweep.
     */
    async listDanglingReferences(
      request: FastifyRequest,
      reply: FastifyReply,
    ): Promise<{ dangling: Array<{ recordId: string; kind: string; pointer: string; targetId: string }>; count: number } | ApiError> {
      const user = await resolveRequestUser(request, reply);
      if (!user) return identityRefusal(reply);

      const records = await store.list();
      const dangling = findDanglingReferences(records);

      // Filter through the same request-scoped ACL snapshot as listRecords
      const aclSnapshot = security?.authorizationService
        ? await security.authorizationService.buildAclSnapshot()
        : undefined;

      const byId = new Map(records.map((r) => [r.recordId, r]));
      const visible: typeof dangling = [];
      for (const ref of dangling) {
        const owner = byId.get(ref.recordId) ?? null;
        if (await canAccess(user, 'read', owner, aclSnapshot)) visible.push(ref);
      }
      return { dangling: visible, count: visible.length };
    },
  };
  return {
    ...handlers,
    createRecord: boundary.wrap('create',handlers.createRecord,resolveRequestUser),
    updateRecord: boundary.wrap('update',handlers.updateRecord,resolveRequestUser),
    deleteRecord: boundary.wrap('delete',handlers.deleteRecord,resolveRequestUser),
    draftCopy: boundary.wrap('draft-copy',handlers.draftCopy,resolveRequestUser),
    acceptGraph: boundary.wrap('accept-graph',handlers.acceptGraph,resolveRequestUser),
  };
}

export type RecordHandlers = ReturnType<typeof createRecordHandlers>;
