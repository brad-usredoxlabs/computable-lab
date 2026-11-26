import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { parse } from 'yaml'
import notesSchema from '../../../../schema/studies/datatypes/experimental-notes.schema.yaml?raw'
import { apiClient } from '../api/client'
import { recordRevision, type RecordEnvelope } from '../../types/kernel'
import './ExperimentalNotes.css'

export type ExperimentalNotes = Partial<Record<'design' | 'conclusion' | 'deviations' | 'openQuestions', string>>
export const experimentalNoteFields = Object.entries(
  (parse(notesSchema) as { properties: Record<keyof ExperimentalNotes, { title: string }> }).properties,
) as Array<[keyof ExperimentalNotes, { title: string }]>

export function experimentalNotes(value: unknown): ExperimentalNotes {
  const data = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  return Object.fromEntries(experimentalNoteFields.map(([key]) => [key, typeof data[key] === 'string' ? data[key] : '']))
}

function changes(before: ExperimentalNotes, after: ExperimentalNotes): ExperimentalNotes {
  return Object.fromEntries(experimentalNoteFields
    .filter(([key]) => (before[key] ?? '') !== (after[key] ?? ''))
    .map(([key]) => [key, after[key] ?? '']))
}

export function ExperimentalNotesFields({ value, onChange, disabled = false }: {
  value: ExperimentalNotes; onChange: (value: ExperimentalNotes) => void; disabled?: boolean
}) {
  const id = useId()
  return <div className="experimental-notes__fields">
    {experimentalNoteFields.map(([key, field]) => <label key={key} htmlFor={id + key}>
      {field.title}
      <textarea id={id + key} rows={4} value={value[key] ?? ''} disabled={disabled}
        onChange={event => onChange({ ...value, [key]: event.target.value })} />
    </label>)}
  </div>
}

