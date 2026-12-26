import { it, expect, vi } from 'vitest';
import { proposeFormula } from './FormulaProposal.js';
import { draftStepFormula, formulaContext } from '../ai/FormulaContext.js';
import type { AppContext } from '../server.js';
import type { AgentResult, EditorContext } from '../ai/types.js';

const brief = {
  description: 'Compute distance from speed and elapsed time.',
  unit: 'm',
  citation: 'PRT-1 · REV-1 · s1',
};
const draft = {
  kind: 'draft',
  worksheet: {
    name: 'Distance',
    inputs: [
      { name: 'speed', type: 'quantity', unit: 'm/s' },
      { name: 'time', type: 'quantity', unit: 's' },
    ],
    steps: [{ op: 'multiply', lhs: 'speed', rhs: 'time', into: 'distance' }],
    output: { name: 'distance', type: 'quantity', unit: 'm' },
    examples: [{ inputs: { speed: 2, time: 3 }, expected: 6 }],
  },
};
function model(...responses: unknown[]) {
  const complete = vi.fn(async () => ({
    id: 'test',
    choices: [
      {
        index: 0,
        finish_reason: 'stop' as const,
        message: { role: 'assistant' as const, content: JSON.stringify(responses.shift()) },
      },
    ],
  }));
  return { model: 'test', client: { complete } };
}
it('repairs arithmetic errors once and adds only the pinned source', async () => {
  const bad = {
    ...draft,
    worksheet: { ...draft.worksheet, examples: [{ inputs: { speed: 2, time: 3 }, expected: 9 }] },
  };
  const ai = model(bad, draft);
  expect(await proposeFormula(ai, brief)).toMatchObject({
    kind: 'draft',
    worksheet: { citations: [brief.citation], examples: draft.worksheet.examples },
  });
  expect(ai.client.complete).toHaveBeenCalledTimes(2);
});
it('rejects incompatible dimensions, fabricated IDs and instructions outside the worksheet grammar', async () => {
  for (const bad of [
    { kind: 'saved', id: 'DM-invented' },
    { ...draft, worksheet: { ...draft.worksheet, code: 'execute' } },
    draft,
  ]) {
    const ai = model(bad, bad);
    expect(await proposeFormula(ai, { ...brief, unit: 'kg' })).toMatchObject({ kind: 'unavailable' });
  }
});
it('supports abstention and cancellation', async () => {
  const ai = model({ kind: 'unavailable' });
  expect((await proposeFormula(ai, brief)).kind).toBe('unavailable');
  await expect(proposeFormula(ai, brief, AbortSignal.abort())).rejects.toThrow();
  expect(ai.client.complete).toHaveBeenCalledTimes(1);
});
it('delivers a reviewable proposal on the quantity card without changing the action or saving a record', async () => {
  const ai = model(draft, { kind: 'saved', id: 'DM-distance' });
  const ctx = { formulaModel: () => ai } as AppContext;
  const editor = {
    [formulaContext]: JSON.stringify([{ id: 'DM-distance', output: draft.worksheet.output }]),
  } as unknown as EditorContext;
  const result = {
    success: true,
    events: [],
    shorthand: 'held',
    clarification: { id: 'q' },
    clarificationRequests: [
      {
        id: 'q',
        prompt: 'How far?',
        clarifyControl: {
          kind: 'quantity',
          label: 'distance',
          unit: 'm',
          calculation: {
            run: 'RUN-1',
            target: 'length',
            step: { protocolId: 'PRT-1', revisionId: 'REV-1', stepId: 's1' },
          },
        },
      },
    ],
  } as unknown as AgentResult;
  const run = () =>
    draftStepFormula(ctx, editor, result, brief.description, new AbortController().signal, vi.fn());
  await run();
  expect(result).toMatchObject({
    events: [],
    shorthand: 'held',
    clarification: { prompt: expect.stringContaining('Distance') },
    clarificationRequests: [
      {
        clarifyControl: {
          calculation: { proposal: { kind: 'draft', worksheet: { citations: [brief.citation] } } },
        },
      },
    ],
  });
  await run();
  expect(result.clarificationRequests?.[0]?.clarifyControl).toMatchObject({
    calculation: { proposal: { kind: 'saved', id: 'DM-distance' } },
  });
});

