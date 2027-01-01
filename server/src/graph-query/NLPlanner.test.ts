/**
 * NLPlanner tests — natural-language → GraphQuery planning (spec §16).
 */
import { describe, it, expect } from 'vitest';
import { NLPlanner } from './NLPlanner.js';

describe('NLPlanner (deterministic offline)', () => {
  const planner = new NLPlanner();

  it('maps "wells treated with rotenone" to a well find with treatment expansion', async () => {
    const p = await planner.plan('wells treated with rotenone');
    expect(p.deterministic).toBe(true);
    expect(p.query.op).toBe('find');
    expect(p.query.type).toBe('well');
    expect(p.query.where).toEqual([
      { field: 'treatment.name', operator: 'contains', value: 'rotenone' },
    ]);
    expect(p.explain).toContain('rotenone');
  });

  it('maps "FITC measurements" to a measurement channel find', async () => {
    const p = await planner.plan('show me FITC measurements');
    expect(p.query.type).toBe('measurement');
    expect(p.query.where).toEqual([{ field: 'channel', operator: '=', value: 'FITC' }]);
  });

  it('refuses author/time clauses it cannot faithfully represent', async () => {
    await expect(planner.plan('runs performed by Alice last month')).rejects.toMatchObject({status:422});
  });

  it('does not fall back to a generic well search for unknown language', async () => {
    await expect(planner.plan('strange phrased query here')).rejects.toMatchObject({status:422});
  });

  it('refuses a partially recognized compound legacy request', async () => {
    await expect(planner.plan('wells treated with rotenone and incubated overnight')).rejects.toMatchObject({status:422});
  });

  it('normalizes only declared channel aliases and preserves quoted material names', async () => {
    expect((await planner.plan('show me fitc measurements')).query.where?.[0]?.value).toBe('FITC');
    expect((await planner.plan('wells treated with "hydrogen peroxide"')).query.where?.[0]?.value).toBe('hydrogen peroxide');
  });
});
