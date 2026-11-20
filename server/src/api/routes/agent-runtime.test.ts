import { afterEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { join } from 'node:path';
import type { AppContext } from '../../server.js';
import { recordHarness } from '../../contracts/recordHarness.js';
import { registerAgentRuntimeRoutes } from './agent-runtime.js';

const fixtures: Array<{ app: FastifyInstance; close: () => Promise<void> }> = [];
afterEach(async () => { for (const f of fixtures.splice(0)) { await f.app.close(); await f.close(); } });
async function setup() {
  const h = await recordHarness(), app = Fastify();
  const ctx = { ...h.ctx, localIdentityService: {
    resolveRequestUser: async (request: { headers: Record<string, unknown> }) => {
      const userId = request.headers['x-cl-session'] === 'actor-session' ? 'USR-CONTRACT' : request.headers['x-user-id'];
      return { userId: typeof userId === 'string' ? userId : null };
    },
  } as AppContext['localIdentityService'] };
  registerAgentRuntimeRoutes(app, ctx, { rootDir: join(h.root, 'var', 'ai-threads') });
  await app.ready(); fixtures.push({ app, close: () => h.close() });
  const headers = { 'x-user-id': 'USR-CONTRACT' };
  const binding = { endpoint: 'event-editor', scope: 'RUN-ONE', threadId: 'thread-one' };
  const attach = () => app.inject({ method: 'POST', url: '/agent/conversations', headers, payload: { binding } });
  return { app, headers, binding, attach };
}
describe('durable agent task HTTP boundary', () => {
  it('attaches a second client to the same pending task using its conversation id', async () => {
    const f = await setup(), attached = await f.attach();
    expect(attached.statusCode, attached.body).toBe(200);
    const { state } = attached.json();
    const url = '/agent/conversations/' + state.conversationId;
    const start = await f.app.inject({ method: 'POST', url: url + '/commands', headers: f.headers,
      payload: { commandId: 'start-on-laptop', expectedRevision: 0, command: { type: 'start-task', requestId: 'message-1', prompt: 'Original request', context: { selectedWells: ['E4'] } } } });
    expect(start.statusCode, start.body).toBe(200);
    const phone = await f.app.inject({ method: 'GET', url, headers: f.headers });
    expect(phone.json().state).toEqual(start.json().state);
    expect((await f.attach()).json().state).toEqual(phone.json().state);
    const stale = await f.app.inject({ method: 'POST', url: url + '/commands', headers: f.headers,
      payload: { commandId: 'old-phone', expectedRevision: 0, command: { type: 'cancel-task', taskId: start.json().state.activeTaskId } } });
    expect(stale.statusCode).toBe(409);
  });
  it('uses resolved token identity and hides another actor\'s state', async () => {
    const f = await setup();
    const attached = await f.app.inject({ method: 'POST', url: '/agent/conversations', headers: { 'x-cl-session': 'actor-session', 'x-user-id': 'USR-SPOOF' }, payload: { binding: f.binding } });
    expect(attached.json().state.actor).toBe('USR-CONTRACT');
    const url = '/agent/conversations/' + attached.json().state.conversationId;
    expect((await f.app.inject({ method: 'GET', url, headers: { 'x-user-id': 'USR-SPOOF' } })).statusCode).toBe(404);
    expect((await f.app.inject({ method: 'POST', url: url + '/commands', headers: { 'x-user-id': 'USR-SPOOF' }, payload: { commandId: 'spoof', expectedRevision: 0, command: { type: 'start-task', requestId: 'spoof', prompt: 'Other', context: {} } } })).statusCode).toBe(404);
  });
  it('requires a resolved actor and validates command and identity shapes through the YAML schema', async () => {
    const f = await setup();
    expect((await f.app.inject({ method: 'POST', url: '/agent/conversations', payload: { binding: f.binding } })).statusCode).toBe(401);
    for (const payload of [{ binding: { ...f.binding, threadId: '..' } }, { binding: f.binding, actor: 'USR-SPOOF' }, { binding: { ...f.binding, endpoint: 'invented' } }])
      expect((await f.app.inject({ method: 'POST', url: '/agent/conversations', headers: f.headers, payload })).statusCode).toBe(400);
    const { state } = (await f.attach()).json();
    const url = '/agent/conversations/' + state.conversationId + '/commands';
    for (const command of [
      { type: 'execute-capability' },
      { type: 'start-task', requestId: 'r', prompt: 'P', context: {}, writes: [] },
      { type: 'record-result', taskId: 'task-1', actionId: 'action-1', result: { kind: 'accepted-draft', review: { draftId: 'DRAFT-FORGED', revision: 1, reviewHash: '0'.repeat(64) }, resolvedResult: { productId: 'invented' } } },
    ])
      expect((await f.app.inject({ method: 'POST', url, headers: f.headers, payload: { commandId: 'invalid', expectedRevision: 0, command } })).statusCode).toBe(400);
  });
});
