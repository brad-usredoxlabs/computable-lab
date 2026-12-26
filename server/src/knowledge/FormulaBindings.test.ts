import { expect, it, vi } from 'vitest';
import { recordHarness, create } from '../contracts/recordHarness.js';
import { stepFacts, graphFacts, choicesFor } from './FormulaBindings.js';
import { FormulaRecords } from './FormulaRecords.js';
import { definition } from './Formula.js';
import { KnowledgeRecords } from './KnowledgeRecords.js';
import * as protocol from '../ai/protocolEquipment.js';
const quote = 'Set the target to 10,000 mg per 100 ml.';
const graph = {
  kind: 'event-graph',
  id: 'EVG-BIND',
  labwares: [{ labwareId: 'vessel', labwareType: 'tube', addressing: { type: 'single' } }],
  events: [
    {
      eventId: 'a',
      event_type: 'add_material',
      details: { labwareId: 'vessel', wells: ['1'], volumeUl: 20 },
    },
    {
      eventId: 'b',
      event_type: 'add_material',
      details: { labwareId: 'vessel', wells: ['1'], volumeUl: 30 },
    },
    {
      eventId: 'c',
      event_type: 'read',
      details: {},
      planOrigin: {
        protocolId: 'PRT-bind',
        revisionId: 'r',
        stepId: 'read',
        occurrenceId: 'occ',
        output: { kind: 'measurement', name: 'Elapsed time', unit: 's', consumerStepIds: ['rate'] },
      },
    },
  ],
};
const formula = definition.parse({
  name: 'Rate',
  inputs: [
    { name: 'amount', type: 'quantity', unit: 'uL' },
    { name: 'elapsed', type: 'quantity', unit: 's' },
  ],
  output: { name: 'rate', type: 'quantity', unit: 'uL/s' },
  steps: [{ op: 'divide', lhs: 'amount', rhs: 'elapsed', into: 'rate' }],
  examples: [{ inputs: { amount: 12, elapsed: 2 }, expected: 6 }],
});
it('keeps the entire quoted ratio together and requires review of ambiguous sources', () => {
  const facts = stepFacts(quote);
  expect(facts).toMatchObject([{ kind: 'protocol', value: 100, unit: 'mg/mL', quote }]);
  const fields = [{ name: 'target', unit: 'mg/mL', type: 'quantity' as const }];
  expect(choicesFor(fields, facts, 'hash')[0]?.automatic).toBe(true);
  expect(choicesFor(fields, [...facts, ...facts], 'hash').some((c) => c.automatic)).toBe(false);
  expect(choicesFor(formula.inputs, facts, 'hash')).toEqual([]);
});
it('uses the accepted graph and avoids automatic binding after incomplete transfers', () => {
  const step = { protocolId: 'PRT-bind', revisionId: 'r', stepId: 'rate' };
  const { facts } = graphFacts(graph, step);
  const options = choicesFor(formula.inputs, facts, 'hash');
  expect(options).toHaveLength(2);
  expect(options.every((c) => c.automatic)).toBe(true);
  expect(options.find((c) => c.field === 'amount')?.fact.value).toBe(50);
  const dirty = graphFacts({ ...graph, events: [...graph.events, { event_type: 'transfer', details: {} }] });
  expect(dirty.facts.some((f) => f.automatic)).toBe(false);
  expect(dirty.warnings.length).toBe(1);
});
it('saves graph and pending read pins and resumes only with the matching read', async () => {
  const { ctx, close } = await recordHarness();
  try {
    const actor = 'USR-CONTRACT',
      run = 'RUN-BIND';
    for (const record of [
      await create(ctx, 'event-graph', graph),
      await create(ctx, 'run', {
        kind: 'run',
        recordId: run,
        title: 'Bind',
        status: 'planned',
        methodEventGraphId: graph.id,
      }),
    ])
      await ctx.authorizationService.ensureOwnerPolicy(record, actor);
    const r = new FormulaRecords(ctx, actor);
    const model = await r.publish({ formula });
    const args = { run, formula: model.id, target: 'rate' };
    const suggestions = await r.bindings(args);
    const inputs = Object.fromEntries(
      suggestions.choices.map((c) => [c.field, { kind: 'context' as const, key: c.key }]),
    );
    await expect(
      r.calculate({ ...args, inputs: { ...inputs, amount: { kind: 'context', key: 'stale' } } }),
    ).rejects.toThrow(/changed/);
    const plan = await r.calculate({ ...args, inputs });
    expect(plan.inputs).toMatchObject({
      amount: { kind: 'well', value: 50, source: { id: graph.id } },
      elapsed: { kind: 'expected', eventId: 'c', source: { id: graph.id } },
    });
    expect(plan.status).toBe('pending');
    for (const readEventRef of ['wrong', 'c']) {
      const id = 'MSR-' + readEventRef;
      const rec = await create(ctx, 'measurement', {
        kind: 'measurement',
        recordId: id,
        title: 'Time',
        assayType: 'other',
        sourceRunRef: { kind: 'record', type: 'run', id: run },
        readEventRef,
        data: [{ well: '1', metric: 'elapsed', value: 5, unit: 's' }],
      });
      await ctx.authorizationService.ensureOwnerPolicy(rec, actor);
      if (readEventRef === 'c')
        await expect(
          r.calculate({
            ...args,
            previous: String(plan.id),
            inputs: {
              amount: { kind: 'parameter', label: 'amount' },
              elapsed: {
                kind: 'measurement',
                id,
                row: 0,
                reviewed: { well: '1', metric: 'elapsed', eventId: 'c', unit: 's', value: 4 },
              },
            },
          }),
        ).rejects.toThrow(/Measurement changed/);
      const done = r.calculate({
        ...args,
        previous: String(plan.id),
        inputs: {
          amount: { kind: 'parameter', label: 'amount' },
          elapsed: { kind: 'measurement', id, row: 0 },
        },
      });
      if (readEventRef === 'wrong') await expect(done).rejects.toThrow(/planned read/);
      else expect((await done).result).toEqual({ value: 10, unit: 'uL/s' });
    }
  } finally {
    await close();
  }
}, 30000);
it('persists a protocol quantity with its exact revision and source text', async () => {
  const { ctx, close } = await recordHarness();
  const actor = 'USR-CONTRACT',
    run = 'RUN-PIN',
    protocolId = 'PRT-bind';
  const spy = vi.spyOn(protocol, 'pinnedFormulaSource').mockResolvedValue('Wait for 2 min.');
  try {
    const record = await create(ctx, 'protocol', {
      kind: 'protocol',
      recordId: protocolId,
      title: 'Time',
      parameters: [{ name: 'amount', type: 'number', unit: 'uL', default: 240 }],
      steps: [
        {
          stepId: 'rate',
          ordinal: 1,
          label: 'Rate',
          kind: 'other',
          intent: { semanticVerb: { canonical: 'incubate' } },
        },
      ],
    });
    await ctx.authorizationService.ensureOwnerPolicy(record, actor);
    const pin = await new KnowledgeRecords(ctx, actor).head('protocol', protocolId);
    const owner = await create(ctx, 'run', {
      kind: 'run',
      recordId: run,
      title: 'Bind',
      status: 'planned',
      localProtocolRefs: [{ kind: 'record', type: 'protocol', id: protocolId, revisionRef: pin.revisionRef }],
    });
    await ctx.authorizationService.ensureOwnerPolicy(owner, actor);
    const r = new FormulaRecords(ctx, actor);
    const model = await r.publish({ formula });
    const args = {
      run,
      formula: model.id,
      target: 'rate',
      step: { protocolId, revisionId: pin.revisionRef.id, stepId: 'rate' },
    };
    const { choices } = await r.bindings(args);
    const saved = await r.calculate({
      ...args,
      inputs: {
        elapsed: { kind: 'context', key: choices.find((c) => c.field === 'elapsed')!.key },
        amount: { kind: 'context', key: choices.find((c) => c.field === 'amount')!.key },
      },
    });
    const eventPlan = {
      shorthand:
        'intentId: example\nactions:\n  - action: add_material\n    material: blue dye\n    labware: dish',
      actionIndex: 0,
      argument: 'volumeUl',
      unit: 'uL',
    };
    const target = 'add_material · 1 · volumeUl';
    const inputs = {
      amount: { kind: 'literal' as const, unit: 'uL', value: 20 },
      elapsed: { kind: 'parameter' as const, label: 'factor' },
    };
    await expect(r.calculate({ ...args, inputs, target, eventPlan })).rejects.toThrow(/Incompatible/);
    const scaled = await r.publish({
      formula: {
        ...formula,
        name: 'Scale',
        inputs: [formula.inputs[0]!, { ...formula.inputs[1]!, unit: '1' }],
        output: { ...formula.output, unit: 'uL' },
      },
    });
    const plan = await r.calculate({ ...args, formula: scaled.id, inputs, target, eventPlan });
    expect(plan).toMatchObject({ eventPlan, status: 'pending' });
    const completed = await r.calculate({
      ...args,
      previous: String(plan.id),
      formula: scaled.id,
      target,
      inputs: { ...inputs, elapsed: { kind: 'literal', unit: '1', value: 2 } },
    });
    expect(completed.eventPlan).toEqual(eventPlan);
    const { previewSlot } = await import('./DeferredQuantity.js');
    expect(previewSlot(eventPlan, target, plan.result)).toBeUndefined();
    expect(previewSlot(eventPlan, target, completed.result)).toMatchObject({
      action: 'add_material',
      volumeUl: 10,
    });
    expect(() => previewSlot({ ...eventPlan, actionIndex: 1 }, target, completed.result)).toThrow();
    expect(() =>
      previewSlot(
        { ...eventPlan, shorthand: eventPlan.shorthand + '\n    volumeUl: 9' },
        target,
        completed.result,
      ),
    ).toThrow();
    expect(saved.inputs).toMatchObject({
      amount: { kind: 'protocol', value: 240, parameter: 'amount', source: pin },
      elapsed: { kind: 'protocol', value: 120, unit: 's', source: pin, quote: 'Wait for 2 min.' },
    });
  } finally {
    spy.mockRestore();
    await close();
  }
}, 30000);

it('leaves untyped reads unselected and excludes range endpoints', () => {
  const { facts, warnings } = graphFacts({
    events: [
      {
        event_type: 'read',
        eventId: 'unknown',
        planOrigin: { output: { kind: 'measurement', name: 'Read' } },
      },
    ],
  });
  expect(warnings).toHaveLength(1);
  expect(choicesFor(formula.inputs, facts, 'hash').every((c) => !c.automatic)).toBe(true);
  expect(stepFacts('Wait for 1–2 minutes.')).toEqual([]);
});

import projectionFixture from '../contracts/fixtures/quantity-projection.json';
it('matches the plate editor on the same accepted history', () => {
  const { expected, events } = projectionFixture;
  const { facts } = graphFacts({ labwares: [{ labwareId: expected.labwareId }], events });
  expect(facts).toMatchObject([
    {
      kind: 'well',
      labwareId: expected.labwareId,
      wellId: expected.wellId,
      value: expected.totalVolume_uL,
      automatic: true,
    },
  ]);
});
