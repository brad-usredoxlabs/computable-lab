import type { AgentClarificationRequest, CompletionResponse } from './types.js';

export function openQuestions(questions: AgentClarificationRequest[]) {
  return questions.map((q) => ({
    prompt: q.prompt,
    field: q.unresolvedFact?.actionLocation,
    options: q.options?.slice(0, 10).map((o) => o.label),
    ...(q.clarifyControl?.kind === 'quantity' && q.clarifyControl.calculation
      ? { canDeferMeasurement: true }
      : {}),
  }));
}

// The compiler result stays authoritative. Only accept a complete prose response.
export function conversationalReply(choice?: CompletionResponse['choices'][number]) {
  if (!choice || choice.finish_reason === 'length') return;
  const calls = choice.message.tool_calls;
  let value: unknown = choice.message.content;
  if (calls?.length) {
    if (calls.length !== 1 || calls[0]!.function.name !== 'agent_intent') return;
    try {
      const args = JSON.parse(calls[0]!.function.arguments);
      if (args?.intent !== 'answer' || Object.keys(args).some(k => k !== 'intent' && k !== 'text')) return;
      value = args.text;
    } catch { return; }
  }
  if (typeof value !== 'string') return;
  const text = value.trim();
  if (text && !/^(?:[\[{]|`{3})|<think>/i.test(text)) return text;
  return undefined;
}
