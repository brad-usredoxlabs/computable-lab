/**
 * PROTO-AI-8 — the client apply path for an accepted `protocol_edit` proposal.
 *
 * A validated proposal envelope (`schema/workflow/protocol-edit-op.schema.yaml`,
 * PROTO-AI-2) is turned into exactly the human editor's semantics: EVERY op
 * runs through the SAME gated functions the human editor uses
 * (`protocolStepEditing.ts` — kind-only/inherited + content-lock gates,
 * ≥1-step, executed-undeletable, anchor + duplicate-stepId, membership sync,
 * ordinal renumber 1..N). This module is NOT a second gate implementation — it
 * is the human gates, driven by data.
 *
 * `applyOps` is PURE: it takes the record payload and the op list, and returns
 * a NEW payload with the ops applied in listed order. A gate rejection throws
 * with the OP INDEX and the gate's own reason, and the caller writes NOTHING —
 * the whole record persists through ONE atomic `apiClient.updateRecord` under
 * the human lock (`expectedSha`), or not at all.
 *
 * Adjudications honoured here (declared in protocol-edit-op.schema.yaml):
 *  - step_insert's NEW stepId is MINTED by the applier, never proposed — in
 *    the human editor's exact shape: `step-` + 24 lowercase hex
 *    (ProtocolStepEditModal.tsx minting, legal under ^[a-z][a-z0-9-]*$).
 *  - Rich text: an op that changes `description` DERIVES a consistent
 *    `descriptionRichText` — never left contradicting the plain text. The
 *    derivation is the human editor's own plain fallback
 *    (plainTextDocument, ProtocolStepEditModal.tsx:20-28: paragraphs split on
 *    blank lines), so the modal's reload rule (`rich.plainText === text`
 *    honours the document, else re-derives) accepts it verbatim. A derived
 *    rich document carries no formatting marks; that is honest — the AI
 *    proposes plain text, and marks were never part of the proposal.
 *  - `settings` is ALWAYS the Setting[] ARRAY form (setting.schema.yaml): the
 *    op's array REPLACES the step's array wholesale, same as any listed field.
 *
 * D4 (binding): on a stale `expectedSha` the apply STOPS with
 * `Someone changed this protocol - reload and try again.` — never an automatic
 * re-read, re-propose, or retry.
 */

import { apiClient } from '../../../shared/api/client'
import { ApiError } from '../../../shared/api/errors'
import { primeContentLockedStates } from '../../../shared/records/contentLockedStatesCache'
import * as editing from './protocolStepEditing'
import {applyOps as applySharedOps,deepEqual,STALE_PROTOCOL_WRITE_MESSAGE,type ProtocolEditOp,type ApplyOpsOptions,type ApplyProtocolEditOutcome} from '../../../../../server/src/protocol/ProtocolEditCore'
export {STALE_PROTOCOL_WRITE_MESSAGE}
export type {ProtocolEditOp,ApplyOpsOptions,ApplyProtocolEditOutcome}
type Payload=Record<string,unknown>
export const applyOps=(payload:Payload,ops:ProtocolEditOp[],options:ApplyOpsOptions={})=>applySharedOps(payload,ops,{...options,editing})

/** The server's stale-`expectedSha` conflict shape: a 409 whose error text
 *  carries the store's SHA-mismatch report (RecordHandlers.ts maps
 *  `SHA mismatch` to 409). Anything else is an ordinary failed write. */
function isStaleShaConflict(error: unknown): boolean {
  return ApiError.isApiError(error) && error.status === 409 && /SHA mismatch/i.test(error.message)
}

/**
 * Apply an accepted proposal to a protocol record: fetch → apply PURE → ONE
 * atomic whole-record `updateRecord` under the human lock. Zero writes are
 * issued when any gate rejects (the throw names the op index), when the
 * proposal is a no-op against the current record (double-accept idempotence),
 * and after a stale-sha conflict (D4 — stop with the exact reload message;
 * never re-read, re-propose, or retry).
 */
export async function applyProtocolEdit(
  protocolId: string,
  ops: ProtocolEditOp[],
  options: ApplyOpsOptions = {},
): Promise<ApplyProtocolEditOutcome> {
  const record = await apiClient.getRecord(protocolId)
  const payload = record.payload as Payload
  // The rail's existing read position: the server stamps meta.contentSha (the
  // human lock token); kernel.ts's meta type predates it — read it structurally.
  const meta = record.meta as { contentSha?: string; commitSha?: string } | undefined
  const expectedSha = meta?.contentSha ?? meta?.commitSha
  if (!expectedSha) throw new Error('The protocol has no save token. Reload it before editing.')
  // Prime the content-lock cache so the fail-closed gate does not throw
  // 'Lock status ... unavailable' when applyOps checks editableProtocolSteps.
  if (typeof payload.lifecycleId === 'string') await primeContentLockedStates(payload.lifecycleId)
  const updated = applyOps(payload, ops, options)
  // Double-accept idempotence: an already-landed proposal is a no-op, never a
  // second mutation — nothing is written when the record already says this.
  if (deepEqual(payload, updated)) return { wrote: false, payload: updated }
  try {
    const result = await apiClient.updateRecord(protocolId, updated, { expectedSha })
    if (!result.record) throw new Error('The protocol could not be saved.')
    return { wrote: true, payload: updated }
  } catch (error) {
    // D4: a stale lock means a human moved first — STOP with the reload
    // message verbatim. No auto re-propose, no silent retry.
    if (isStaleShaConflict(error)) throw new Error(STALE_PROTOCOL_WRITE_MESSAGE)
    throw error
  }
}
