/**
 * Identity bootstrap consistency (M3 independent review, finding F1).
 *
 * A fresh browser (no `cl.sessionToken`, no `cl.currentUserId`) resolves
 * GET /api/me through LocalIdentityService's fallback (first active local
 * user, bootstrapped admin otherwise), so the shell reports an authenticated
 * session. Record reads demanded an explicit identity on every request, so
 * the very same browser 401'd on every record read while the UI claimed
 * reads were available — the contradictory state the reviewer hit.
 *
 * Reads must resolve exactly like /api/me does (session -> header -> local
 * fallback); writes stay gated on an explicit identity so governed mutations
 * never act as an anonymous caller.
 */
import { describe, it, expect } from 'vitest';
import type { FastifyRequest, FastifyReply } from 'fastify';
import type { RecordEnvelope, RecordStore } from '../../store/types.js';
import { createRecordHandlers } from './RecordHandlers.js';
import { LocalIdentityService } from '../../security/LocalIdentityService.js';

const user = (id: string): RecordEnvelope => ({
  recordId: id,
  schemaId: 'https://computable-lab.com/schema/computable-lab/user.schema.yaml',
  payload: { kind: 'user', recordId: id, username: id.toLowerCase(), displayName: id, status: 'active' },
  meta: { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', createdBy: 'system' },
});
const runRecord: RecordEnvelope = {
  recordId: 'RUN-ONE',
  schemaId: 'https://computable-lab.com/schema/computable-lab/run.schema.yaml',
  payload: { kind: 'run', title: 'Run one' },
  meta: { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', createdBy: 'USR-SEED' },
};
function storeWith(users: RecordEnvelope[]): RecordStore {
  const map = new Map(users.map((u) => [u.recordId, u]));
  map.set('RUN-ONE', runRecord);
  return {
    async get(id: string) { return map.get(id) ?? null; },
    async list(filter?: { kind?: string }) {
      return [...map.values()].filter((e) => !filter?.kind || ((e.payload as { kind?: string }).kind === filter.kind));
    },
    async create() { return { success: true }; },
    async update() { return { success: true }; },
    async delete() { return { success: true }; },
  } as unknown as RecordStore;
}
const replyOf = (): FastifyReply & { statusCode: number } => {
  const reply = { statusCode: 200, status(code: number) { this.statusCode = code; return this; } };
  return reply as unknown as FastifyReply & { statusCode: number };
};

describe('record identity bootstrap — reads resolve like /api/me, writes stay gated', () => {
  it('serves a record read with no session/header as the fallback local user the shell reports', async () => {
    const store = storeWith([user('USR-SEED')]);
    const handlers = createRecordHandlers(store, undefined, undefined, undefined, undefined, undefined, { identityService: new LocalIdentityService(store) });
    const request = { params: { id: 'RUN-ONE' }, query: {}, method: 'GET', headers: {} } as unknown as FastifyRequest;
    const reply = replyOf();
    const body = await handlers.getRecord(request, reply);
    expect(reply.statusCode, 'a fresh browser must not read 401 while /api/me shows an authenticated session').toBe(200);
    expect((body as { record?: { recordId: string } })?.record?.recordId).toBe('RUN-ONE');
  }, 30000);

  it('still demands an explicit identity for non-GET calls on the same handler', async () => {
    const store = storeWith([user('USR-SEED')]);
    const handlers = createRecordHandlers(store, undefined, undefined, undefined, undefined, undefined, { identityService: new LocalIdentityService(store) });
    // The fallback relaxation is transport-scoped: only GET/HEAD resolve like
    // /api/me. A non-GET call keeps requiring an explicit identity, so writes
    // never act as an anonymous caller.
    const request = { params: { id: 'RUN-ONE' }, query: {}, method: 'POST', headers: {} } as unknown as FastifyRequest;
    const reply = replyOf();
    await handlers.getRecord(request, reply);
    expect(reply.statusCode, 'non-GET calls keep requiring an explicit identity').toBe(401);
  }, 30000);

  it('keeps refusing reads for an explicit unknown user', async () => {
    const store = storeWith([user('USR-SEED')]);
    const handlers = createRecordHandlers(store, undefined, undefined, undefined, undefined, undefined, { identityService: new LocalIdentityService(store) });
    const request = { params: { id: 'RUN-ONE' }, query: {}, method: 'GET', headers: { 'x-user-id': 'USR-GHOST' } } as unknown as FastifyRequest;
    const reply = replyOf();
    await handlers.getRecord(request, reply);
    expect(reply.statusCode, 'an explicit but unknown identity never falls back').toBe(401);
  }, 30000);
});