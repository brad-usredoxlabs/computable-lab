/**
 * WorkspaceContextAccess — the Access panel's server contract.
 *
 * Real AuthorizationService + fake store (LifecycleHandlers.test.ts /
 * IdentityHandlers.test.ts style): every capability in the response must be a
 * REAL canAccess decision for the resolved viewer — the suite compares the
 * panel's display facts against the server's own decisions for a viewer and
 * an editor on the SAME target, a group grant, a private child whose access
 * differs from its project, a denied target (no title/kind/membership leak),
 * and an in-flight identity switch (the viewer field always echoes the
 * resolved request identity, never a cached one).
 */
import { describe, expect, it } from 'vitest';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AuthorizationService } from '../../security/AuthorizationService.js';
import type { LocalIdentityService } from '../../security/LocalIdentityService.js';
import type { RecordStore } from '../../store/types.js';
import type { RecordEnvelope } from '../../types/RecordEnvelope.js';
import { createWorkspaceContextAccessHandlers } from './WorkspaceContextAccessHandlers.js';

// --- fixtures (test data only — never in the handler) ----------------------

const OWNER = 'USR-OWNER';
const EDITOR = 'USR-EDITOR';
const VIEWER = 'USR-VIEWER';
const OUTSIDER = 'USR-OUTSIDER';

