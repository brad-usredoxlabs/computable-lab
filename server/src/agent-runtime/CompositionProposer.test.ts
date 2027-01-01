import { expect, it, vi } from 'vitest';
import { recordHarness } from '../contracts/recordHarness.js';
import { createCompositionProposer } from './CompositionProposer.js';
import type { CompletionRequest, InferenceClient, StreamChunk } from '../ai/types.js';

const proposal = { steps: [{ id: 'resolve', component: 'material-acquisition', requestId: 'actual-request' }] };
const input = {
  prompt: 'Resolve a material', components: { composition: { maxOutputTokens: null, plannerGuidance: 'Use supplied requests only.' } },
  candidates: [{ component: 'material-acquisition', requestId: 'actual-request', query: 'material', origin: {
    checkpoint: { checkpointId: 'SERVER-ONLY', endpoint: 'event-editor', threadId: 'thread' }, requestId: 'actual-request', doorId: 'native-door',
  } }],
};

function chunks(args = JSON.stringify(proposal), finish: 'tool_calls' | 'length' = 'tool_calls'): StreamChunk[] {
  return [
    { id: 'p1', choices: [{ index: 0, delta: { reasoning: 'Private reasoning must stay out of exports and retries.' }, finish_reason: null }] },
    { id: 'p1', choices: [{ index: 0, delta: { tool_calls: [{ id: 'call', type: 'function', function: { name: 'propose_journey', arguments: args.slice(0, 20) } }] }, finish_reason: null }] },
    { id: 'p1', choices: [{ index: 0, delta: { tool_calls: [{ id: 'call', type: 'function', function: { name: '', arguments: args.slice(20) } }] }, finish_reason: finish }] },
  ];
}
function clientFor(parts = chunks()) {
  const completeStream = vi.fn(async function* (_request: CompletionRequest) { yield* parts; });
  const client: InferenceClient = { completeStream, complete: vi.fn(), getModelOutputLimit: vi.fn().mockResolvedValue(393216) };
  return { client, completeStream };
}

it('streams one typed proposal, strips server-only origins, and keeps the reasoning channel private', async () => {
  const f = await recordHarness();
  try {
    const { client, completeStream } = clientFor();
    expect(await createCompositionProposer(f.ctx, client, 'test-model')(input)).toEqual(proposal);
    expect(client.complete).not.toHaveBeenCalled();
    const request = completeStream.mock.calls[0]![0];
    expect(request.tool_choice).toEqual({ type: 'function', function: { name: 'propose_journey' } });
    expect(JSON.parse(request.messages[1]!.content!.split('\n\n').at(-1)!).candidates).toEqual([{ component: 'material-acquisition', requestId: 'actual-request', query: 'material' }]);
    expect(JSON.stringify(request)).not.toContain('Private reasoning');
  } finally { await f.close(); }
});

it('uses the advertised model allowance with no 16K or 64K planner ceiling', async () => {
  const f = await recordHarness();
  try {
    const { client, completeStream } = clientFor();
    await createCompositionProposer(f.ctx, client, 'test-model')(input);
    expect(completeStream.mock.calls[0]![0].max_tokens).toBe(393216);
    expect(client.getModelOutputLimit).toHaveBeenCalledWith('test-model');
    for (const maxOutputTokens of [8192, 24576, 262144]) {
      await createCompositionProposer(f.ctx, client, 'test-model')({ ...input, components: { composition: { maxOutputTokens } } });
      expect(completeStream.mock.calls.at(-1)![0].max_tokens).toBe(maxOutputTokens);
    }
  } finally { await f.close(); }
});

it('leaves output limits to the provider when model metadata is unavailable', async () => {
  const f = await recordHarness();
  try {
    const { client, completeStream } = clientFor();
    delete client.getModelOutputLimit;
    await createCompositionProposer(f.ctx, client, 'local-model')(input);
    expect(completeStream.mock.calls[0]![0]).not.toHaveProperty('max_tokens');
    client.getModelOutputLimit = vi.fn().mockRejectedValue(new Error('catalogue unavailable'));
    await createCompositionProposer(f.ctx, client, 'local-model')(input);
    expect(completeStream.mock.calls[1]![0]).not.toHaveProperty('max_tokens');
  } finally { await f.close(); }
});

it('discards truncated JSON and automatically regenerates one complete proposal before returning', async () => {
  const f = await recordHarness();
  try {
    const { client, completeStream } = clientFor();
    completeStream.mockImplementationOnce(async function* () { yield* chunks('{"steps":[{"id":"partial', 'length'); });
    expect(await createCompositionProposer(f.ctx, client, 'test-model')(input)).toEqual(proposal);
    expect(completeStream).toHaveBeenCalledTimes(2);
    const retry = completeStream.mock.calls[1]![0];
    expect(retry.max_tokens).toBe(393216);
    expect(retry.messages.filter(m=>m.role==='system')).toHaveLength(1);
    expect(retry.messages[1]!.content).toContain('compact');
    expect(JSON.stringify(retry)).not.toContain('partial');
    expect(JSON.stringify(retry)).not.toContain('Private reasoning');
  } finally { await f.close(); }
});

it('reports the actual allowance only after automatic truncation recovery is exhausted', async () => {
  const f = await recordHarness();
  try {
    const { client, completeStream } = clientFor(chunks('{"steps":[', 'length'));
    await expect(createCompositionProposer(f.ctx, client, 'test-model')(input)).rejects.toThrow(/393216-token.*automatic retry/);
    expect(completeStream).toHaveBeenCalledTimes(2);
  } finally { await f.close(); }
});

it.each([
  ['malformed', chunks('{"steps":['), /malformed.*JSON/],
  ['invalid', chunks('{"steps":[]}'), /registered schema/],
  ['prose', [{ id: 'p', choices: [{ index: 0, delta: { content: 'Everything is saved.' }, finish_reason: 'stop' }] }], /typed.*proposal/],
  ['interrupted', chunks().map(chunk => ({ ...chunk, choices: chunk.choices.map(choice => ({ ...choice, finish_reason: null })) })), /stream ended/],
] as const)('reports a safe actionable reason for a %s response', async (_name, parts, expected) => {
  const f = await recordHarness();
  try {
    const { client, completeStream } = clientFor([...parts] as StreamChunk[]);
    await expect(createCompositionProposer(f.ctx, client, 'test-model')(input)).rejects.toThrow(expected);
    expect(completeStream).toHaveBeenCalledTimes(1);
  } finally { await f.close(); }
});

it('does not put private upstream errors into exported diagnostics', async () => {
  const f = await recordHarness();
  try {
    const { client, completeStream } = clientFor();
    completeStream.mockImplementation(async function* () { throw new Error('token=private-provider-secret'); });
    await expect(createCompositionProposer(f.ctx, client, 'test-model')(input)).rejects.toThrow('The journey planner could not complete its inference request.');
  } finally { await f.close(); }
});
