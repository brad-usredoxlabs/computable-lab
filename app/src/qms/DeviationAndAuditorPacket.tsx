/**
 * DeviationAndAuditorPacket — Controls & QMS Plan 5 UI surface.
 *
 * Two read-mostly components:
 *
 * - `DeviationDraftPanel`: the review card for an evidence-pinned DEV-* draft.
 *   The draft is COMPILED server-side (pure preview, zero writes) from a
 *   failed control (EVD-* with assessment `refutes`); this card shows the
 *   deterministic draftId, the explicit gaps (never invented), and the
 *   human-judgment fields a reviewer may edit (summary, disposition,
 *   suspected cause, explicit context resolution). Accept is an explicit
 *   human action that writes through the ordinary governed store path; it
 *   re-sends the SAME requestId the preview used so the card's draftId is the
 *   accepted record's id. Reject has no endpoint — it writes nothing; the card
 *   records the decision locally and removes Accept (plan M3.1:
 *   Accept / Edit / Reject).
 *
 * - `AuditorPacketExport`: the read-only one-click export. GET
 *   /runs/:id/auditor-packet?format=yaml|markdown renders the packet; this
 *   component never POSTs and never writes — it downloads (or previews) the
 *   rendered text exactly as the server rendered it.
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import { apiClient, type DeviationDraftProposalApi } from '../shared/api/client'

const DISPOSITIONS = ['investigate', 'repeat-run', 'invalidate-result', 'accept-with-justification'] as const

function newRequestId(): string {
  // The requestId folds into the deterministic DEV- id and must be identical
  // between preview and accept — generated once when the card opens.
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

// ---------------------------------------------------------------------------
// Deviation draft review card
// ---------------------------------------------------------------------------

export interface DeviationDraftPanelProps {
  /** The failed control (EVD-* with assessment `refutes`) the draft stands on. */
  evidenceId: string
  /** Optional run scope / explicit run linkage. */
  runId?: string
}

