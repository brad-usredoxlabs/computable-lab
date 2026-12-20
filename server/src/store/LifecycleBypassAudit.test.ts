/**
 * Lifecycle-bypass audit detector on RecordStoreImpl.update.
 *
 * The lifecycle gate (checkLifecycleTransition) is only enforced by
 * RecordHandlers.updateRecord. Direct store.update callers (lab-sync inbound
 * mutations, the tree MCP 'filed' writer) can flip the state/status of
 * lifecycle-managed records without the gate. Per the QMS corrective action,
 * the store's choke point self-reports those writes as audit events instead
 * of pretending they don't happen.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdir, rm } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { createRecordStore, RecordStoreImpl } from './RecordStoreImpl.js';
import { createLocalRepoAdapter, LocalRepoAdapter } from '../repo/LocalRepoAdapter.js';
import { AjvValidator } from '../validation/AjvValidator.js';
import { LintEngine } from '../lint/LintEngine.js';
import { LifecycleEngine } from '../lifecycle/LifecycleEngine.js';
import { loadLifecyclesFromDir } from '../lifecycle/LifecycleLoader.js';
import type { AuditEventInput } from '../governance/AuditEventService.js';
import type { RecordEnvelope } from '../types/RecordEnvelope.js';

// Fake audit service: captures appends instead of writing records.
class FakeAudit {
  readonly appends: AuditEventInput[] = [];
  async append(input: AuditEventInput): Promise<void> {
    this.appends.push(input);
  }
}

const here = dirname(fileURLToPath(import.meta.url));
const lifecycleDir = resolve(here, '..', '..', 'schema', 'core', 'lifecycles');

const testSchema = {
  $id: 'https://test.com/tyf-order.schema.yaml',
  type: 'object',
};

function orderEnvelope(status: string, extra: Record<string, unknown> = {}): RecordEnvelope {
  return {
    recordId: 'TYF-001',
    schemaId: 'https://test.com/tyf-order.schema.yaml',
    payload: {
      recordId: 'TYF-001',
      kind: 'tyf-order',
      lifecycleId: 'tyf-order',
      status,
      ...extra,
    },
  };
}

describe('RecordStoreImpl lifecycle-bypass audit', () => {
  let store: RecordStoreImpl;
  let repo: LocalRepoAdapter;
  let testDir: string;
  let engine: LifecycleEngine;
  let audit: FakeAudit;

  beforeEach(async () => {
    testDir = join(tmpdir(), `bypass-audit-${randomUUID()}`);
    await mkdir(testDir, { recursive: true });

    repo = createLocalRepoAdapter({ basePath: testDir });
    const validator = new AjvValidator();
    validator.addSchema(testSchema);
    const lintEngine = new LintEngine();

    engine = new LifecycleEngine();
    const loaded = loadLifecyclesFromDir(lifecycleDir, engine);
    expect(loaded).toBeGreaterThan(0);
    expect(engine.isLoaded('tyf-order')).toBe(true);

    audit = new FakeAudit();
    store = createRecordStore(repo, validator, lintEngine);
    store.setLifecycleBypassAudit({ engine, audit });

    await store.create({ envelope: orderEnvelope('awaiting_sample'), skipValidation: true, skipLint: true });
  });

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true });
  });

  it('(a) direct state flip appends one lifecycle_state_bypass with from/to', async () => {
    const result = await store.update({
      envelope: orderEnvelope('in_transit'),
      skipValidation: true,
      skipLint: true,
    });
    expect(result.success).toBe(true);
    expect(audit.appends).toHaveLength(1);
    const ev = audit.appends[0]!;
    expect(ev.action).toBe('lifecycle_state_bypass');
    expect(ev.subjectType).toBe('tyf-order');
    expect(ev.subjectId).toBe('TYF-001');
    expect(ev.data).toMatchObject({
      lifecycleId: 'tyf-order',
      from: 'awaiting_sample',
      to: 'in_transit',
      via: 'store_update',
    });
  });

  it('(b) same flip with viaLifecycleApi: true appends nothing', async () => {
    const result = await store.update({
      envelope: orderEnvelope('in_transit'),
      skipValidation: true,
      skipLint: true,
      viaLifecycleApi: true,
    });
    expect(result.success).toBe(true);
    expect(audit.appends).toHaveLength(0);
  });

  it('(c) payload edit that leaves the state value unchanged appends nothing', async () => {
    const result = await store.update({
      envelope: orderEnvelope('awaiting_sample', { notes: 'typo fix' }),
      skipValidation: true,
      skipLint: true,
    });
    expect(result.success).toBe(true);
    expect(audit.appends).toHaveLength(0);
  });

  it('(d) payload without lifecycleId appends nothing', async () => {
    const bare: RecordEnvelope = {
      recordId: 'STU-001',
      schemaId: 'https://test.com/tyf-order.schema.yaml',
      payload: { recordId: 'STU-001', kind: 'study', status: 'draft' },
    };
    await store.create({ envelope: bare, skipValidation: true, skipLint: true });
    const result = await store.update({
      envelope: { ...bare, payload: { ...bare.payload, status: 'archived' } },
      skipValidation: true,
      skipLint: true,
    });
    expect(result.success).toBe(true);
    expect(audit.appends).toHaveLength(0);
  });

  it('(e) lifecycleId the engine does not know appends nothing', async () => {
    const unknown = orderEnvelope('in_transit', { lifecycleId: 'not-a-real-lifecycle' });
    const result = await store.update({
      envelope: unknown,
      skipValidation: true,
      skipLint: true,
    });
    expect(result.success).toBe(true);
    expect(audit.appends).toHaveLength(0);
  });

  it('update that fails validation is not audited', async () => {
    // Point the envelope at an unregistered schema so validation rejects it.
    const result = await store.update({
      envelope: { ...orderEnvelope('in_transit'), schemaId: 'https://test.com/missing.schema.yaml' },
      skipLint: true,
    });
    expect(result.success).toBe(false);
    expect(audit.appends).toHaveLength(0);
  });

  it('actor prefers options.actor, then envelope meta createdBy, else unknown', async () => {
    await store.update({
      envelope: orderEnvelope('in_transit'),
      skipValidation: true,
      skipLint: true,
      actor: 'lab-sync',
    });
    expect(audit.appends[0]!.actor).toBe('lab-sync');

    await store.update({
      envelope: orderEnvelope('awaiting_sample', { metaProbe: true }),
      skipValidation: true,
      skipLint: true,
    });
    expect(audit.appends[1]!.actor).toBe('unknown');
  });
});
