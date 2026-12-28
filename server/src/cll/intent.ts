import type { ToolDefinition } from '../ai/types.js';

// Shared by the warm prefix and live draft request. No extra inference or tool round trip.
export function withCllProposal(terminal: ToolDefinition): ToolDefinition {
  const tool = structuredClone(terminal);
  const fields = tool.function.parameters.properties as Record<string, unknown>;
  const intent = fields.intent as { enum: string[] };
  intent.enum.push('cll_proposal');
  fields.cll = {
    type: 'string',
    maxLength: 65536,
    description:
      'cll_proposal only. For a conceptual design with unknowns. This produces a design review only. One CLL statement: DESIGN name USING operation FROM expression ON expression WITH field = expression, field = expression; Omit unused clauses. Use ?slot for unknowns and double quotes for text. For explicit registration only: INSERT INTO type (fields) VALUES (values); No execution or approval.',
  };
  return tool;
}

export function offersCll(tools: ToolDefinition[]) {
  return tools.some(
    (t) =>
      t.function.name === 'agent_intent' &&
      (
        t.function.parameters.properties as { intent?: { enum?: string[] } } | undefined
      )?.intent?.enum?.includes('cll_proposal'),
  );
}

// A project design has no execution authority. Keep the accepted deck and
// scientist facts, excluding previous output contracts and unrelated examples.
export function designTool(terminal: ToolDefinition) {
  const tool = offersCll([terminal]) ? structuredClone(terminal) : withCllProposal(terminal);
  const fields = tool.function.parameters.properties as Record<string, unknown>;
  const intents = (fields.intent as { enum: string[] }).enum.filter((id) =>
    ['discover', 'cll_proposal', 'answer', 'workspace_action', 'deck_layout'].includes(id),
  );
  fields.intent = { type: 'string', enum: intents };
  for (const key of Object.keys(fields)) {
    if (!['intent', 'discovery', 'cll', 'text', 'intendedUse', 'action', 'platformId', 'variantId'].includes(key))
      delete fields[key];
  }
  delete tool.function.parameters.oneOf;
  tool.function.description =
    'Use cll_proposal for scientific designs, answer for discussion, workspace_action for navigation or deck_layout to change the deck.';
  return tool;
}