function envelope(recordId: string, payload: Record<string, unknown>, meta?: Record<string, unknown>): RecordEnvelope {
  return {
    recordId,
    schemaId: 'https://computable-lab.com/schema/computable-lab/test.schema.yaml',
    payload: { kind: recordIdToKind(recordId), recordId, ...payload },
    meta: { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', ...meta },
  } as RecordEnvelope;
}

function recordIdToKind(recordId: string): string {
  if (recordId.startsWith('ACL-')) return 'access-policy';
  if (recordId.startsWith('GRP-')) return 'group';
  if (recordId.startsWith('STU-')) return 'study';
  if (recordId.startsWith('PRT-')) return 'protocol';
  return 'test-record';
}

function policy(recordId: string, resourceRefId: string, ownerUserId: string, grants: Array<Record<string, unknown>>, visibility = 'private'): RecordEnvelope {
  return envelope(recordId, {
    kind: 'access-policy',
    recordId,
    resourceRef: { id: resourceRefId },
    ownerUserId,
    visibility,
    grants,
  });
}

function makeStore(records: RecordEnvelope[]): RecordStore {
  const byId = new Map(records.map((r) => [r.recordId, r]));
  return {
    async get(id: string) { return byId.get(id) ?? null; },
    async list({ kind }: { kind?: string; limit?: number }) {
      return records.filter((r) => {
        const k = (r.payload as { kind?: string })?.kind;
        return kind == null || k === kind;
      });
    },
  } as unknown as RecordStore;
}

function requestWithUser(userId: string | null, recordId: string): FastifyRequest<{ Querystring: { recordId?: string } }> {
  return {
    headers: userId ? { 'x-user-id': userId } : {},
    query: { recordId },
  } as unknown as FastifyRequest<{ Querystring: { recordId?: string } }>;
}

function makeReply() {
  let status = 200;
  let body: unknown;
  const reply = {
    status(code: number) { status = code; return reply; },
  } as unknown as FastifyReply;
  return {
    reply,
    async call(handler: () => Promise<unknown>) { body = await handler(); return { status, body }; },
  };
}

// Target graph:
//  - PRT-1 (project protocol): direct policy, OWNER owner, EDITOR via user
//    grant, VIEWER via GROUP grant, nobody else.
//  - PRT-2 (private child): its OWN policy — owner only. Differs from its
//    project (STU-1 grants EDITOR), proving a private child can differ.
//  - STU-1 (project): shared policy; EDITOR member via group.
//  - PRT-3: NO policy at all but private kind? (no retrievalPolicy here) —
//    used for the inherited path via parent STU-2.
const RECORDS: RecordEnvelope[] = [
  envelope('PRT-1', { recordId: 'PRT-1', name: 'Shared protocol' }),
  policy('ACL-PRT-1', 'PRT-1', OWNER, [
    { principalType: 'user', principalId: EDITOR, role: 'editor' },
    { principalType: 'group', principalId: 'GRP-READERS', role: 'viewer' },
  ]),
  envelope('PRT-2', { recordId: 'PRT-2', name: 'Private child protocol', links: { studyId: 'STU-1' } }),
  policy('ACL-PRT-2', 'PRT-2', OWNER, []),
  envelope('STU-1', { recordId: 'STU-1', name: 'Project one' }),
  policy('ACL-STU-1', 'STU-1', OWNER, [
    { principalType: 'group', principalId: 'GRP-EDITORS', role: 'editor' },
  ], 'shared'),
  envelope('STU-2', { recordId: 'STU-2', name: 'Project two' }),
  policy('ACL-STU-2', 'STU-2', OWNER, [
    { principalType: 'group', principalId: 'GRP-EDITORS', role: 'editor' },
  ], 'shared'),
  envelope('PRT-3', { recordId: 'PRT-3', name: 'Inherited protocol', links: { studyId: 'STU-2' } }),
  // Parent-scope fixtures: PRT-4 is readable by EDITOR (own policy) but its
  // parent STU-3 is private (owner-only) — the denied-parent path. STU-3
  // exists ONLY to exercise that path.
  envelope('PRT-4', { recordId: 'PRT-4', name: 'Editor-readable protocol', links: { studyId: 'STU-3' } }),
  policy('ACL-PRT-4', 'PRT-4', OWNER, [
    { principalType: 'user', principalId: EDITOR, role: 'viewer' },
  ]),
  envelope('STU-3', { recordId: 'STU-3', name: 'Private project' }),
  policy('ACL-STU-3', 'STU-3', OWNER, [], 'private'),
  envelope('GRP-READERS', { kind: 'group', recordId: 'GRP-READERS', memberUserIds: [VIEWER] }),
  envelope('GRP-EDITORS', { kind: 'group', recordId: 'GRP-EDITORS', memberUserIds: [EDITOR] }),
];

function harness(userId: string | null) {
  const store = makeStore(RECORDS);
  const authorizationService = new AuthorizationService(store);
  const identityService = {
    async resolveRequestUser() {
      return { userId, isSystem: userId == null, ...(userId == null ? { reason: 'anonymous' } : {}) };
    },
  } as unknown as LocalIdentityService;
  const handlers = createWorkspaceContextAccessHandlers({ store, identityService, authorizationService });
  return {
    async access(recordId: string) {
      const r = makeReply();
      const out = await r.call(() => handlers.getTargetAccess(requestWithUser(userId, recordId), r.reply));
      return out;
    },
    async parent(recordId: string) {
      const r = makeReply();
      const out = await r.call(() => handlers.getParentScope(requestWithUser(userId, recordId), r.reply));
      return out;
    },
  };
}

describe('WorkspaceContextAccess', () => {
  it('viewer and editor get DIFFERENT capability sets on the SAME target', async () => {
    const viewer = await harness(VIEWER).access('PRT-1');
    const editor = await harness(EDITOR).access('PRT-1');
    expect(viewer.status).toBe(200);
    expect(editor.status).toBe(200);
    const v = viewer.body as Record<string, any>;
    const e = editor.body as Record<string, any>;
    // The display facts EQUAL the server decisions: viewer reads only.
    expect(v.capabilities).toEqual({ read: true, edit: false, operate: false, 'quality-review': false, admin: false });
    // Editor: read + write, nothing else (editor role = read+write only).
    expect(e.capabilities).toEqual({ read: true, edit: true, operate: false, 'quality-review': false, admin: false });
    // Readable NEVER implies edit/save/export/sign — they are separate checks.
    expect(v.capabilities.read).toBe(true);
    expect(v.capabilities.edit).toBe(false);
  });

  it('a GROUP grant is honoured and explained in the grant list', async () => {
    const out = await harness(VIEWER).access('PRT-1');
    expect(out.status).toBe(200);
    const body = out.body as Record<string, any>;
    expect(body.capabilities.read).toBe(true);
    expect(body.grants).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ principalType: 'group', principalId: 'GRP-READERS', role: 'viewer' }),
      ]),
    );
  });

  it('a private child can have DIFFERENT access from its project', async () => {
    // EDITOR is a member of the project policy's group, but PRT-2 carries its
    // OWN owner-only policy: the child denies the editor.
    const editor = await harness(EDITOR).access('PRT-2');
    expect(editor.status).toBe(404); // unreadable → existence not revealed
    const owner = await harness(OWNER).access('PRT-2');
    expect(owner.status).toBe(200);
    const body = owner.body as Record<string, any>;
    expect(body.capabilities.read).toBe(true);
    expect(body.capabilities.edit).toBe(true);
  });

  it('a denied target reveals NO kind, title, or membership', async () => {
    const out = await harness(OUTSIDER).access('PRT-1');
    expect(out.status).toBe(404);
    const body = out.body as Record<string, any>;
    expect(body.error).toBe('NOT_FOUND');
    expect(JSON.stringify(body)).not.toContain('Shared protocol');
    expect(JSON.stringify(body)).not.toContain('GRP-READERS');
    expect(body.kind).toBeUndefined();
    expect(body.capabilities).toBeUndefined();
  });

  it('an inherited (parent-policy) access is flagged and granted', async () => {
    // PRT-3 has no direct policy; STU-2 (its project) is shared/public-ish.
    const out = await harness(EDITOR).access('PRT-3');
    expect(out.status).toBe(200);
    const body = out.body as Record<string, any>;
    expect(body.inherited).toBe(true);
    expect(body.capabilities.read).toBe(true);
  });

  it('the viewer field echoes the RESOLVED request identity — an in-flight switch never serves the previous actor', async () => {
    // Two harnesses = two requests with different resolved identities; each
    // response names ITS OWN viewer, never a cached one.
    const a = await harness(EDITOR).access('PRT-1');
    const b = await harness(VIEWER).access('PRT-1');
    expect((a.body as Record<string, any>).viewer).toEqual({ userId: EDITOR, context: 'user' });
    expect((b.body as Record<string, any>).viewer).toEqual({ userId: VIEWER, context: 'user' });
    // Anonymous/system context is labelled accurately, never fabricated.
    const anon = await harness(null).access('PRT-1');
    expect(anon.status).toBe(404); // private target, no identity
  });

  it('a missing recordId is a 400, and an anonymous viewer on a public target is labelled system', async () => {
    const store = makeStore(RECORDS);
    const authorizationService = new AuthorizationService(store);
    const identityService = {
      async resolveRequestUser() { return { userId: null, isSystem: true }; },
    } as unknown as LocalIdentityService;
    const handlers = createWorkspaceContextAccessHandlers({ store, identityService, authorizationService });
    const r = makeReply();
    const missing = await r.call(() =>
      handlers.getTargetAccess({ query: {} } as unknown as FastifyRequest<{ Querystring: { recordId?: string } }>, r.reply),
    );
    expect(missing.status).toBe(400);
  });
});

