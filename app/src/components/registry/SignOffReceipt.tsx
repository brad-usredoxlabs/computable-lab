/**
 * QMS-6 — SignOffReceipt: read-only sign-off evidence for one record
 * (delta R6/D7).
 *
 * Classification contract: a signature is an APPLIED approval ONLY if its id
 * appears in the `data.signatureRefs` of one of the record's
 * `lifecycle_transition` audit events. A minted signature with no matching
 * transition event is an ORPHAN — never an approval. Signatures without a
 * verifiable snapshot (no subject.revisionRef.id / subject.contentHash) are
 * historical evidence only and cannot authorize new transitions.
 *
 * Read surface (client.ts is NOT ours to extend):
 *   apiClient.listRecordsByKind('signature', N)      — client.ts:2069 (GET /records?kind=…)
 *   apiClient.listRecordsByKind('audit-event', N)    — same
 * filtered client-side: SIG.subject.recordId === recordId,
 * EVT.subjectId === recordId && EVT.action === 'lifecycle_transition'.
 *
 * QMS-6A (delta D9, gap (e)) — minimal revision visibility: a compact readout
 * "N revisions · newest REV-x" from the EXISTING apiClient.listRecordRevisions
 * (client.ts:2325 → GET /records/:id/revisions → { records: RecordEnvelope[] },
 * payload.kind 'record-revision', recordId REV-<32 uppercase hex>,
 * RecordRevisionService.ts:65). The 0-revision (and fetch-failure) case renders
 * NOTHING — never "0 revisions · newest —". Newest = max payload.createdAt, not
 * store listing order. Shares the receipt's refreshKey cadence.
 */

import { useCallback, useEffect, useState } from 'react'
import { apiClient } from '../../shared/api/client'

interface SignOffReceiptProps {
  recordId: string
  /** Bump to refetch after a transition attempt (sign-ok/PUT-fail split). */
  refreshKey?: number
}

interface ReceiptRow {
  signatureId: string
  signedBy: string
  action: string
  /** Human-readable meaning stamped into the SIG record at mint time from the
   *  lifecycle YAML `meaningStatement` (21 CFR 11.50). Absent on legacy
   *  signatures — the raw action code is shown instead; never a TS label map. */
  meaningStatement?: string
  signedAt?: string
  targetState?: string
  revisionId?: string
  contentHash?: string
  status: 'applied' | 'orphan'
  viaEvent?: string
}

const LIST_LIMIT = 200

interface RevisionSummary {
  count: number
  newestId: string
}

