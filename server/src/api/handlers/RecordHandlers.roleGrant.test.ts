/**
 * Tests for the declarative authoring guard on role-grant records.
 *
 * Policy lives in schema/identity/role-grant.lint.yaml (`authoring:` block);
 * RecordHandlers interprets it against the ACTOR context (session identity,
 * system flag, resolved roles). A non-admin session must not be able to mint
 * or edit privilege grants.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { FastifyRequest, FastifyReply } from 'fastify';
import type { RecordStore, RecordEnvelope } from '../../store/types.js';
import type { AuthoringPolicy } from '../../lint/types.js';
import { createRecordHandlers } from './RecordHandlers.js';
import { LOCAL_ADMIN_USER_ID } from '../../security/LocalIdentityService.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const ROLE_GRANT_SCHEMA_ID =
  'https://computable-lab.com/schema/computable-lab/role-grant.schema.yaml';

/**
 * Load the REAL authoring policy from the on-disk lint YAML — the guard's
 * rule VALUES must come from data, so the test asserts against the same
 * file the server loads.
 */
const authoringPolicy = (
  parseYaml(
    readFileSync(
      resolve(__dirname, '../../../../schema/identity/role-grant.lint.yaml'),
      'utf-8',
    ),
  ) as { authoring: AuthoringPolicy }
).authoring;

function grantPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: 'role-grant',
    recordId: 'GRANT-TEST-1',
    userId: 'USR-SCIENTIST',
    roles: ['reviewer'],
    ...overrides,
  };
}

function makeGrantEnvelope(payload: Record<string, unknown>): RecordEnvelope {
  return {
    recordId: String(payload.recordId),
    schemaId: ROLE_GRANT_SCHEMA_ID,
    payload,
    meta: {},
  } as unknown as RecordEnvelope;
}

function makeMockStore(existing?: RecordEnvelope): RecordStore {
  const saved = existing ?? makeGrantEnvelope(grantPayload());
  return {
    get: vi.fn().mockResolvedValue(existing ?? null),
    getByPath: vi.fn().mockResolvedValue(null),
    getWithValidation: vi.fn().mockResolvedValue({ success: true }),
    list: vi.fn().mockResolvedValue([]),
    create: vi.fn().mockResolvedValue({ success: true, envelope: saved }),
    update: vi.fn().mockResolvedValue({ success: true, envelope: saved }),
    delete: vi.fn().mockResolvedValue({ success: true }),
    validate: vi.fn().mockResolvedValue({ valid: true }),
    lint: vi.fn().mockResolvedValue({ valid: true }),
    exists: vi.fn().mockResolvedValue(false),
  } as unknown as RecordStore;
}

function makeMockReply() {
  let statusValue = 200;
  let responseBody: unknown = {};

  const reply: any = {
    status: (code: number) => {
      statusValue = code;
      return reply;
    },
    send: (body: unknown) => {
      responseBody = body;
      return reply;
    },
  };

  Object.defineProperty(reply, 'statusValue', { get: () => statusValue });
  Object.defineProperty(reply, 'responseBody', { get: () => responseBody });

  return reply;
}

function identityStub(userId: string | null, isSystem: boolean) {
  return { resolveRequestUser: async () => ({ userId, isSystem }) };
}

function roleResolverStub(roles: string[]) {
  return { rolesFor: async () => roles };
}

function createRequest(payload: Record<string, unknown>) {
  return {
    body: { schemaId: ROLE_GRANT_SCHEMA_ID, payload },
    headers: {},
  } as unknown as FastifyRequest<{ Body: { schemaId: string; payload: unknown } }>;
}

function updateRequest(id: string, payload: Record<string, unknown>) {
  return {
    params: { id },
    body: { payload },
    headers: {},
  } as unknown as FastifyRequest<{ Params: { id: string }; Body: { payload: unknown } }>;
}

function handlersFor(store: RecordStore, userId: string | null, isSystem: boolean, roles: string[]) {
  return createRecordHandlers(
    store,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    {
      identityService: identityStub(userId, isSystem),
      roleResolver: roleResolverStub(roles),
      getAuthoringPolicy: (schemaId: string) =>
        schemaId === ROLE_GRANT_SCHEMA_ID ? authoringPolicy : undefined,
    } as any,
  );
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('RecordHandlers role-grant authoring guard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects an anonymous session creating a role-grant with 401', async () => {
    const store = makeMockStore();
    const handlers = handlersFor(store, null, false, []);
    const reply = makeMockReply();

    const result = await handlers.createRecord(createRequest(grantPayload()), reply as unknown as FastifyReply);

    expect(reply.statusValue).toBe(401);
    expect((result as { error?: string }).error).toBe('UNAUTHENTICATED');
    expect(store.create).not.toHaveBeenCalled();
  });

  it('rejects a non-admin session creating a role-grant with 403 GRANT_FORBIDDEN', async () => {
    const store = makeMockStore();
    const handlers = handlersFor(store, 'USR-SCIENTIST', false, []);
    const reply = makeMockReply();

    const result = await handlers.createRecord(createRequest(grantPayload()), reply as unknown as FastifyReply);

    expect(reply.statusValue).toBe(403);
    expect((result as { error?: string }).error).toBe('GRANT_FORBIDDEN');
    expect(store.create).not.toHaveBeenCalled();
  });

  it('allows the local admin to create a role-grant and stamps grantedBy', async () => {
    const store = makeMockStore();
    const handlers = handlersFor(store, LOCAL_ADMIN_USER_ID, false, []);
    const reply = makeMockReply();

    await handlers.createRecord(createRequest(grantPayload()), reply as unknown as FastifyReply);

    expect(reply.statusValue).toBe(201);
    expect(store.create).toHaveBeenCalledTimes(1);
    const call = (store.create as ReturnType<typeof vi.fn>).mock.calls[0];
    const envelope = (call[0] as { envelope: { payload: Record<string, unknown> } }).envelope;
    expect(envelope.payload.grantedBy).toBe(LOCAL_ADMIN_USER_ID);
  });

  it('allows a session holding the declared admin role via RoleResolver', async () => {
    const store = makeMockStore();
    const handlers = handlersFor(store, 'USR-QM', false, ['admin']);
    const reply = makeMockReply();

    await handlers.createRecord(createRequest(grantPayload()), reply as unknown as FastifyReply);

    expect(reply.statusValue).toBe(201);
    expect(store.create).toHaveBeenCalledTimes(1);
  });

  it('rejects a non-admin PATCH of an existing grant roles with 403, roles unchanged', async () => {
    const existing = makeGrantEnvelope(grantPayload());
    const store = makeMockStore(existing);
    const handlers = handlersFor(store, 'USR-SCIENTIST', false, []);
    const reply = makeMockReply();

    const result = await handlers.updateRecord(
      updateRequest('GRANT-TEST-1', grantPayload({ roles: ['quality_manager', 'approver'] })),
      reply as unknown as FastifyReply,
    );

    expect(reply.statusValue).toBe(403);
    expect((result as { error?: string }).error).toBe('GRANT_FORBIDDEN');
    expect(store.update).not.toHaveBeenCalled();
    // Stored record is untouched.
    const stored = existing.payload as Record<string, unknown>;
    expect(stored.roles).toEqual(['reviewer']);
  });
});
