/**
 * EmpiricalCompetency — UI component for evidence-backed training records.
 *
 * Displays:
 * - qualificationBasis for a TRR record
 * - Linked evidence provenance (EVD-* records with assessment: supports)
 * - Ability to attach verified passing-control EVD-* records: a picker lists
 *   evidence records whose assessment is `supports` and which are not yet
 *   attached; attaching PUTs the record through the ordinary updateRecord
 *   path (the store remains the only writer authority — no side channel).
 *   Refuting/inconclusive evidence is never offered as attachable.
 */

import { useEffect, useState } from 'react'
import { apiClient } from '../shared/api/client'

interface EmpiricalCompetencyProps {
  recordId: string
  /** Bump to refetch after evidence attachment. */
  refreshKey?: number
}

interface EvidenceRef {
  id: string
  kind: string
  type: string
  assessment?: string
}

const EVIDENCE_LIST_LIMIT = 200

export function EmpiricalCompetency({ recordId, refreshKey = 0 }: EmpiricalCompetencyProps) {
  const [qualificationBasis, setQualificationBasis] = useState<string | null>(null)
  const [evidenceRefs, setEvidenceRefs] = useState<EvidenceRef[]>([])
  const [loaded, setLoaded] = useState(false)
  // Attach state: candidate EVD records (assessment: supports, not yet attached).
  const [candidates, setCandidates] = useState<EvidenceRef[]>([])
  const [pickerOpen, setPickerOpen] = useState(false)
  const [attaching, setAttaching] = useState(false)
  const [attachError, setAttachError] = useState<string | null>(null)
  // Bumped after a successful attach so the load effect refetches.
  const [localReloadKey, setLocalReloadKey] = useState(0)

  useEffect(() => {
    let cancelled = false

    async function load() {
    try {
      // Fetch the training record.
      const record = await apiClient.getRecord(recordId)
      if (cancelled) return

      const payload = record.payload as Record<string, unknown>
      setQualificationBasis(typeof payload.qualificationBasis === 'string' ? payload.qualificationBasis : null)

      // Fetch evidence refs and resolve their assessments.
      const refs = (payload.evidenceRefs as Array<{ id: string }> | undefined) ?? []
      const resolvedRefs: EvidenceRef[] = []

      for (const ref of refs) {
        try {
          const evdRecord = await apiClient.getRecord(ref.id)
          if (cancelled) return
          const evdPayload = evdRecord.payload as Record<string, unknown>
          resolvedRefs.push({
            id: ref.id,
            kind: typeof evdPayload.kind === 'string' ? evdPayload.kind : 'unknown',
            type: 'evidence',
            assessment: typeof evdPayload.assessment === 'string' ? evdPayload.assessment : undefined,
          })
        } catch {
          // Evidence record not found or inaccessible.
          resolvedRefs.push({
            id: ref.id,
            kind: 'unknown',
            type: 'evidence',
            assessment: undefined,
          })
        }
      }

      if (!cancelled) {
        setEvidenceRefs(resolvedRefs)
      }

      // Attach candidates: evidence records that SUPPORT and are not yet attached.
      // Only `supports` evidence is ever offered — refuting/inconclusive records
      // are not attachable as competency evidence.
      try {
        const { records } = await apiClient.listRecordsByKind('evidence', EVIDENCE_LIST_LIMIT)
        if (cancelled) return
        const attached = new Set(refs.map(r => r.id))
        setCandidates(
          records
            .map(ev => {
              const p = ev.payload as Record<string, unknown>
              return {
                id: ev.recordId,
                kind: typeof p.kind === 'string' ? p.kind : 'evidence',
                type: 'evidence',
                assessment: typeof p.assessment === 'string' ? p.assessment : undefined,
              }
            })
            .filter(ev => ev.assessment === 'supports' && !attached.has(ev.id)),
        )
      } catch {
        if (!cancelled) setCandidates([])
      }
    } catch {
      if (!cancelled) {
        setQualificationBasis(null)
        setEvidenceRefs([])
        setCandidates([])
      }
    } finally {
      if (!cancelled) setLoaded(true)
    }
    }

    void load()

    return () => {
      cancelled = true
    }
  }, [recordId, refreshKey, localReloadKey])

  const attach = async (candidateId: string) => {
    if (attaching) return
    setAttaching(true)
    setAttachError(null)
    try {
      // Re-read the CURRENT saved payload so the PUT never clobbers edits
      // made outside this component (store stays the single writer authority).
      const record = await apiClient.getRecord(recordId)
      const payload = record.payload as Record<string, unknown>
      const refs = Array.isArray(payload.evidenceRefs)
        ? (payload.evidenceRefs as Array<Record<string, unknown>>)
        : []
      const nextRefs = [
        ...refs,
        { kind: 'record', type: 'evidence', id: candidateId },
      ]
      await apiClient.updateRecord(recordId, { ...payload, evidenceRefs: nextRefs })
      setPickerOpen(false)
      // Refetch through the load effect (single read path).
      setLocalReloadKey(k => k + 1)
    } catch (err) {
      setAttachError(err instanceof Error ? err.message : 'Attachment failed.')
    } finally {
      setAttaching(false)
    }
  }

  if (!loaded) return null

  return (
    <div data-testid="empirical-competency" className="rounded border border-gray-200 bg-white p-3">
      <div className="font-medium text-gray-700">Empirical Competency</div>

      {qualificationBasis && (
        <div className="mt-2">
          <span className="text-sm text-gray-600">Qualification basis: </span>
          <span className="text-sm font-medium text-gray-800">{qualificationBasis}</span>
        </div>
      )}

      {evidenceRefs.length > 0 && (
        <div className="mt-3">
          <div className="text-sm font-medium text-gray-700">Evidence references:</div>
          <ul className="mt-1 space-y-1">
            {evidenceRefs.map(ref => (
              <li key={ref.id} className="rounded border border-gray-200 bg-gray-50 px-2 py-1 text-xs">
                <span className="text-gray-600">{ref.id}</span>
                {ref.assessment && (
                  <span
                    className={
                      ref.assessment === 'supports'
                        ? 'ml-2 text-emerald-700 font-medium'
                        : ref.assessment === 'refutes'
                        ? 'ml-2 text-red-700 font-medium'
                        : 'ml-2 text-amber-700 font-medium'
                    }
                  >
                    {ref.assessment}
                  </span>
                )}
                {!ref.assessment && ref.kind === 'unknown' && (
                  <span className="ml-2 text-red-500">record not found</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {(!qualificationBasis || evidenceRefs.length === 0) && (
        <div className="mt-2 text-xs text-gray-500">
          No qualification basis or evidence references recorded.
        </div>
      )}

      {/* Attach control: only offered when there are supporting, unattached EVD records. */}
      {candidates.length > 0 && (
        <div className="mt-3">
          {!pickerOpen ? (
            <button
              type="button"
              data-testid="attach-evidence-open"
              className="rounded border border-gray-300 px-2 py-1 text-xs text-gray-700 hover:bg-gray-50"
              onClick={() => { setAttachError(null); setPickerOpen(true) }}
            >
              Attach evidence…
            </button>
          ) : (
            <div data-testid="attach-evidence-picker" className="rounded border border-gray-200 bg-gray-50 p-2">
              <div className="text-xs font-medium text-gray-700">
                Supporting evidence records (assessment: supports)
              </div>
              <ul className="mt-1 space-y-1">
                {candidates.map(candidate => (
                  <li key={candidate.id} className="flex items-center justify-between rounded bg-white px-2 py-1 text-xs">
                    <span className="text-gray-700">{candidate.id}</span>
                    <button
                      type="button"
                      data-testid={`attach-evidence-${candidate.id}`}
                      disabled={attaching}
                      className="rounded bg-blue-500 px-2 py-0.5 text-xs font-medium text-white hover:bg-blue-600 disabled:opacity-50"
                      onClick={() => void attach(candidate.id)}
                    >
                      {attaching ? 'Attaching…' : 'Attach'}
                    </button>
                  </li>
                ))}
              </ul>
              {attachError && (
                <div data-testid="attach-evidence-error" className="mt-1 text-xs text-red-600">
                  {attachError}
                </div>
              )}
              <button
                type="button"
                className="mt-2 text-xs text-gray-500 underline"
                onClick={() => setPickerOpen(false)}
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}