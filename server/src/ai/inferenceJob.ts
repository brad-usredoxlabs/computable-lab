import type { AgentResult, ChatMessage, ToolDefinition } from './types.js';
import type { PromptPart } from './promptInspection.js';
import { systemMessage, promptVersion } from './universalPrompt.js';

export type JobBinding = {
  turn: string;
  revision: number;
  requestId: string;
  kind: 'interpret' | 'revise';
  original?: string;
  clarificationContext?: {asked:string;open:ReturnType<typeof import('./conversationalClarification.js').openQuestions>;draft?:string};
  statements?: Array<{sourceTurn:string; text:string}>;
  confirmed?: Array<{requestId:string; question:string; value:string; sourceTurn:string}>;
  draftTurn?: string;
  invalidateDraft?: boolean;
  held?: {yaml:string; questions:import('./types.js').AgentClarificationRequest[]};
  answers?: Array<{requestId:string; question:string; value:string}>;
};
export type JobKind = JobBinding['kind'] | 'clarify' | 'repair' | 'explain';

const outputs = {
  interpret: 'reply, discovery or proposal',
  revise: 'reply or revised proposal',
  repair: 'corrected proposal or blocker',
  explain: 'supported answer',
  clarify: 'grouped decisions',
} as const;

// A job never holds the last CompletionRequest. Only the caller's selected
// evidence can cross a boundary. Copies keep later tool reads off earlier frames.
export function attempt(kind: JobKind, messages: ChatMessage[], tools: ToolDefinition[], remaining: number) {
  if (!Object.hasOwn(outputs, kind) || !Number.isSafeInteger(remaining) || remaining < 1) throw new Error('Invalid inference job or exhausted budget.');
  if (kind === 'clarify') throw new Error('Use the deterministic clarification form.');
  if (messages[0]?.role !== 'system' || messages[0].content !== systemMessage().content || messages.slice(1).some(m=>m.role==='system'))
    throw new Error('Unexpected system instruction in job context.');
  return {
    kind, promptVersion, output: outputs[kind], remaining,
    capabilities: tools.map(t=>t.function.name),
    messages: [systemMessage(), ...structuredClone(messages.slice(1))],
  };
}

export function isolatedMessages(parts: PromptPart[]) {
  return [systemMessage(), {role:'user' as const, content:parts.map(p=>p.text).join('\n\n')}];
}

export function repairParts(request: string, facts: PromptPart[], diagnostic: string, rejected?: string): PromptPart[] {
  return [
    {source:'Active request', text:request},
    ...facts,
    ...(rejected ? [{source:'Rejected proposal', text:rejected}] : []),
    {source:'Current repair contract and diagnostics', text:diagnostic},
  ];
}

// Clarification is a deterministic handoff. No inference or tool execution.
export function clarify(result: AgentResult): AgentResult {
  const questions = result.clarificationRequests;
  if (!questions?.length) return result;
  const seen = new Set<string>();
  for (const q of questions) {
    if (!q.id?.trim() || !q.prompt?.trim() || seen.has(q.id))
      return {success:false,error:'Clarification requires a distinct field ID and question for each decision.'};
    seen.add(q.id);
  }
  return result;
}

export function restrictIntent(tools: ToolDefinition[], name: string, intent?: string) {
  const terminal = tools.find(t=>t.function.name===name);
  if (!terminal) throw new Error('Missing output capability for this job.');
  const tool = structuredClone(terminal);
  if (intent) {
    const params = tool.function.parameters;
    const fields = params.properties as Record<string,unknown>;
    const allowed = (fields?.intent as {enum?:string[]})?.enum;
    if (!allowed?.includes(intent)) throw new Error('Unavailable output contract for this job.');
    fields.intent = {enum:[intent]};
    const payload = new Map([
      ['cll_proposal', ['cll','intendedUse']],
      ['event_shorthand', ['shorthand','intendedUse','notes','clarificationRequests']],
      ['sequence_action', ['sequenceAction','notes','clarificationRequests']],
      ['component_transition', ['transition','text']],
    ]).get(intent);
    if (!payload) throw new Error('Unknown repair contract.');
    tool.function.description = 'Return one corrected ' + intent + ' proposal.';
    for (const key of Object.keys(fields)) {
      if (key!=='intent' && !payload.includes(key)) delete fields[key];
    }
    if (intent==='component_transition') delete params.oneOf;
  }
  return [tool];
}