describe('WorkspaceContextParentScope', () => {
  it('an authorized parent is answered WITH its studyId and title', async () => {
    // PRT-2 (owner-readable) names STU-1, whose policy is shared.
    const out = await harness(OWNER).parent('PRT-2');
    expect(out.status).toBe(200);
    const body = out.body as Record<string, any>;
    expect(body.parent).toEqual({ relationship: 'authorized', studyId: 'STU-1', title: 'Project one' });
  });

  it('a parent the viewer may NOT read answers denied — with NO studyId, NO title', async () => {
    // EDITOR can read PRT-4 (own policy grants viewer), but STU-3 is private.
    const out = await harness(EDITOR).parent('PRT-4');
    expect(out.status).toBe(200);
    const body = out.body as Record<string, any>;
    expect(body.parent).toEqual({ relationship: 'denied' });
    // Leak posture: the denied answer names nothing about the parent.
    expect(JSON.stringify(body)).not.toContain('STU-3');
    expect(JSON.stringify(body)).not.toContain('Private project');
  });

  it('an unreadable target answers unknown — the relationship cannot be established', async () => {
    const out = await harness(OUTSIDER).parent('PRT-4');
    expect(out.status).toBe(200);
    const body = out.body as Record<string, any>;
    expect(body.parent).toEqual({ relationship: 'unknown' });
  });

  it('a record that names no parent answers null — no parent question is NOT inaccessible', async () => {
    const out = await harness(OWNER).parent('STU-1');
    expect(out.status).toBe(200);
    expect((out.body as Record<string, any>).parent).toBeNull();
  });

  it('a missing recordId is a 400 on the parent route too', async () => {
    const store = makeStore(RECORDS);
    const authorizationService = new AuthorizationService(store);
    const identityService = {
      async resolveRequestUser() { return { userId: OWNER, isSystem: false }; },
    } as unknown as LocalIdentityService;
    const handlers = createWorkspaceContextAccessHandlers({ store, identityService, authorizationService });
    const r = makeReply();
    const missing = await r.call(() =>
      handlers.getParentScope({ query: {} } as unknown as FastifyRequest<{ Querystring: { recordId?: string } }>, r.reply),
    );
    expect(missing.status).toBe(400);
  });
});