import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { recordHarness } from '../contracts/recordHarness.js';
import { candidate, pages } from './__fixtures__/sourceFamily.js';
import { extractSourceFamily } from './SourceFamilyExtractor.js';
import { schemaContext } from '../extract/prompts/schemaContext.js';
import type { InferenceClient } from '../ai/types.js';
let h: Awaited<ReturnType<typeof recordHarness>>;
beforeEach(async () => { h = await recordHarness(); });
afterEach(async () => h.close());
function setup(answers: Array<{ body: unknown; finish?: string }>) {
  const requests: unknown[] = [];
  const complete = vi.fn(); let index = 0;
  const client = { complete, async *completeStream(request: unknown) {
    requests.push(structuredClone(request));
    const answer = answers[Math.min(index++, answers.length - 1)]!;
    yield { choices: [{ delta: { reasoning: 'private model reasoning', content: 'private model reasoning' } }] };
    yield { choices: [{ delta: { content: JSON.stringify(answer.body) }, finish_reason: answer.finish ?? 'stop' }] };
  } } as unknown as InferenceClient;
  return { complete, requests, deps: { client, inference: { baseUrl: 'https://example.test', model: 'fixture-model', provider: 'openai-compatible' as const }, schemas: h.ctx.schemaRegistry, validate: h.ctx.validator.validate.bind(h.ctx.validator) } };
}
const source = { id: 'VPDF-TEST', title: 'Fixture source', fileName: 'source.txt', pages };
it('uses the registered schema graph and source pages, without confusing reasoning with JSON', async () => {
  const { deps, requests, complete } = setup([{ body: candidate }]);
  const result = await extractSourceFamily(deps, source);
  expect(result.steps).toHaveLength(4); expect(result.branchAxes).toHaveLength(2);
  expect(JSON.stringify(requests)).toContain('branchAxes'); expect(JSON.stringify(requests)).toContain('Adherent cells. Suspension cells.');
  expect(complete).not.toHaveBeenCalled();
});
it('corrects invalid model fields through Ajv feedback without weakening the source schema', async () => {
  const invalid = structuredClone(candidate) as unknown as Record<string, unknown>;
  invalid.inventedField = true;
  const { deps, requests } = setup([{ body: invalid }, { body: candidate }]);
  expect((await extractSourceFamily(deps, source)).steps).toHaveLength(4);
  expect(requests).toHaveLength(2);
  expect(JSON.stringify(requests[1])).toContain('inventedField');
});
it('refuses ungrounded source quotations after its declared bounded correction attempts', async () => {
  const invalid = structuredClone(candidate); invalid.steps[0]!.sourceText = 'An invented operation';
  const { deps, requests } = setup([{ body: invalid }]);
  await expect(extractSourceFamily(deps, source)).rejects.toThrow('not present');
  expect(requests).toHaveLength(3);
  expect(await h.ctx.store.list({ kind: 'vendor-protocol-candidate' })).toEqual([]);
});
it('does not salvage truncated model JSON as a source candidate', async () => {
  const { deps, requests } = setup([{ body: candidate, finish: 'length' }]);
  await expect(extractSourceFamily(deps, source)).rejects.toThrow('truncated');
  expect(requests).toHaveLength(1);
});
it('provides the native intent schema with material need objects and typed quantity dimensions', () => {
  const context = schemaContext(h.ctx.schemaRegistry, ['https://computable-lab.com/schema/computable-lab/protocol.schema.yaml#/$defs/IntentStep']);
  const rendered = JSON.stringify(context);
  expect(rendered).toContain('materialNeeds'); expect(rendered).toContain('dimension'); expect(rendered).toContain('vendor_default');
});