it('streams both attempts and reports the failing check without persisting the stream', async () => {
  const diagnostic = vi.fn();
  const ai = {
    ...model(),
    collectText: vi.fn(async () => ({
      content: JSON.stringify(draft),
      finishReason: 'stop',
      diagnostic,
    })),
  };
  const result = await proposeFormula(ai, { ...brief, unit: 'kg' });
  expect(ai.client.complete).not.toHaveBeenCalled();
  expect(ai.collectText).toHaveBeenCalledTimes(2);
  expect(diagnostic).toHaveBeenCalledWith(expect.stringContaining('Retrying'));
  expect(result).toEqual({
    kind: 'unavailable',
    reason: expect.stringContaining('Incompatible units m and kg'),
  });
});

it('distinguishes incomplete output from abstention and schema errors', async () => {
  const ai = {
    ...model(),
    collectText: async () => ({
      content: '',
      finishReason: 'length',
      diagnostic: undefined,
    }),
  };
  expect(await proposeFormula(ai, brief)).toMatchObject({ reason: expect.stringContaining('token limit') });
  expect(await proposeFormula(model({ kind: 'unavailable', reason: 'Missing units' }), brief)).toMatchObject({
    reason: expect.stringContaining('Missing units'),
  });
  expect(await proposeFormula(model({}, {}), brief)).toMatchObject({
    reason: expect.stringContaining('kind'),
  });
});

it('leaves generation settings to the configured model and accepts a decline without coaching', async () => {
  const diagnostic = vi.fn();
  const collectText = vi.fn(async (_request: import('../ai/types.js').CompletionRequest) => ({
    content: JSON.stringify({ kind: 'unavailable', reason: 'Which distance?' }),
    finishReason: 'stop',
    diagnostic,
  }));
  const result = await proposeFormula({ ...model(), model: 'qwen-test', collectText }, brief);
  expect(result.kind).toBe('unavailable');
  expect(collectText).toHaveBeenCalledTimes(1);
  const [request] = collectText.mock.calls[0]!;
  expect(request).toEqual({
    model: 'qwen-test',
    messages: expect.any(Array),
    response_format: { type: 'json_object' },
  });
  expect(JSON.stringify(request.messages)).toContain(brief.description);
});

it('provides the worksheet unit vocabulary on both attempts and accepts a compound unit', async () => {
  const { formulaUnitSymbols, quantity } = await import('./Formula.js');
  const invalid = {
    ...draft,
    worksheet: {
      ...draft.worksheet,
      inputs: [{ name: 'speed', type: 'quantity', unit: 'count' }, draft.worksheet.inputs[1]],
    },
  };
  const ai = model(invalid, draft);
  expect((await proposeFormula(ai, brief)).kind).toBe('draft');
  expect(formulaUnitSymbols).toEqual(expect.arrayContaining(['cells', '1', 'mL', 'uL']));
  expect(formulaUnitSymbols).not.toContain('°C');
  for (const unit of formulaUnitSymbols) expect(quantity({ value: 1, unit }, unit).value).toBe(1);
  const calls = ai.client.complete.mock.calls.map((args) => JSON.stringify(args));
  expect(calls).toHaveLength(2);
  for (const call of calls) expect(call).toContain(formulaUnitSymbols.join(', '));
  expect(calls[1]).toContain('Unknown unit count.');
  expect(() => quantity({ value: 1, unit: 'dimensionless' }, 'cells')).toThrow('Unknown unit');
  expect(() => quantity({ value: 1, unit: '1' }, 'cells')).toThrow('Incompatible units');
});

it('drafts independent quantities even when a sibling cannot be determined', async () => {
  const ai = model({ kind: 'unavailable', reason: 'Missing context' }, draft);
  const requests = ['a', 'b'].map((id) => ({
    id,
    prompt: id,
    clarifyControl: { kind: 'quantity', unit: 'm', calculation: { target: id, step: { stepId: 's' } } },
  }));
  const result = { success: true, events: [], clarificationRequests: requests } as unknown as AgentResult;
  await draftStepFormula(
    { formulaModel: () => ai } as AppContext,
    {} as EditorContext,
    result,
    brief.description,
    new AbortController().signal,
    vi.fn(),
  );
  expect(requests[0]?.clarifyControl.calculation).toMatchObject({ proposal: { kind: 'unavailable' } });
  expect(requests[1]?.clarifyControl.calculation).toMatchObject({ proposal: { kind: 'draft' } });
  expect(ai.client.complete).toHaveBeenCalledTimes(2);
});
