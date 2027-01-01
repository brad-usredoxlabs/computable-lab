import { UsePrompt } from '../../governance/UsePrompt'
import { MechanismKnowledgePanel } from '../../knowledge/RunKnowledgePanel'
/**
 * RecordEditPanel — view/edit an existing record in a TapTab left pane, in
 * place, without leaving the project workspace.
 *
 * Opened as a `record-edit` workspace tab (e.g. from the Find tab's inventory
 * rows). Mirrors RecordCreatePanel, but loads an existing record + its editor
 * projection and persists with updateRecord instead of createRecord. The tab
 * stays open after a save so the user can keep editing.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { OpenDesign } from '../../knowledge/inquiry/ProtocolDesign'
import type { DesignBasis } from '../../knowledge/inquiry/design'
import { DesignProvenance, ExperimentPurpose } from '../../knowledge/inquiry/ExperimentalIntent'
import '../../knowledge/inquiry/inquiry.css'
import { apiClient } from '../../shared/api/client'
import {recordRevision} from '../../types/kernel'
import {ExperimentalNotesFields,ExperimentalNotesHistory,experimentalNotes} from '../../shared/records/ExperimentalNotes'
import { describeApiError } from '../../shared/api/errors'
import { isRecordWriteLocked } from '../../shared/records/lifecycleLock'
import { primeContentLockedStates, isContentLockedSetResolved } from '../../shared/records/contentLockedStatesCache'
// Import via the barrel — index.ts pulls in taptab.css; a direct
// `./TapTabEditor` import renders the editor unstyled.
import {
  ProjectionTapTabEditor,
  serializeDocument,
  type TapTabEditorHandle,
} from '../../editor/taptab'
import type { EditorProjectionResponse } from '../../types/uiSpec'
import './RecordCreatePanel.css'

export interface RecordEditPanelProps {
  recordId: string
  title: string
  recordKind?: string
  onClose?: () => void
  onOpenDesign?: OpenDesign
}

// Identity fields are never editable from the form — changing them would
// fork the record's identity rather than edit it.
const IDENTITY_PATHS = new Set(['recordId', 'kind'])

export function RecordEditPanel({ recordId, title, recordKind, onClose, onOpenDesign }: RecordEditPanelProps) {
  const [projection, setProjection] = useState<EditorProjectionResponse | null>(null)
  const [projectionError, setProjectionError] = useState<string | null>(null)
  const [formData, setFormData] = useState<Record<string, unknown>>({})
  const [sourceRevision,setSourceRevision]=useState<string|undefined>()
  const hasExperimentalNotes=['study','run'].includes(String(formData.kind??recordKind))
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const [isCreatingRun, setIsCreatingRun] = useState(false)
  const [createRunError, setCreateRunError] = useState<string | null>(null)
  const [contentLockedStates, setContentLockedStates] = useState<string[]>([])
  const [terminalStates, setTerminalStates] = useState<string[]>([])
  const contentLocked = isRecordWriteLocked(formData, contentLockedStates, terminalStates)
  const [saving, setSaving] = useState(false)
  const [draftRevisionId, setDraftRevisionId] = useState<string | null>(null)
  const [lockPending, setLockPending] = useState(false)
  const [contentLockedUnresolved, setContentLockedUnresolved] = useState(false)

  const [recordSha, setRecordSha] = useState('')
  const originalDesign = useRef<Record<string, unknown> | null>(null)
  const originalPurpose = useRef<Record<string, unknown> | null>(null)
  const taptabEditorRef = useRef<TapTabEditorHandle | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setLoadError(null)
    setError(null)
    setProjection(null)
    setProjectionError(null)
    setSavedAt(null)
    setContentLockedUnresolved(false)

    Promise.all([
      apiClient.getRecord(recordId),
      apiClient.getRecordEditorProjection(recordId).catch((err: unknown) => {
        if (!cancelled) {
          setProjectionError(err instanceof Error ? err.message : 'Editor projection unavailable')
        }
        return null
      }),
    ])
      .then(([record, proj]) => {
        if (cancelled) return
        const payload = (record.payload ?? {}) as Record<string, unknown>
        setRecordSha(record.meta?.contentSha ?? record.meta?.commitSha ?? '')
        originalDesign.current = payload.kind === 'local-protocol' && payload.designBasis
          ? structuredClone({ designBasis: payload.designBasis, links: payload.links, inherits_from: payload.inherits_from }) : null
        originalPurpose.current = payload.kind === 'experiment' && payload.inquiryIntent
          ? { studyId: payload.studyId, inquiryIntent: payload.inquiryIntent } : null
        setFormData(payload)
        setSourceRevision(recordRevision(record))
        if (proj) setProjection(proj)
        // Prime declared content-locked and terminal sets from the lifecycle
        const lifecycleId = (record.payload as { lifecycleId?: string }).lifecycleId
        if (lifecycleId) {
            setLockPending(true)
            let lockCount = 2
            const lockDone = () => {
                if (!cancelled && --lockCount === 0) {
                    setLockPending(false)
                    setContentLockedUnresolved(!isContentLockedSetResolved(lifecycleId))
                }
            }

            primeContentLockedStates(lifecycleId)
              .then((states) => { if (!cancelled) setContentLockedStates(states) })
              .catch(() => { if (!cancelled) setContentLockedStates([]) })
              .finally(lockDone)

            apiClient.getLifecycleTerminalStates(lifecycleId)
              .then((termStates) => { if (!cancelled) setTerminalStates(termStates) })
              .catch(() => { if (!cancelled) setTerminalStates([]) })
              .finally(lockDone)
          }
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(describeApiError(err))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [recordId])

  const slots = useMemo(() => {
    if (!projection) return []
    return projection.slots
      .filter(slot => !originalPurpose.current || slot.path.replace(/^\$\./, '') !== 'scientificQuestion')
      .filter(slot=>!hasExperimentalNotes||!slot.path.replace(/^\$\./,'').startsWith('experimentalNotes.')).map((slot) => {
      if (originalDesign.current && slot.widget === 'local-protocol-steps') {
        return { ...slot, path: '$.inherits_from.revisionRef.id', readOnly: true }
      }
      return IDENTITY_PATHS.has(slot.path.replace(/^\$\./, '')) ||
        (originalPurpose.current && /^(?:\$\.)?(studyId|inquiryIntent)(\.|$)/.test(slot.path)) ? { ...slot, readOnly: true } : slot
    })
  }, [projection,hasExperimentalNotes])

  const blocks=useMemo(()=>projection?.blocks.flatMap(block=>{
    if(!block.slotIds)return [block]
    const remaining=block.slotIds.filter(id=>slots.some(slot=>slot.id===id))
    return block.slotIds.length&&!remaining.length?[]:[{...block,slotIds:remaining}]
  })??[],[projection,slots,hasExperimentalNotes])

  const handleEditorUpdate = useCallback((serialized: Record<string, unknown>) => {
    setFormData(serialized)
    setSavedAt(null)
  }, [])

  const handleSave = useCallback(
    async (e?: React.FormEvent) => {
      e?.preventDefault()
      setIsSaving(true)
      setError(null)
      try {
        let payload: Record<string, unknown> = formData
        const editor = taptabEditorRef.current?.getEditor()
        if (editor) {
          payload = serializeDocument(editor.getJSON(), formData)
        }
        // Identity is fixed for an edit. Re-stamp `recordId` ONLY when the
        // stored payload actually carries that field — some schemas declare
        // `recordId` inside the payload, while others (e.g. controlled-
        // document, `unevaluatedProperties: false`) declare only `id`.
        // Inventing `recordId` there 422s with "must NOT have unevaluated
        // properties" (QMS-6E D3b receipt trail-H step 19).
        if ('recordId' in formData || payload.recordId !== undefined) {
          payload.recordId = recordId
        }
        if (originalPurpose.current) payload = { ...payload, ...originalPurpose.current }
        if (originalDesign.current) payload = { ...payload, ...originalDesign.current }
        const result=await (sourceRevision?apiClient.updateRecord(recordId,payload,{expectedSha:sourceRevision}):apiClient.updateRecord(recordId,payload))
        if(result?.record){setFormData(result.record.payload);setSourceRevision(recordRevision(result.record))}
        if (result?.record) setRecordSha(result.record.meta?.contentSha ?? result.record.meta?.commitSha ?? '')
        window.dispatchEvent(new CustomEvent('cl:records-changed'))
        setSavedAt(Date.now())
      } catch (err) {
        setError(describeApiError(err))
      } finally {
        setIsSaving(false)
      }
    },
    [formData, recordId,sourceRevision],
  )

  const handleCreateRun = useCallback(async () => {
    setIsCreatingRun(true)
    setCreateRunError(null)
    try {
      const result = await apiClient.createPlannedRun({
        title: `Run: ${title}`,
        sourceType: 'protocol',
        sourceRef: { kind: 'record', id: recordId, type: 'protocol' },
      })
      if (!result.recordId) {
        throw new Error('Server did not return a record ID')
      }
      if (onClose) onClose()
    } catch (err) {
      setCreateRunError(err instanceof Error ? err.message : String(err))
    } finally {
      setIsCreatingRun(false)
    }
  }, [recordId, title, onClose])

  const handleCreateDraftRevision = useCallback(async () => {
    setSaving(true)
    try {
      const result = await apiClient.createDraftCopy(recordId, {})
      if (result.record?.recordId) {
        window.dispatchEvent(new CustomEvent('cl:records-changed'))
        setDraftRevisionId(result.record.recordId)
      }
    } catch (err) {
      setError(describeApiError(err))
    } finally {
      setSaving(false)
    }
  }, [recordId])

  const useProjection = projection !== null && !loading && !loadError

  return (
    <div className="record-create-panel" data-testid="record-edit-panel">
      <header className="record-create-panel__head">
        <h2 className="record-create-panel__title">{title}</h2>
        <span className="record-create-panel__sub">{recordId}</span>
      </header>
      {!loading && !loadError && formData.kind === 'mechanism-model' && <MechanismKnowledgePanel mechanism={recordId}/>}

      <form className="record-create-panel__form" onSubmit={(e) => void handleSave(e)}>
        <div className="record-create-panel__body">
          {!loading && !loadError && <UsePrompt id={recordId} revision={recordSha} kind={String(formData.kind??recordKind)} />}
          {!loading && !loadError && originalPurpose.current && <ExperimentPurpose payload={originalPurpose.current}
            experiment={recordSha ? { id: recordId, sha: recordSha } : undefined} open={onOpenDesign} />}
          {!loading && !loadError && originalDesign.current &&
            <DesignProvenance basis={originalDesign.current.designBasis as DesignBasis} />}
          {error ? (
            <div className="record-create-panel__error" role="alert">
              {error}
            </div>
          ) : null}

          {loadError ? (
            <p className="record-create-panel__hint">
              Couldn't open this record for editing: {loadError}
            </p>
          ) : loading ? (
            <p className="record-create-panel__hint">Loading record…</p>
          ) : useProjection && projection ? (
            <ProjectionTapTabEditor
              ref={taptabEditorRef as never}
              blocks={blocks}
              slots={slots}
              data={formData}
              disabled={isSaving || contentLocked}
              onUpdate={handleEditorUpdate}
              enableOntologyCopilot
            />
          ) : (
            <p className="record-create-panel__hint">
              No structured editor is available for this record
              {projectionError ? ` (${projectionError})` : ''}.
            </p>
          )}
          {hasExperimentalNotes&&!loading&&!loadError&&<section className="experimental-notes"><h2>Experimental notes</h2><ExperimentalNotesFields value={experimentalNotes(formData.experimentalNotes)} disabled={isSaving||contentLocked} onChange={value=>{setFormData(current=>({...current,experimentalNotes:value}));setSavedAt(null)}}/><ExperimentalNotesHistory recordId={recordId} refresh={savedAt??0}/></section>}
        </div>

        <footer className="record-create-panel__actions">
          {onClose ? (
            <button
              type="button"
              className="record-create-panel__btn"
              onClick={onClose}
              disabled={isSaving}
              data-testid="record-edit-close"
            >
              Close
            </button>
          ) : null}
          {savedAt || draftRevisionId ? <span className="record-create-panel__hint">{draftRevisionId ? 'Draft revision created' : 'Saved ✓'}</span> : null}
          {contentLocked
            ? (
              <button
                type="button"
                className="record-create-panel__btn record-create-panel__btn--primary"
                onClick={() => void handleCreateDraftRevision()}
                disabled={saving}
                data-testid="record-edit-create-draft-revision"
              >
                {saving ? 'Creating...' : 'Create draft revision'}
              </button>
            )
            : (
              <button
                type="submit"
                className="record-create-panel__btn record-create-panel__btn--primary"
                disabled={isSaving || loading || Boolean(loadError) || !useProjection || lockPending || contentLockedUnresolved}
                data-testid="record-edit-save"
              >
                {isSaving ? 'Saving…' : 'Save'}
              </button>
            )}
          {recordKind === 'protocol' ? (
            <button
              type="button"
              className="record-create-panel__btn record-create-panel__btn--primary"
              onClick={() => void handleCreateRun()}
              disabled={isCreatingRun || isSaving || loading || Boolean(loadError)}
              data-testid="record-edit-create-run"
              style={{ marginLeft: '8px' }}
            >
              {isCreatingRun ? 'Creating…' : 'Create Run'}
            </button>
          ) : null}
        </footer>
        {createRunError ? (
          <div className="record-create-panel__error" role="alert" style={{ marginTop: '8px' }}>
            {createRunError}
          </div>
        ) : null}
      </form>
    </div>
  )
}
