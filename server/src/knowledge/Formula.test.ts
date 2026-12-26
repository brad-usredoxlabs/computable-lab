import {
  loadFormulaContext,
  formulaPrompt,
  formulaCapabilities,
  discoverFormulaCapabilities,
} from '../ai/FormulaContext.js';
import { IndexManager } from '../index/IndexManager.js';
import { SourceReadService } from '../security/SourceReadService.js';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { it, expect } from 'vitest';
import { create, recordHarness } from '../contracts/recordHarness.js';
import { definition, validateFormula, calculateRequest } from './Formula.js';
import { FormulaRecords } from './FormulaRecords.js';
const formula = definition.parse({
  name: 'Distance',
  inputs: [
    { name: 'speed', type: 'quantity', unit: 'm/s' },
    { name: 'time', type: 'quantity', unit: 's' },
  ],
  output: { name: 'distance', type: 'quantity', unit: 'm' },
  steps: [{ op: 'multiply', lhs: 'speed', rhs: 'time', into: 'distance' }],
  examples: [{ inputs: { speed: 2, time: 3 }, expected: 6 }],
});
it('checks examples at three significant digits and reports scale errors with units', () => {
  const check = (speed: number, expected: number) => () =>
    validateFormula({ ...formula, examples: [{ inputs: { speed, time: 1 }, expected }] });
  expect(check(999.9999999999999, 1000)).not.toThrow();
  expect(check(0.000123456, 0.000123)).not.toThrow();
  expect(check(0.000123456, 0.000124)).toThrow(/Example failed/);
  expect(check(1e-12, 0)).toThrow(/Example failed/);
  expect(check(999.9999999999999, 1000000)).toThrow(/Computed 1000 m, expected 1000000 m/);
});
it('checks the worksheet before storage', () => {
  expect(() => validateFormula(formula)).not.toThrow();
  expect(() => validateFormula({ ...formula, output: { ...formula.output, unit: 's' } })).toThrow(
    /dimensions/,
  );
  expect(() =>
    validateFormula({ ...formula, examples: [{ inputs: { speed: 1, time: 3 }, expected: 6 }] }),
  ).toThrow(/Example/);
  expect(() => validateFormula({ ...formula, steps: [{ ...formula.steps[0]!, lhs: 'distance' }] })).toThrow(
    /operand/,
  );
});
it('pins the formula, resumes without changing frozen inputs and preserves pending history', async () => {
  const { ctx, close, root } = await recordHarness();
  const metadata = new IndexManager(ctx.repoAdapter, { cachePath: join(root, 'metadata.sqlite') });
  try {
    const run = 'RUN-LOOP',
      actor = 'USR-CONTRACT';
    const record = await create(ctx, 'run', { kind: 'run', recordId: run, status: 'planned', title: 'Test' });
    await ctx.authorizationService.ensureOwnerPolicy(record, actor);
    const r = new FormulaRecords(ctx, actor);
    const model = await r.publish({ formula });
    const next = await r.publish({ formula: { ...formula, name: 'Revised' }, previous: model.id });
    expect(next.id).toBe(model.id.replace(/v1$/, 'v2'));
    const draft = calculateRequest.parse({
      run,
      formula: model.id,
      target: 'path length',
      inputs: {
        speed: { kind: 'literal', value: 2, unit: 'm/s' },
        time: { kind: 'parameter', label: 'Elapsed time' },
      },
    });
    const pending = await r.calculate(draft);
    expect(pending.status).toBe('pending');
    expect(pending.result).toBeUndefined();
    const done = await r.calculate({
      ...draft,
      previous: String(pending.id),
      inputs: {
        speed: { kind: 'literal', value: 10, unit: 'm/s' },
        time: { kind: 'literal', value: 1, unit: 'min' },
      },
    });
    expect(done.result).toEqual({ value: 120, unit: 'm' });
    expect(done.model).toEqual(model);
    await expect(
      r.calculate({ ...draft, inputs: { ...draft.inputs, time: { kind: 'literal', value: 1, unit: 'kg' } } }),
    ).rejects.toThrow(/Incompatible/);
    const measurement = await create(ctx, 'measurement', {
      kind: 'measurement',
      recordId: 'MSR-TIME',
      title: 'Timer',
      assayType: 'other',
      sourceRunRef: { kind: 'record', type: 'run', id: run },
      data: [{ well: '1', metric: 'time', value: 5, unit: 's' }],
    });
    await ctx.authorizationService.ensureOwnerPolicy(measurement, actor);
    const measured = await r.calculate({
      ...draft,
      inputs: { ...draft.inputs, time: { kind: 'measurement', id: 'MSR-TIME', row: 0 } },
    });
    expect(measured.result).toEqual({ value: 10, unit: 'm' });
    expect(measured.inputs).toMatchObject({
      time: { source: { id: 'MSR-TIME', type: 'measurement' }, row: 0 },
    });
    const empty = join(root, 'empty');
    await mkdir(empty);
    await metadata.rebuild(empty);
    const reader = new FormulaRecords(
      { ...ctx, sourceReads: new SourceReadService(ctx.store, metadata) },
      actor,
    );
    const library = await reader.list(run, 'cm');
    expect(library.converted[String(done.id)]).toBe(12000);
    expect(library.converted[String(pending.id)]).toBeUndefined();
    expect((await reader.list(run, 's')).converted).toEqual({});
    expect(library.formulas).toHaveLength(2);
    expect(library.calculations).toHaveLength(3);
    const context = { runId: run, labwares: [], eventSummary: '', availableVerbs: [] };
    const sources: { recordId: string; revision: string }[] = [];
    await loadFormulaContext(
      { ...ctx, sourceReads: new SourceReadService(ctx.store, metadata) },
      actor,
      context,
      sources,
    );
    const manual = await discoverFormulaCapabilities(
      { ...ctx, sourceReads: new SourceReadService(ctx.store, metadata) },
      actor,
      run,
      'Travel for 3 s.',
    );
    expect(manual).toEqual(
      formulaCapabilities(context as Parameters<typeof formulaCapabilities>[0], 'Travel for 3 s.'),
    );
    expect(manual.library).toHaveLength(2);
    expect(manual.sources).toContainEqual({ kind: 'measurement', id: 'MSR-TIME', metrics: ['time (s)'] });
    expect(manual.quantities).toMatchObject([{ unit: 's', value: 3 }]);
    expect(formulaPrompt(context)).toContain(String(done.id));
    expect(formulaPrompt(context)).not.toContain(String(pending.id));
    expect(sources.map((s) => s.recordId)).toContain(model.id);
    await expect(
      new FormulaRecords(
        { ...ctx, sourceReads: new SourceReadService(ctx.store, metadata) },
        'USR-NOBODY',
      ).list(run),
    ).rejects.toThrow();
  } finally {
    metadata.close();
    await close();
  }
}, 60000);
