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
      'cll_proposal only. Prefer for a design or plan with missing decisions. One CLL statement: DESIGN name USING operation FROM expression ON expression WITH field = expression, field = expression; Omit unused clauses. Use ?slot for unknowns and double quotes for text. For explicit registration only: INSERT INTO type (fields) VALUES (values); No execution or approval. Use event_shorthand for event previews.',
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
