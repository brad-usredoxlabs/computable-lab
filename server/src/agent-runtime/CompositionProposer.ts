import type { AppContext } from '../server.js';
import type { CompletionRequest, InferenceClient, ToolCall } from '../ai/types.js';
import { object } from '../revisions/RecordRevisionService.js';
import { COMPOSITION_SCHEMA, type CompositionProposer } from './compositionTypes.js';

/** Messages in this error are safe diagnostics; provider bodies can contain credentials. */
export class CompositionProposalError extends Error {}

/** Reassemble only tool output. Reasoning stays off the review/export channel.
 * Streaming uses the inference profile's idle timeout, so a healthy long
 * proposal is not killed by the blocking client's total request timeout. */
async function readProposal(client: InferenceClient, request: CompletionRequest) {
  const calls = new Map<number, ToolCall>();
  let finishReason: string | null = null;
  for await (const chunk of client.completeStream(request)) {
    for (const choice of chunk.choices ?? []) {
      if (choice.index !== 0) continue;
      if (choice.finish_reason) finishReason = choice.finish_reason;
      for (const [position, delta] of (choice.delta.tool_calls ?? []).entries()) {
        const index = (delta as ToolCall & { index?: number }).index ?? position;
        const call = calls.get(index) ?? { id: '', type: 'function', function: { name: '', arguments: '' } };
        if (delta.id) call.id = delta.id;
        if (delta.function?.name) call.function.name += delta.function.name;
        if (delta.function?.arguments) call.function.arguments += delta.function.arguments;
        calls.set(index, call);
      }
    }
  }
  return { calls: [...calls.values()], finishReason };
}

/** Planning has no native tool handlers. A truncated attempt is discarded and
 * regenerated once; only a finished, schema-valid proposal reaches review. */
export function createCompositionProposer(ctx: Pick<AppContext, 'validator'>, client: InferenceClient, model: string): CompositionProposer {
  return async input => {
    const schema = object(ctx.validator.getSchema(COMPOSITION_SCHEMA)?.schema), definitions = object(schema.$defs);
    const parameters = { type: schema.type, additionalProperties: schema.additionalProperties, required: schema.required, properties: schema.properties, $defs: { id: definitions.id } };
    const configuration = object(object(input.components).composition), guidance = configuration.plannerGuidance;
    const configuredLimit = configuration.maxOutputTokens;
    const budgetSchema = 'https://computable-lab.com/schema/computable-lab/workflow/agent-interaction-adapters.schema.yaml#/properties/discovery/properties/composition/properties/maxOutputTokens';
    if (!ctx.validator.validate(configuredLimit, budgetSchema).valid)
      throw new CompositionProposalError('The journey planner output budget is missing or invalid in its component configuration.');
    const modelLimit = await client.getModelOutputLimit?.(model).catch(() => undefined);
    const maxOutputTokens = typeof configuredLimit === 'number'
      ? Math.min(configuredLimit, modelLimit ?? configuredLimit) : modelLimit;
    const proposalInput = { ...input, candidates: input.candidates.map(({ origin: _origin, ...candidate }) => candidate) };
    const request: CompletionRequest = {
      model, temperature: 0,
      ...(maxOutputTokens !== undefined ? { max_tokens: maxOutputTokens } : {}),
      messages: [
        { role: 'system', content: String(guidance ?? 'Use only the supplied registered component contracts and request identities. Propose steps; never claim execution.') },
        { role: 'user', content: JSON.stringify(proposalInput) },
      ],
      tools: [{ type: 'function', function: { name: 'propose_journey', description: 'Propose a bounded composition for compiler validation. Does not invoke or save anything.', parameters } }],
      tool_choice: { type: 'function', function: { name: 'propose_journey' } },
    };
    for (const attempt of [0, 1]) {
      let result: Awaited<ReturnType<typeof readProposal>>;
      try { result = await readProposal(client, request); }
      catch { throw new CompositionProposalError('The journey planner could not complete its inference request.'); }
      if (result.finishReason === 'length') {
        if (attempt === 1) throw new CompositionProposalError(`The journey planner reached ${maxOutputTokens === undefined ? 'the provider output limit' : `its ${maxOutputTokens}-token output allowance`} after an automatic retry; no complete proposal was returned.`);
        // Never feed partial JSON or private reasoning back into the model.
        request.messages = [{ role: 'system', content: 'A previous planning attempt exhausted its output allowance. Return a compact, complete propose_journey tool call covering the supplied requests.' }, ...request.messages];
        continue;
      }
      if (!result.finishReason) throw new CompositionProposalError('The journey planner stream ended before its proposal was complete.');
      if (result.calls.length !== 1 || result.calls[0]?.function.name !== 'propose_journey')
        throw new CompositionProposalError('The model did not return one typed journey proposal.');
      let proposal: unknown;
      try { proposal = JSON.parse(result.calls[0].function.arguments); }
      catch { throw new CompositionProposalError('The journey planner returned malformed proposal JSON.'); }
      if (!ctx.validator.validate(proposal, COMPOSITION_SCHEMA).valid)
        throw new CompositionProposalError('The typed journey proposal does not match the registered schema.');
      return proposal;
    }
    throw new CompositionProposalError('The journey planner did not return a complete proposal.');
  };
}
