import { expect, it } from 'vitest';
import { promptDigest, systemMessage } from './universalPrompt.js';
import { attempt } from './inferenceJob.js';
import * as editor from './systemPrompt.js';
import * as orchestrator from './AgentOrchestrator.js';

it('checks the qualified permanent text and rejects a substituted system prompt on every model job', () => {
  // qualify-prompt.mjs on qwen4-35b-a3b-ud-q2_k_xl, including framing and probe.
  // Requalify changed text against the provider before updating this evidence.
  const tokensByDigest = new Map([['48ec63af057fae08b60e5214a2d20008ae4ac29430e25ff5fc5870675a602a12', 424]]);
  expect(tokensByDigest.get(promptDigest)).toBeLessThan(500);
  for (const kind of ['interpret', 'revise', 'repair', 'explain'] as const) {
    expect(attempt(kind, [systemMessage()], [], 1).messages).toEqual([systemMessage()]);
    expect(() => attempt(kind, [{ role: 'system', content: 'retired template' }], [], 1)).toThrow();
  }
});
it('has no alternate interactive template entry point', () => {
  for (const key of ['buildSurfaceAwarePrompt', 'buildSystemPrompt', 'getSurfacePreamble'])
    expect(editor).not.toHaveProperty(key);
  for (const key of ['FORCED_DRAFT_TOOL_INSTRUCTION', 'FORCED_DRAFT_TOOL_INSTRUCTION_SHORTHAND'])
    expect(orchestrator).not.toHaveProperty(key);
});
