import { it, expect } from 'vitest';
import { TASK_SHORTHAND_INSTRUCTION } from './AgentOrchestrator.js';
import { AGENT_INTENT_TOOL_DEF } from './submitSuggestionTool.js';
import { permanentPrompt } from './universalPrompt.js';

it('keeps equipment in the scoped emission contract and out of the permanent prompt',()=>{
  expect(TASK_SHORTHAND_INSTRUCTION).toContain('equipmentRequirements');
  expect(JSON.stringify(AGENT_INTENT_TOOL_DEF.function.parameters)).toContain('equipmentRequirements');
  expect(permanentPrompt).not.toContain('equipmentRequirements');
});