export function SignOffReceipt({ recordId, refreshKey = 0 }: SignOffReceiptProps) {
  const [rows, setRows] = useState<ReceiptRow[]>([])
  const [revisions, setRevisions] = useState<RevisionSummary | null>(null)
  const [loaded, setLoaded] = useState(false)

  const load = useCallback(async () => {
    try {
      const [sigs, events, revs] = await Promise.all([
        apiClient.listRecordsByKind('signature', LIST_LIMIT),
        apiClient.listRecordsByKind('audit-event', LIST_LIMIT),
        // Gap (e) / delta D9: minimal revision visibility via the EXISTING
        // client method. A failure here is honest-abstention, not a receipt
        // failure — it degrades to null below.
        apiClient.listRecordRevisions(recordId).catch(() => null),
      ])

      // Applied = referenced by a lifecycle_transition event for THIS record.
      const appliedRefs = new Map<string, string | undefined>() // signatureRef -> transition target state
      for (const evt of events.records) {
        const p = evt.payload as Record<string, unknown>
        if (p.subjectId !== recordId || p.action !== 'lifecycle_transition') continue
        const refs = (p.data as { signatureRefs?: unknown } | undefined)?.signatureRefs
        if (Array.isArray(refs)) {
          const to = (p.data as { to?: unknown } | undefined)?.to
          for (const ref of refs) {
            if (typeof ref === 'string') appliedRefs.set(ref, typeof to === 'string' ? to : undefined)
          }
        }
      }

      const mine: ReceiptRow[] = []
      for (const sig of sigs.records) {
        const p = sig.payload as Record<string, unknown>
        const subject = (p.subject ?? {}) as Record<string, unknown>
        if (subject.recordId !== recordId) continue
        const revisionRef = (subject.revisionRef ?? {}) as { id?: unknown }
        mine.push({
          signatureId: sig.recordId,
          signedBy: typeof p.signedBy === 'string' ? p.signedBy : 'unknown',
          action: typeof p.action === 'string' ? p.action : 'unknown',
          meaningStatement:
            typeof (p.meaning as { statement?: unknown } | undefined)?.statement === 'string'
              ? ((p.meaning as { statement: string }).statement)
              : undefined,
          signedAt: typeof p.signedAt === 'string' ? p.signedAt : undefined,
          targetState: typeof subject.targetState === 'string' ? subject.targetState : undefined,
          revisionId: typeof revisionRef.id === 'string' ? revisionRef.id : undefined,
          contentHash: typeof subject.contentHash === 'string' ? subject.contentHash : undefined,
          status: appliedRefs.has(sig.recordId) ? 'applied' : 'orphan',
          viaEvent: appliedRefs.get(sig.recordId),
        })
      }
      setRows(mine)

      // Revision summary: count + newest by createdAt (server list order is
      // store order, not chronological — RecordRevisionService.list). 0 or
      // unavailable → null (render nothing, never "0 revisions · newest —").
      if (revs) {
        const list = revs.records
        if (list.length === 0) {
          setRevisions(null)
        } else {
          const newest = list.reduce((a, b) => {
            const ta = (a.payload as { createdAt?: unknown }).createdAt
            const tb = (b.payload as { createdAt?: unknown }).createdAt
            return typeof tb === 'string' && (typeof ta !== 'string' || tb > ta) ? b : a
          })
          setRevisions({ count: list.length, newestId: newest.recordId })
        }
      } else {
        setRevisions(null)
      }
    } catch {
      setRows([])
      setRevisions(null)
    } finally {
      setLoaded(true)
    }
  }, [recordId])

  useEffect(() => {
    setLoaded(false)
    void load()
  }, [load, refreshKey])

  if (!loaded) return null

  const readout = revisions ? (
    <div data-testid="revision-readout" className="mt-1 text-xs text-gray-500">
      {revisions.count} revision{revisions.count === 1 ? '' : 's'} · newest{' '}
      <span title={revisions.newestId}>{revisions.newestId.slice(0, 12)}</span>
    </div>
  ) : null

  if (rows.length === 0) {
    return (
      <>
        <div data-testid="sign-off-receipt" className="text-xs text-gray-500">
          No signatures on record for this document.
        </div>
        {readout}
      </>
    )
  }

  return (
    <>
      <div data-testid="sign-off-receipt" className="text-xs text-gray-600">
      <div className="font-medium text-gray-700">Sign-off receipt</div>
      <ul className="mt-1 space-y-1">
        {rows.map(r => (
          <li key={r.signatureId} className="rounded border border-gray-200 bg-white px-2 py-1">
            <span className={r.status === 'applied' ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
              {r.status === 'applied' ? `Applied → ${r.viaEvent ?? 'effective'}` : 'Orphan (minted, not an approval)'}
            </span>
            <span className="ml-2 text-gray-500">
              {r.signatureId} · {r.signedBy} · {r.meaningStatement ?? r.action}
              {r.targetState ? ` · → ${r.targetState}` : ''}
            </span>
            {r.signedAt && (
              <div className="mt-1 text-gray-400">
                {new Date(r.signedAt).toLocaleString()}
              </div>
            )}
            {r.revisionId || r.contentHash ? (
              <span className="ml-2 text-gray-400" title="Snapshot bound at signing">
                {r.revisionId ? `snapshot ${r.revisionId}` : ''}
                {r.contentHash ? ` ${r.contentHash.slice(0, 12)}` : ''}
              </span>
            ) : (
              <span className="ml-2 text-red-500">historical evidence only — does not authorize</span>
            )}
          </li>
        ))}
      </ul>
      </div>
      {readout}
    </>
  )
}
