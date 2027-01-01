import { useEffect, useState } from 'react'
import { useAgentTask } from '../agent/AgentTaskProvider'
import { request } from '../shared/api/client'
import { getCurrentUserId } from '../shared/api/base'
import { useOptionalCurrentUser } from '../shared/identity/CurrentUserProvider'
import type { WorkingHistory, WorkingHistoryRequest } from '../../../server/src/provenance/types'
import type { ComposableGraphQuery, QueryCapture } from '../../../server/src/graph-query/composableTypes'
import { GraphQueryWorkspace } from './GraphQueryWorkspace'
import { QueryDialog } from './QueryDialog'
import './GraphQueryWorkspace.css'
export function ContextualGraphQuery() {
  const task = useAgentTask(), interaction = task?.interaction
  const target = interaction ? { kind: 'task' as const, conversationId: interaction.conversationId, taskId: interaction.taskId } : undefined
  return <ContextualQueryButton {...(target ? { target } : {})} />
}
export function ContextualQueryButton({ target }: { target?: WorkingHistoryRequest['target'] }) {
  const user = useOptionalCurrentUser(), actor = user ? user.currentUserId : getCurrentUserId()
  return <ContextualQuerySession key={actor} {...(target ? { target } : {})} />
}
function ContextualQuerySession({ target }: { target?: WorkingHistoryRequest['target'] }) {
  const [open, setOpen] = useState(false), [queries, setQueries] = useState<Array<QueryCapture & { question?: string }>>([]), [selected, setSelected] = useState<(QueryCapture & { question?: string }) | null>(null), [error, setError] = useState('')
  const identity = JSON.stringify(target)
  useEffect(() => { if (!open || !target) return; let active = true; setQueries([]); setError(''); void request<WorkingHistory>('/sources/working-history', { method: 'POST', body: JSON.stringify({ target }) }).then(value => { if (active) setQueries([...new Map(value.actions.flatMap(a => { const original = a.requests?.find(r => r.id === a.initiatingRequestId), wording = original?.content?.value ?? original?.intent?.values.text; return (a.queries ?? []).map(q => ({ ...q, ...(typeof wording === 'string' ? { question: wording } : {}) })) }).map(q => [q.id, q])).values()]) }).catch(() => { if (active) setError('Earlier query history is unavailable. A new question still uses current access.') }); return () => { active = false } }, [open, identity])
  return <>
    <button type="button" onClick={() => setOpen(true)}>Find lab information</button>{open && <QueryDialog title="Find lab information" onClose={() => setOpen(false)}>
      <div className="query-context-body">{queries.length > 0 && <details className="query-recent">
        <summary>Questions from this task</summary>
        <p>Reopening checks current permissions and sources. Earlier results are not treated as current.</p>{queries.map(q =>
          <button type="button" key={q.id} onClick={() => setSelected(q)}>{q.question || q.interpretation.split('Evaluated query:')[0] || 'Inspect recorded query'} · {q.observedAt}</button>)}</details>}{error && <p role="status">{error}</p>}<GraphQueryWorkspace key={selected?.id ?? 'context'} storageKey={'context:' + identity + ':' + (selected?.id ?? 'new')} {...(selected ? { initialQuery: selected.query as unknown as ComposableGraphQuery, ...(selected.question ? { initialQuestion: selected.question } : {}) } : {})} />
      </div>
    </QueryDialog>}</>
}
