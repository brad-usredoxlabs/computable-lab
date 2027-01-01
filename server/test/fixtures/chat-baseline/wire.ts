import type { ChatMessage, ToolDefinition } from '../../../src/ai/types.js';

interface WireRequest {
  messages: ChatMessage[];
  tools?: ToolDefinition[];
  tool_choice?: unknown;
}

/** Count the normalized request at the HTTP boundary. Section token counts are
 * standalone tokenizer calls; only the provider can meter the templated total. */
export async function measureWire(serialized: string, tokenize: (text: string) => Promise<number>) {
  const wire = JSON.parse(serialized) as WireRequest;
  const parts = new Map<string, string[]>();
  const add = (name: string, value: string) => {
    const group = parts.get(name) ?? [];
    group.push(value);
    parts.set(name, group);
  };
  for (const [i, message] of wire.messages.entries()) {
    if (message.role === 'system' && typeof message.content === 'string') {
      // Catalogue grounding is a single serialized JSON line in both native
      // and generic prompts. Preserve all other content and real delimiters.
      let attachment = false;
      for (const line of message.content.split(/(?<=\n)/)) {
        if (line.startsWith('[Attached file: ')) attachment = true;
        if (line.trimEnd() === '---') attachment = false;
        let section = attachment ? 'attachment' : 'instructions';
        if (line.startsWith('{')) {
          try {
            if (Array.isArray(JSON.parse(line).components)) section = 'componentCatalogue';
          } catch {
            /* ordinary prompt text */
          }
        }
        add(section, line);
      }
    } else {
      const label =
        i === wire.messages.length - 1 && message.role === 'user' ? 'currentUser' : 'historyAndToolResults';
      add(label, typeof message.content === 'string' ? message.content : JSON.stringify(message.content));
      if (message.tool_calls) add('toolTranscript', JSON.stringify(message.tool_calls));
      if (message.tool_call_id) add('toolTranscript', message.tool_call_id);
    }
  }
  if (wire.tools) add('tools', JSON.stringify(wire.tools));
  if (wire.tool_choice !== undefined) add('toolChoice', JSON.stringify(wire.tool_choice));
  const sections: Record<string, { bytes: number; tokens: number }> = {};
  for (const [name, fragments] of parts) {
    const content = fragments.join('');
    sections[name] = { bytes: Buffer.byteLength(content), tokens: await tokenize(content) };
  }
  return {
    bytes: Buffer.byteLength(serialized),
    toolNames: wire.tools?.map((t) => t.function.name) ?? [],
    sections,
  };
}
