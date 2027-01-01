import { z } from 'zod';

const container = z.object({
  name: z.string().max(256),
  rows: z.number().int().min(1).max(32),
  columns: z.number().int().min(1).max(48),
  contents: z.array(z.string().max(256)).max(64),
  focused: z.boolean(),
  selection: z.array(z.string().regex(/^[A-Z]{1,2}[1-9]\d?$/)).max(1536),
});
const observation = z.object({
  messageId: z.string(),
  step: z.number().int().positive().optional(),
  containers: z.array(container).max(64),
});

// This is browser view state only. No references, events or permissions
// are accepted from the viewer. Ignore stale or oversized observations.
export function draftDeckObservation(raw: unknown, priorMessageId: string) {
  const parsed = observation.safeParse(raw);
  if (!parsed.success || parsed.data.messageId !== priorMessageId) return;
  const {step, containers} = parsed.data;
  const text = JSON.stringify({step, containers});
  return text.length <= 16000 ? text : undefined;
}
