import { it, expect } from 'vitest';
import { recordHarness, BASE } from '../contracts/recordHarness.js';
import { installedContext } from './author.js';
import { intakeFixture } from './intakeFixture.js';
import { proposeRows } from './proposal.js';
import { parseCll } from './index.js';
import { fixture } from '../../scripts/cll-fixture.mjs';
import { evidence } from './qualificationEvidence.js';

const registration = 'INSERT INTO sample(requestRef, system, barcode) VALUES (@"REQ-DEMO","demo","ABC");';
const receipt = 'RECORD sample_receipt(sampleRef,evidenceRef) VALUES (@"SMP-DEMO",@"SCAN-DEMO");';
const placement = 'RECORD sample_location(sampleRef,evidenceRef) VALUES (@"SMP-DEMO",@"MOVE-DEMO");';
const context = installedContext(false);
const propose = (source: string, state = intakeFixture(source)) =>
  proposeRows(source, context, fixture, state);
it('checks sample registration, witnessed receipt and location separately against the installed schemas', async () => {
  const h = await recordHarness();
  try {
    const state = intakeFixture(registration);
    state.samples.clear();
    state.proposedIds = ['SMP-DEMO'];
    const registered = propose(registration, state).proposals[0]!.sample!;
    expect(registered.status).toBe('registered');
    expect(registered).not.toHaveProperty('receipt');
    expect(registered).not.toHaveProperty('storageLocation');
    state.samples.set(registered.recordId, { revision: 'sample-1', payload: registered });
    state.proposedIds = ['RCPT-DEMO'];
    expect(() => propose(placement, state)).toThrow();
    const received = propose(receipt, state).proposals[0]!;
    expect(received.sample!.status).toBe('received');
    expect(received.sample).not.toHaveProperty('storageLocation');
    expect(received.receipt).toMatchObject({
      receivedByRef: { id: 'PER-DEMO' },
      sampleRef: { id: 'SMP-DEMO' },
    });
    state.samples.set(registered.recordId, { revision: 'sample-2', payload: received.sample! });
    expect(() => propose(receipt, state)).toThrow();
    const located = propose(placement, state).proposals[0]!.sample!;
    expect(located.storageLocation).toBe('Shelf 2');
    expect(located).toMatchObject(received.sample!);
    for (const sample of [registered, received.sample, located])
      expect(h.ctx.validator.validate(sample, BASE + 'sample.schema.yaml').valid).toBe(true);
    expect(h.ctx.validator.validate(received.receipt, BASE + 'sample-receipt.schema.yaml').valid).toBe(true);
    expect(await h.ctx.store.list({ kind: 'sample' })).toEqual([]);
    expect(await h.ctx.store.list({ kind: 'sample-receipt' })).toEqual([]);
    evidence('intake', { registered: 1, received: 1, located: 1 });
  } finally {
    await h.close();
  }
});
it('rejects unbound, conflicting or reused evidence and keeps RECORD out of approval', () => {
  for (const s of [receipt, placement]) expect(() => parseCll(s)).toThrow();
  const state = intakeFixture(receipt);
  expect(() => propose(registration)).toThrow(/already registered/);
  expect(() => propose(registration.replace('REQ-DEMO', 'missing'))).toThrow();
  expect(() => propose(receipt.replace('SCAN-DEMO', 'MOVE-DEMO'))).toThrow();
  state.usedEvidence.add('SCAN-DEMO');
  expect(() => propose(receipt, state)).toThrow();
  state.usedEvidence.clear();
  state.observations.get('SCAN-DEMO')!.identifier = { system: 'demo', value: 'OTHER' };
  expect(() => propose(receipt, state)).toThrow();
});
it('checks every row and preserves evidence for a bounded read projection', () => {
  const prefix = 'INSERT INTO equipment(name) ';
  const plan = propose(prefix + 'VALUES ("one"),("two");');
  expect(plan.proposals).toHaveLength(2);
  expect(plan.approvable).toBe(false);
  expect(() => propose(prefix + 'VALUES ("one"),("one");')).toThrow(/Row 2/);
  expect(() => propose(prefix + 'VALUES ("one"),("two","extra");')).toThrow(/Row 2/);
  expect(() => propose(prefix + 'VALUES ("one"); SHOW TYPES;')).toThrow();
  const selected = propose(prefix + 'SELECT s.id FROM samples(@study) AS s ORDER BY s.id;');
  expect(selected.proposals).toHaveLength(3);
  expect(selected.proposals[0]!.evidence).toHaveLength(1);
  expect(() => propose(prefix + 'SELECT s.elapsed FROM samples(@study) AS s;')).toThrow();
});