export function DeviationDraftPanel({ evidenceId, runId }: DeviationDraftPanelProps) {
  const requestId = useRef(newRequestId()).current
  const [proposal, setProposal] = useState<DeviationDraftProposalApi | null>(null)
  const [gated, setGated] = useState(false)
  const [gateReason, setGateReason] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  // Review-card edits (human-judgment fields only — pins are not editable).
  const [summary, setSummary] = useState('')
  const [disposition, setDisposition] = useState<string>('')
  const [suspectedCause, setSuspectedCause] = useState('')
  const [contextRefId, setContextRefId] = useState('')

  const [accepting, setAccepting] = useState(false)
  const [acceptError, setAcceptError] = useState<string | null>(null)
  const [accepted, setAccepted] = useState<{ deviationId: string; created: boolean } | null>(null)
  // Reject is a HUMAN DECISION, not a record: no endpoint, no write of any
  // kind (plan M1 §2 / M3.1). The card only records the decision locally so
  // the reviewer's intent is visible and Accept can no longer fire by accident.
  const [rejected, setRejected] = useState(false)

  useEffect(() => {
    let cancelled = false
    async function load() {
      setLoading(true)
      setLoadError(null)
      try {
        const preview = await apiClient.previewDeviationDraft({ evidenceId, runId, requestId })
        if (cancelled) return
        setGated(preview.gated)
        setGateReason(preview.gateReason ?? null)
        const first = preview.proposals.find(p => p.sourceRecordId === evidenceId) ?? preview.proposals[0] ?? null
        setProposal(first)
        if (first) {
          const payload = first.payload as Record<string, unknown>
          setSummary(typeof payload.summary === 'string' ? payload.summary : '')
          setDisposition(typeof payload.disposition === 'string' ? payload.disposition : '')
          setSuspectedCause(typeof payload.suspectedCause === 'string' ? payload.suspectedCause : '')
        }
      } catch (err) {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : 'Preview failed.')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => { cancelled = true }
  }, [evidenceId, runId, requestId])

  // An unready draft may still be accepted when the human supplies the missing
  // context explicitly (edits.contextRef resolves GAP_NO_CONTEXT server-side).
  const contextEditSupplied = contextRefId.trim().length > 0
  const canAccept = !!proposal && !gated && !accepted && (proposal.ready || contextEditSupplied)

  const accept = async () => {
    if (!proposal || !canAccept || accepting) return
    setAccepting(true)
    setAcceptError(null)
    try {
      const edits: Record<string, unknown> = {}
      if (summary !== (proposal.payload as Record<string, unknown>).summary) edits.summary = summary
      if (disposition && disposition !== (proposal.payload as Record<string, unknown>).disposition) edits.disposition = disposition
      if (suspectedCause) edits.suspectedCause = suspectedCause
      if (contextEditSupplied) edits.contextRef = { kind: 'record', id: contextRefId.trim(), type: 'context' }
      const result = await apiClient.acceptDeviationDraft({
        evidenceId,
        runId,
        requestId,
        sourceVersions: proposal.sourceVersions,
        ...(Object.keys(edits).length ? { edits } : {}),
      })
      setAccepted({ deviationId: result.deviationId, created: result.created })
    } catch (err) {
      setAcceptError(err instanceof Error ? err.message : 'Accept failed.')
    } finally {
      setAccepting(false)
    }
  }

  if (loading) {
    return (
      <div data-testid="deviation-draft-panel" className="rounded border border-gray-200 bg-white p-3">
        <div className="font-medium text-gray-700">Deviation draft</div>
        <div className="mt-1 text-xs text-gray-500">Compiling evidence-pinned draft…</div>
      </div>
    )
  }

  if (loadError) {
    return (
      <div data-testid="deviation-draft-panel" className="rounded border border-gray-200 bg-white p-3">
        <div className="font-medium text-gray-700">Deviation draft</div>
        <div data-testid="deviation-draft-error" className="mt-1 text-xs text-red-600">{loadError}</div>
      </div>
    )
  }

  if (gated) {
    return (
      <div data-testid="deviation-draft-panel" className="rounded border border-gray-200 bg-white p-3">
        <div className="font-medium text-gray-700">Deviation draft</div>
        <div data-testid="deviation-draft-gated" className="mt-1 text-xs text-amber-700">
          Deviation drafting is not offered under the active policy bundle.
          {gateReason ? ` (${gateReason})` : ''}
        </div>
      </div>
    )
  }

  if (!proposal) {
    return (
      <div data-testid="deviation-draft-panel" className="rounded border border-gray-200 bg-white p-3">
        <div className="font-medium text-gray-700">Deviation draft</div>
        <div className="mt-1 text-xs text-gray-500">No draftable proposal for this record.</div>
      </div>
    )
  }

  return (
    <div data-testid="deviation-draft-panel" className="rounded border border-gray-200 bg-white p-3">
      <div className="flex items-center justify-between">
        <div className="font-medium text-gray-700">Deviation draft</div>
        <span
          data-testid="deviation-draft-ready"
          className={proposal.ready ? 'text-xs font-medium text-emerald-700' : 'text-xs font-medium text-amber-700'}
        >
          {proposal.ready ? 'ready' : 'incomplete — gaps unresolved'}
        </span>
      </div>
      <div className="mt-1 text-xs text-gray-600">
        Draft <span data-testid="deviation-draft-id" className="font-mono font-medium">{proposal.draftId}</span>
        {' '}from {proposal.sourceKind} <span className="font-mono">{proposal.sourceRecordId}</span>
      </div>

      {/* Gaps stay gaps (§6.2) — rendered verbatim, never invented away. */}
      {proposal.gaps.length > 0 && (
        <div data-testid="deviation-draft-gaps" className="mt-2 rounded border border-amber-200 bg-amber-50 p-2">
          <div className="text-xs font-medium text-amber-800">Unresolved facts (gaps):</div>
          <ul className="mt-1 list-disc pl-4 text-xs text-amber-800">
            {proposal.gaps.map(gap => <li key={gap}>{gap}</li>)}
          </ul>
        </div>
      )}

      {accepted ? (
        <div data-testid="deviation-draft-accepted" className="mt-2 rounded border border-emerald-200 bg-emerald-50 p-2 text-xs text-emerald-800">
          Deviation <span className="font-mono font-medium">{accepted.deviationId}</span>{' '}
          {accepted.created ? 'accepted and written.' : 'already existed (idempotent).'}
        </div>
      ) : rejected ? (
        <div data-testid="deviation-draft-rejected" className="mt-2 rounded border border-gray-300 bg-gray-50 p-2 text-xs text-gray-700">
          Draft rejected — <span className="font-medium">nothing was written</span>. Reject has no endpoint by
          design: a rejection is a human decision, not a record.
        </div>
      ) : (
        <div className="mt-3 space-y-2">
          <label className="block text-xs text-gray-600">
            Summary
            <input
              data-testid="deviation-edit-summary"
              className="mt-1 w-full rounded border border-gray-300 px-2 py-1 text-xs"
              value={summary}
              onChange={e => setSummary(e.target.value)}
            />
          </label>
          <label className="block text-xs text-gray-600">
            Disposition (human chooses; the draft default is not a decision)
            <select
              data-testid="deviation-edit-disposition"
              className="mt-1 w-full rounded border border-gray-300 px-2 py-1 text-xs"
              value={disposition}
              onChange={e => setDisposition(e.target.value)}
            >
              {DISPOSITIONS.map(d => <option key={d} value={d}>{d}</option>)}
            </select>
          </label>
          <label className="block text-xs text-gray-600">
            Suspected cause (human hypothesis — never fabricated)
            <input
              data-testid="deviation-edit-cause"
              className="mt-1 w-full rounded border border-gray-300 px-2 py-1 text-xs"
              value={suspectedCause}
              onChange={e => setSuspectedCause(e.target.value)}
            />
          </label>
          {!proposal.ready && (
            <label className="block text-xs text-gray-600">
              Explicit context resolution (required to accept an incomplete draft)
              <input
                data-testid="deviation-edit-context"
                className="mt-1 w-full rounded border border-gray-300 px-2 py-1 text-xs"
                placeholder="CTX-…"
                value={contextRefId}
                onChange={e => setContextRefId(e.target.value)}
              />
            </label>
          )}
          {acceptError && (
            <div data-testid="deviation-accept-error" className="text-xs text-red-600">{acceptError}</div>
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="deviation-accept"
              disabled={!canAccept || accepting}
              className="rounded bg-blue-500 px-3 py-1 text-xs font-medium text-white hover:bg-blue-600 disabled:opacity-50"
              onClick={() => void accept()}
            >
              {accepting ? 'Accepting…' : 'Accept deviation'}
            </button>
            <button
              type="button"
              data-testid="deviation-reject"
              className="rounded border border-gray-300 px-3 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"
              onClick={() => setRejected(true)}
            >
              Reject draft
            </button>
          </div>
          {!proposal.ready && !contextEditSupplied && (
            <div className="text-xs text-gray-500">
              The draft has unresolved facts; accept is refused until a context is supplied.
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Auditor packet export (read-only, one click)
// ---------------------------------------------------------------------------

export interface AuditorPacketExportProps {
  runId: string
}

export function AuditorPacketExport({ runId }: AuditorPacketExportProps) {
  const [format, setFormat] = useState<'yaml' | 'markdown'>('yaml')
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const objectUrl = useRef<string | null>(null)

  // Revoke any object URL we minted when the component unmounts.
  useEffect(() => () => {
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current)
  }, [])

  const filename = useMemo(
    () => `auditor-packet-${runId}.${format === 'markdown' ? 'md' : 'yaml'}`,
    [runId, format],
  )

  const exportPacket = async () => {
    if (exporting) return
    setExporting(true)
    setExportError(null)
    try {
      // Read-only: a GET that renders the packet. No write surface exists.
      const text = await apiClient.getAuditorPacket(runId, format)
      setPreview(text)
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const blob = new Blob([text], { type: format === 'markdown' ? 'text/markdown' : 'application/yaml' })
        if (objectUrl.current) URL.revokeObjectURL(objectUrl.current)
        objectUrl.current = URL.createObjectURL(blob)
        const anchor = document.createElement('a')
        anchor.href = objectUrl.current
        anchor.download = filename
        document.body.appendChild(anchor)
        anchor.click()
        anchor.remove()
      }
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Export failed.')
    } finally {
      setExporting(false)
    }
  }

  return (
    <div data-testid="auditor-packet-export" className="rounded border border-gray-200 bg-white p-3">
      <div className="font-medium text-gray-700">Auditor packet</div>
      <div className="mt-1 text-xs text-gray-500">
        Read-only export of the run's complete evidence packet (YAML or Markdown). Nothing is written.
      </div>
      <div className="mt-2 flex items-center gap-2">
        <label className="flex items-center gap-1 text-xs text-gray-600">
          <input
            type="radio"
            data-testid="auditor-packet-format-yaml"
            checked={format === 'yaml'}
            onChange={() => setFormat('yaml')}
          />
          YAML
        </label>
        <label className="flex items-center gap-1 text-xs text-gray-600">
          <input
            type="radio"
            data-testid="auditor-packet-format-markdown"
            checked={format === 'markdown'}
            onChange={() => setFormat('markdown')}
          />
          Markdown
        </label>
        <button
          type="button"
          data-testid="auditor-packet-download"
          disabled={exporting}
          className="rounded bg-blue-500 px-3 py-1 text-xs font-medium text-white hover:bg-blue-600 disabled:opacity-50"
          onClick={() => void exportPacket()}
        >
          {exporting ? 'Exporting…' : 'Export auditor packet'}
        </button>
      </div>
      {exportError && (
        <div data-testid="auditor-packet-error" className="mt-2 text-xs text-red-600">{exportError}</div>
      )}
      {preview !== null && (
        <pre
          data-testid="auditor-packet-preview"
          className="mt-2 max-h-64 overflow-auto rounded border border-gray-200 bg-gray-50 p-2 text-[10px] leading-tight"
        >
          {preview}
        </pre>
      )}
    </div>
  )
}