export function ExperimentalNotesHistory({ recordId, refresh = 0 }: { recordId: string; refresh?: number }) {
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState<RecordEnvelope[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  useEffect(() => {
    if (!open) return
    let cancelled = false
    setLoading(true)
    setError('')
    apiClient.listRecordRevisions(recordId).then(result => {
      if (!cancelled) setRows(result.records.filter(row => row.payload.purpose === 'edit')
        .sort((a, b) => String(b.payload.createdAt).localeCompare(String(a.payload.createdAt))))
    }).catch(reason => {
      if (!cancelled) setError(reason instanceof Error ? reason.message : 'History could not be loaded.')
    }).finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [recordId, open, refresh])
  return <details className="experimental-notes__history" open={open}
    onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Note history</summary>
    {error ? <p role="alert">{error}</p> : loading ? <p>Loading history…</p> : rows.length ? rows.map(row => {
      const snapshot = row.payload.snapshot as Record<string, unknown>
      const notes = experimentalNotes(snapshot?.experimentalNotes)
      return <article key={row.recordId}>
        <p>Snapshot recorded {String(row.payload.createdAt)} by {String(row.payload.createdBy)}</p>
        {experimentalNoteFields.some(([key]) => notes[key]) ? experimentalNoteFields.map(([key, field]) =>
          notes[key] ? <div key={key}><strong>{field.title}</strong><pre>{notes[key]}</pre></div> : null,
        ) : <p>No experimental notes recorded in this version.</p>}
      </article>
    }) : <p>No saved note versions.</p>}
  </details>
}

export function ExperimentalNotesSection({ recordId }: { recordId: string }) {
  const [opened, setOpened] = useState(false)
  return <details className="experimental-notes-section" onToggle={event => {
    if (event.currentTarget.open) setOpened(true)
  }}>
    <summary>Experimental notes</summary>
    {opened && <ExperimentalNotesPanel key={recordId} recordId={recordId} />}
  </details>
}

type PendingSave = { signature: string; draft: { draftId: string; revision: number; reviewHash: string } }

export function ExperimentalNotesPanel({ recordId }: { recordId: string }) {
  const [source, setSource] = useState<RecordEnvelope | null>(null)
  const [value, setValue] = useState<ExperimentalNotes>({})
  const [remote, setRemote] = useState<RecordEnvelope | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [retryAvailable, setRetryAvailable] = useState(false)
  const pending = useRef<PendingSave | null>(null)
  const loadSequence = useRef(0)
  const saveInFlight = useRef(false)
  const current = useRef({ source, value })
  current.current = { source, value }
  const fetchSource = useCallback(async () => {
    const record = await apiClient.getRecord(recordId)
    if (!['study', 'run'].includes(String(record.payload.kind))) throw new Error('Experimental notes belong to a project or run.')
    return record
  }, [recordId])
  useEffect(() => {
    let active = true
    const load = async () => {
      if (saveInFlight.current) return
      const sequence = ++loadSequence.current
      try {
        const record = await fetchSource()
        if (!active || sequence !== loadSequence.current) return
        const previous = current.current
        if (previous.source && Object.keys(changes(experimentalNotes(previous.source.payload.experimentalNotes), previous.value)).length) {
          if (recordRevision(record) !== recordRevision(previous.source)) setRemote(record)
        } else {
          setSource(record)
          setValue(experimentalNotes(record.payload.experimentalNotes))
          setRemote(null)
        }
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : 'Notes could not be loaded.')
      }
    }
    void load()
    window.addEventListener('cl:records-changed', load)
    window.addEventListener('focus', load)
    return () => {
      active = false
      window.removeEventListener('cl:records-changed', load)
      window.removeEventListener('focus', load)
    }
  }, [fetchSource])
  const patch = changes(experimentalNotes(source?.payload.experimentalNotes), value)
  const dirty = Object.keys(patch).length > 0
  const save = async (retry = false) => {
    if (!source || (!dirty && !retry)) return
    saveInFlight.current = true
    loadSequence.current++
    setSaving(true)
    setError('')
    setSaved(false)
    try {
      const expectedSha = recordRevision(source)
      if (!expectedSha) throw new Error('The saved revision is unavailable. Reload before saving.')
      const signature = JSON.stringify({ expectedSha, patch })
      if (!retry && pending.current?.signature !== signature) {
        // A local variable retains the native target token while using the shared API transport.
        const target = { recordId, expectedSha }
        const draft = await apiClient.compileWorkstateDraft({
          adapter: 'record-drafting', intent: { operation: 'edit-record-fields', fields: patch }, target,
        })
        if (!draft.canAccept) throw new Error((draft.diagnostics ?? []).map(item => item.message).join('; ') || 'Review the changed record before saving.')
        pending.current = { signature, draft: { draftId: draft.draftId, revision: draft.revision, reviewHash: draft.reviewHash } }
      }
      if (!pending.current) throw new Error('There is no saved request to retry.')
      setRetryAvailable(true)
      await apiClient.acceptWorkstateDraft(pending.current.draft)
      const record = await fetchSource()
      setSource(record)
      setValue(experimentalNotes(record.payload.experimentalNotes))
      setRemote(null)
      setSaved(true)
      setRefresh(n => n + 1)
      pending.current = null
      setRetryAvailable(false)
      current.current = { source: record, value: experimentalNotes(record.payload.experimentalNotes) }
      window.dispatchEvent(new CustomEvent('cl:records-changed'))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Notes could not be saved.')
      try {
        const record = await fetchSource()
        if (recordRevision(record) !== recordRevision(source)) setRemote(record)
      } catch { /* Retain the draft when refresh is unavailable. */ }
    } finally { saveInFlight.current = false; setSaving(false) }
  }
  const resolveConflict = (keepChanges: boolean) => {
    if (!remote) return
    setValue({ ...experimentalNotes(remote.payload.experimentalNotes), ...(keepChanges ? patch : {}) })
    setSource(remote)
    setRemote(null)
    setError('')
    pending.current = null
    setRetryAvailable(false)
  }
  return <section className="experimental-notes" aria-label="Experimental notes">
    <h2>Experimental notes</h2>
    <p>Optional text. Markdown and record links can be included. Conclusions remain interpretations.</p>
    {error && <p role="alert">{error}</p>}
    {!source ? <p>Loading notes…</p> : <>
      <ExperimentalNotesFields value={value} disabled={saving} onChange={next => {
        setValue(next)
        setSaved(false)
        pending.current = null
        setRetryAvailable(false)
      }} />
      {remote && <aside role="status">
        <p>A newer version was saved. Your draft is kept above; review the saved text before using it as your new baseline.</p>
        {experimentalNoteFields.map(([key, field]) => <div key={key}>
          <strong>Saved {field.title}</strong><pre>{experimentalNotes(remote.payload.experimentalNotes)[key] || 'Not recorded'}</pre>
        </div>)}
        <button type="button" onClick={() => resolveConflict(true)}>Keep my changes on this version</button>
        <button type="button" onClick={() => resolveConflict(false)}>Use saved notes instead</button>
      </aside>}
      <button type="button" disabled={!dirty || saving || !!remote} onClick={() => void save()}>
        {saving ? 'Saving…' : 'Save notes'}
      </button>
      {retryAvailable && error && <button type="button" disabled={saving} onClick={() => void save(true)}>Retry saved request</button>}
      {saved && <span role="status">Saved</span>}
      <ExperimentalNotesHistory recordId={recordId} refresh={refresh} />
    </>}
  </section>
}
