import { useEffect, useState } from 'react'
import { useOptionalEventEditor } from '../event-editor/EventEditorContext'
import { apiClient } from '../shared/api/client'
import { recordRevision, type RecordEnvelope } from '../types/kernel'
import type { AgentTaskView } from '../types/agentTask'
import type { SavedEventEdit } from '../../../server/src/ai/savedEventEdit'
import { savedEventPlan } from './savedEventPlan'

export function SavedEventReview({
  edit,
  revision,
  tasks,
}: {
  edit: SavedEventEdit
  revision?: string
  tasks: AgentTaskView['state']['tasks']
}) {
  const editor = useOptionalEventEditor()
  const [record, setRecord] = useState<RecordEnvelope>()
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const runId = editor?.state.runId
  useEffect(() => {
    if (!runId || !revision) return
    let live = true
    Promise.all([apiClient.getRecord(edit.graphId), apiClient.getRecord(runId)])
      .then(([graph, run]) => {
        if (!live) return
        if (
          run.payload.status !== 'planned' ||
          graph.payload.kind !== 'event-graph' ||
          graph.payload.runId !== runId ||
          run.payload.methodEventGraphId !== edit.graphId ||
          recordRevision(graph) !== revision
        )
          setStatus('The saved plan changed or is no longer editable. Request a fresh review.')
        else setRecord(graph)
      })
      .catch((err) => {
        if (live) setStatus(String(err))
      })
    return () => {
      live = false
    }
  }, [edit.graphId, revision, runId])
  if (status) return <p role="status">{status}</p>
  if (!editor || !revision || !runId || editor.state.eventGraphId !== edit.graphId)
    return <p>Open the saved run plan and request this change again.</p>
  if (!record) return <p>Checking saved events…</p>
  const { state, actions } = editor
  if (
    new URLSearchParams(window.location.search).get('mode') === 'execute' ||
    state.inspection ||
    state.preview ||
    state.loadState !== 'ready' ||
    JSON.stringify(state.events) !== JSON.stringify(record.payload.events)
  )
    return <p>Finish any pending edits and reload the saved plan before reviewing this change.</p>
  const completed = tasks
    .slice()
    .reverse()
    .find(
      (t) =>
        t.status === 'completed' &&
        (t.context.editorContext as { eventGraphId?: string })?.eventGraphId === edit.graphId &&
        (t.turns?.at(-1) ?? t.chatTurn)?.delivery?.result.events?.length,
    )
  const previous = (completed?.turns?.at(-1) ?? completed?.chatTurn)?.delivery?.result.events?.map(
    (e) => e.eventId,
  )
  let plan
  try {
    plan = savedEventPlan(record.payload, edit, previous)
  } catch (err) {
    return <p role="alert">{String(err)}</p>
  }
  const { before, after, later, start, next } = plan
  const title =
    edit.operation === 'update'
      ? 'Update ' + edit.field
      : edit.operation === 'delete'
        ? 'Delete event'
        : 'Undo accepted events'
  async function apply() {
    if (!record || !revision || busy) return
    setBusy(true)
    try {
      const result = await apiClient.updateRecord(
        edit.graphId,
        { ...record.payload, events: next },
        {
          expectedSha: revision,
          message: title + ' ' + before.map((e) => e.eventId).join(', '),
        },
      )
      if (result.validation?.valid === false) throw Error('The event graph failed validation.')
      actions.savedEdit(edit.graphId, state.events, next)
      setStatus('Change saved. ' + title + ' · ' + before.map((e) => e.eventId).join(', '))
    } catch (err) {
      setStatus('Could not save. Request a fresh review. ' + String(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="chat-log-intent-card">
      <strong>{title}</strong>
      {before.map((e, i) => (
        <div key={e.eventId}>
          #{start + i + 1} · {e.event_type} <code>{e.eventId}</code>
          <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            {JSON.stringify({ notes: e.notes, ...e.details }, null, 2)}
          </pre>
        </div>
      ))}
      {after.map((e) => (
        <div key={e.eventId}>
          After
          <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            {JSON.stringify({ notes: e.notes, ...e.details }, null, 2)}
          </pre>
        </div>
      ))}
      {later.length > 0 && (
        <p>Check the {later.length} later events for effects of this change. They will stay unchanged.</p>
      )}
      {edit.operation === 'undo_batch' && (
        <p>Only events will be removed. Placements and material records stay saved.</p>
      )}
      <button type="button" disabled={busy} onClick={apply}>
        {busy ? 'Saving…' : 'Apply change'}
      </button>
      <button type="button" disabled={busy} onClick={() => setStatus('Discarded. No events changed.')}>
        Discard
      </button>
    </section>
  )
}
