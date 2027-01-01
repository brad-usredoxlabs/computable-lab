import { z } from 'zod'
import type { InteractionAdapter } from './InteractionAdapters.js'
import { nativeOperationDispatch } from './NativeProposal.js'

const id = z.string().regex(/^[A-Za-z0-9_-]{1,160}$/)
export const draftRequest = z.strictObject({
  conversationId: id,
  taskId: id,
  actionId: id,
  document: z.strictObject({ recordId: id, version: id, evidence: id.optional() }).optional(),
  mode: z.enum(['describe', 'inspect', 'validate', 'apply']),
  basis: z.string().max(128).optional(),
  operation: id.optional(),
  input: z.record(z.string(), z.unknown()).optional(),
})
export type DraftRequest = z.infer<typeof draftRequest>

// Explicit opt-in. Some user-request operations can freeze, cancel, or submit work.
export function draftEdits(spec: InteractionAdapter) {
  return (spec.discovery?.operations ?? []).filter(
    (op) =>
      op.draftEdit === true &&
      spec.discovery?.nativeProposal?.operations.includes(op.id) &&
      op.payloadSchema &&
      op.acceptance === 'user-request' &&
      op.effects.length &&
      op.effects.every((e) => e === 'workflow_state_change') &&
      op.consequences?.length &&
      op.consequences.every((c) => c === 'working-state') &&
      nativeOperationDispatch(spec, op) === 'performOperation',
  )
}
