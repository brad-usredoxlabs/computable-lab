/**
 * GET/PUT /api/session — the persistent, cross-device workspace session.
 *
 * The validator is built the same way server.ts builds it (all of schema/ added
 * by $id), so this test proves the shipped lab-session schema is what the route
 * enforces.
 */
import { describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { AjvValidator } from '../../validation/AjvValidator.js';
import { registerWorkspaceSessionRoutes } from './workspace-session.js';
import type { AppContext } from '../../server.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCHEMA_PATH = resolve(__dirname, '../../../../schema/workflow/lab-session.schema.yaml');

async function makeApp(identity?: {resolveRequestUser: (request: unknown) => Promise<{userId: string; isSystem: boolean}>}) {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'session-api-'));
  const validator = new AjvValidator();
  validator.addSchema(parse(await readFile(SCHEMA_PATH, 'utf8')) as object);
  const app = Fastify();
  registerWorkspaceSessionRoutes(app, { workspaceRoot, validator, ...(identity ? {localIdentityService: identity} : {}) } as unknown as AppContext);
  return app;
}

describe('GET/PUT /api/session', () => {
  it('uses the resolved person for both header-free and explicitly selected devices', async () => {
    const app = await makeApp({resolveRequestUser: async () => ({userId:'USR-BRAD',isSystem:false})});
    await app.inject({method:'PUT',url:'/session',payload:{tabs:[{kind:'run',runId:'RUN-PHONE'}],activeTabId:'run:RUN-PHONE'}});
    const other = await app.inject({method:'GET',url:'/session',headers:{'x-user-id':'USR-BRAD'}});
    expect(other.json().session.userId).toBe('USR-BRAD');
    expect(other.json().session.activeTabId).toBe('run:RUN-PHONE');
  });

  it('uses token-resolved identity ahead of a different selected-user header', async () => {
    const app = await makeApp({resolveRequestUser: async () => ({userId:'USR-TOKEN',isSystem:false})});
    const put=await app.inject({method:'PUT',url:'/session',headers:{'x-user-id':'USR-OTHER','x-cl-session':'test-token'},payload:{tabs:[],activeTabId:null}});
    expect(put.json().session.userId).toBe('USR-TOKEN');
  });

  it('round-trips the active route and selected conversation without copying messages', async () => {
    const app=await makeApp();
    const body={route:'/runs/RUN-1/editor/results?id=EVG-1',tabs:[{kind:'run',runId:'RUN-1',conversation:{endpoint:'event-editor',scope:'EVG-1',threadId:'thread-1'}}],activeTabId:'run:RUN-1'};
    await app.inject({method:'PUT',url:'/session',payload:body});
    const back=await app.inject({method:'GET',url:'/session'});
    expect(back.json().session).toMatchObject(body);
  });
  it('is empty for a fresh user and round-trips a PUT', async () => {
    const app = await makeApp();
    const empty = await app.inject({ method: 'GET', url: '/session', headers: { 'x-user-id': 'USR-BRAD' } });
    expect(empty.statusCode).toBe(200);
    expect(empty.json().session.tabs).toEqual([]);

    const put = await app.inject({
      method: 'PUT',
      url: '/session',
      headers: { 'x-user-id': 'USR-BRAD' },
      payload: { tabs: [{ kind: 'run', runId: 'RUN-1', title: 'T' }], activeTabId: 'run:RUN-1' },
    });
    expect(put.statusCode).toBe(200);

    const back = await app.inject({ method: 'GET', url: '/session', headers: { 'x-user-id': 'USR-BRAD' } });
    expect(back.json().session.activeTabId).toBe('run:RUN-1');
  });

  // QMS7-1 fix1 (browser-gate DEFECT 1): the client creates kind:'registry' tabs
  // (app/src/shared/shell/RegistryHostPage.tsx) and App.tsx's useSessionSync PUTs
  // the whole tab store, so the session document must accept the kind the app
  // itself creates. Payload shape is the captured PUT body from the gate probe
  // (receipts/QMS7-1/20261016T060112/probe3/trail.json): kind/title/
  // activeRightPaneMode, no slot id (tabId.ts re-derives it).
  it('accepts the client-created registry tab kind and round-trips it (QMS7-1 fix1)', async () => {
    const app = await makeApp();
    const tabs = [
      { kind: 'run', runId: 'RUN-2026-09-19-run-vwr8', title: '2026-09-19 Run', activeRightPaneMode: 'ai' },
      { kind: 'registry', title: 'Registry', activeRightPaneMode: 'ai' },
      { kind: 'splash', title: 'New Tab', activeRightPaneMode: 'ai' },
    ];
    const put = await app.inject({
      method: 'PUT',
      url: '/session',
      headers: { 'x-user-id': 'USR-BRAD' },
      payload: { tabs, activeTabId: 'splash:1792145761310' },
    });
    expect(put.statusCode).toBe(200);

    const back = await app.inject({ method: 'GET', url: '/session', headers: { 'x-user-id': 'USR-BRAD' } });
    expect(back.statusCode).toBe(200);
    expect(back.json().session.tabs).toEqual(tabs);
    expect(back.json().session.activeTabId).toBe('splash:1792145761310');
  });

  it('rejects a tab kind that is not in the schema enum', async () => {
    const app = await makeApp();
    const res = await app.inject({
      method: 'PUT',
      url: '/session',
      headers: { 'x-user-id': 'USR-BRAD' },
      payload: { tabs: [{ kind: 'not-a-kind' }], activeTabId: null },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('INVALID_SESSION');
  });

  it('rejects a body without a tabs array', async () => {
    const app = await makeApp();
    const res = await app.inject({
      method: 'PUT',
      url: '/session',
      headers: { 'x-user-id': 'USR-BRAD' },
      payload: { activeTabId: null },
    });
    expect(res.statusCode).toBe(400);
  });

  it('lets a second device read another user session read-only', async () => {
    const app = await makeApp();
    await app.inject({
      method: 'PUT',
      url: '/session',
      headers: { 'x-user-id': 'USR-BRAD' },
      payload: { tabs: [{ kind: 'claim', claimId: 'CLM-1', title: 'c' }], activeTabId: null },
    });
    const res = await app.inject({ method: 'GET', url: '/session/USR-BRAD' });
    expect(res.json().session.tabs).toHaveLength(1);
  });
});
