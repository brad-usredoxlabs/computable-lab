/**
 * Re-point a run's local-protocol attachment at a forked bound version.
 *
 * The re-point is an optimistic-concurrency PUT: any repository head movement
 * between reading the run record and committing the write rolls it back with
 * a conflict — and the realization's own deck/fork commits land in exactly
 * that window (the check-2-2 race left Run 1 attached to the pre-fork method
 * behind a manual-retry banner). The refs can be rebuilt from a FRESH read of
 * the run, so a transient conflict self-heals: re-read and retry, bounded.
 * Only a persisting failure is surfaced to the caller, whose visible Retry
 * re-issues this same re-point (never a mere refetch).
 */
import { protocolRefsOf } from '../../../run/runProtocolRefs'

export interface RepointApi {
  getRecord(id: string): Promise<unknown>
  updateRecord(id: string, payload: Record<string, unknown>): Promise<unknown>
}

export interface ForkedLocalMethod {
  id: string
  revisionRef?: unknown
}

/**
 * Point the run's local-protocol ref at `forked`, committing through
 * `api.updateRecord`. Returns the committed run payload, or null when the
 * record is not a run (nothing to re-point). Throws the last error when every
 * attempt fails, so the caller owns the visible failure.
 */
export async function repointRunAttachment(
  api: RepointApi,
  runId: string,
  localProtocolId: string,
  forked: ForkedLocalMethod,
  maxAttempts = 2,
): Promise<Record<string, unknown> | null> {
  let lastError: unknown
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    // Re-read EVERY attempt: a retried write must carry the fresh head's
    // payload, not the snapshot the conflicting attempt planned against.
    const runEnv = await api.getRecord(runId)
    const rp = ((runEnv as { payload?: Record<string, unknown> } | null)?.payload ?? runEnv) as Record<string, unknown> | null
    if (!rp || rp.kind !== 'run') return null
    const refs = protocolRefsOf(rp).map(ref =>
      ref.id === localProtocolId
        ? {
            kind: 'record',
            type: 'local-protocol',
            id: forked.id,
            ...(ref.label !== undefined ? { label: ref.label } : {}),
            ...(forked.revisionRef !== undefined ? { revisionRef: forked.revisionRef } : {}),
          }
        : ref,
    )
    try {
      const committed = await api.updateRecord(runId, { ...rp, localProtocolRefs: refs, updatedAt: new Date().toISOString() })
      return ((committed as { payload?: Record<string, unknown> } | null)?.payload ?? committed) as Record<string, unknown>
    } catch (err) {
      lastError = err
    }
  }
  throw lastError
}