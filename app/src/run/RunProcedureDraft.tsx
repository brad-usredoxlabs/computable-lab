import { procedureQuery } from '../../../server/src/ai/procedureQuery'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAgentTask } from '../agent/AgentTaskProvider'
import { ProtocolAcceptancePanel } from '../ingestion/ProtocolAcceptancePanel'
import { apiClient } from '../shared/api/client'
import { usePlateTools } from '../shared/shell/PlateWorkspace'
import type { ProtocolAuthoringView } from '../types/protocolWorkbench'

// Read the same revisioned checkpoint as the Workbench. Opening or restoring a
// tab must never kick off extraction, save a procedure, or attach it.
export function useRunProcedure(runId?: string) {
  const task = useAgentTask()?.view?.state
  const active = task?.tasks.find((t) => t.taskId === task.activeTaskId)
  const turn = active?.turns?.at(-1) ?? active?.chatTurn
  const delivery = turn?.delivery
  const request = delivery?.result.procedureDraft
  const pending =
    !!runId &&
    task?.binding.scope === runId &&
    turn?.phase === 'compiling' &&
    (procedureQuery(active?.prompt ?? '') !== undefined ||
      !!turn.answers?.some((a) => /^procedure-(source|title)-/.test(a.requestId)))
  const [view, setView] = useState<ProtocolAuthoringView>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [refresh, reload] = useState(0)
  const tools = usePlateTools()
  const opened = useRef<string | undefined>(undefined)
  const serial = useRef(0)
  useEffect(() => {
    setView(undefined)
    setError('')
    setBusy(false)
    opened.current = undefined
  }, [runId])
  useEffect(() => {
    if (!runId || !apiClient.getProtocolSource) return
    let timer: ReturnType<typeof setTimeout>
    const generation = ++serial.current
    async function read(id: string) {
      try {
        const { workbench } = await apiClient.getProtocolSource(id)
        if (generation !== serial.current) return
        const next = workbench?.status === 'ready' ? await apiClient.getProtocolAuthoring(id) : undefined
        if (generation !== serial.current) return
        setView(next)
        setError('')
      } catch (e) {
        if (generation === serial.current) {
          setView(undefined)
          setError((e as Error).message)
        }
      }
      if (pending && generation === serial.current) timer = setTimeout(() => void read(id), 3000)
    }
    void read(runId)
    return () => {
      serial.current++
      clearTimeout(timer)
    }
  }, [runId, pending, request?.sourceToken, refresh])
  useEffect(() => {
    if (!view || !tools) return
    const loading = pending && (!view.authoring || ['extracting', 'drafting'].includes(view.authoring.phase))
    const done = request && request.runId === runId && request.sourceId === view.source.id
    if ((loading || done) && opened.current !== turn?.messageId) {
      opened.current = turn?.messageId
      tools.open('protocol')
    }
  }, [pending, request, runId, tools, turn?.messageId, view])
  async function advance(choice?: Record<string, string>) {
    if (!view || !runId || busy || pending) return
    setBusy(true)
    setError('')
    const generation = serial.current
    let next = view
    const run = async (operation: 'choose' | 'draft' | 'extract') => {
      next = await apiClient.updateProtocolAuthoring(runId, {
        operation,
        sourceId: next.source.id,
        sourceToken: next.sourceToken,
        expectedToken: next.token,
        ...(operation === 'choose' ? { choices: choice } : {}),
      })
      if (generation !== serial.current) throw new Error('Run changed')
      setView(next)
    }
    try {
      if (choice) await run('choose')
      else if (!next.candidate) await run('extract')
      if (next.complete && !next.preview && !next.stale) await run('draft')
    } catch (e) {
      if (generation === serial.current) setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const changed =
    request?.runId === runId &&
    request &&
    request.sourceId === view?.source.id &&
    request.sourceToken !== view.sourceToken
  return {
    view: changed && view ? { ...view, stale: true } : view,
    busy: busy || pending,
    error,
    advance,
    retry: () => reload((r) => r + 1),
  }
}

export function RunProcedureDraft({ runId, state }: { runId: string; state: ReturnType<typeof useRunProcedure> }) {
  const { view, busy, advance, error, retry } = state
  if (!view)
    return error ? (
      <p role="alert">
        {error} <button onClick={retry}>Reload source</button>
      </p>
    ) : null
  const { preview, source, stale, authoring, questions, choices } = view
  const open = questions.filter((q) => !choices[q.axisId])
  return (
    <section className="run-procedure" aria-label="Procedure draft">
      <strong>{source.title}</strong>
      <p>
        {stale
          ? 'Source changed — review required'
          : preview
            ? 'Draft for review'
            : busy
              ? 'Reading source…'
              : 'Saved source'}
      </p>
      <details open={!preview && !open.length}>
        <summary>Inspect source</summary>
        {source.pages?.map((page) => (
          <div key={page.pageNumber}>
            <small>Page {page.pageNumber}</small>
            <div className="run-procedure__text">
              {/\.(md|markdown)$/i.test(source.title)
                ? page.text.split(/\r?\n/).map((line, index) => {
                    const heading = /^#{1,6}\s+(.+)$/.exec(line)
                    return heading ? (
                      <strong key={index}>
                        {heading[1]}
                        {'\n'}
                      </strong>
                    ) : (
                      line + '\n'
                    )
                  })
                : page.text}
            </div>
          </div>
        ))}
      </details>
      {(error || authoring?.error) && (
        <p role="alert">
          {error || authoring?.error}{' '}
          <button disabled={busy} onClick={retry}>
            Reload
          </button>
        </p>
      )}
      {!stale &&
        open.map((q) => (
          <fieldset key={q.axisId} disabled={busy}>
            <legend>{q.question}</legend>
            {q.evidence?.map((item, i) => (
              <blockquote key={i}>{item.quote}</blockquote>
            ))}
            {q.conditions.map((c) => (
              <button key={c.id} onClick={() => void advance({ ...choices, [q.axisId]: c.id })}>
                {c.label ?? c.id}
              </button>
            ))}
          </fieldset>
        ))}
      {!stale && !preview && !open.length && !busy && (
        <button onClick={() => void advance()}>{view.candidate ? 'Prepare draft' : 'Read procedure'}</button>
      )}
      {!preview && !stale && !!view.candidate?.steps.length && (
        <details>
          <summary>Extracted steps before selection</summary>
          <ol>
            {view.candidate.steps.map((step, i) => (
              <li key={i}>{String((step as { sourceText?: string }).sourceText ?? '')}</li>
            ))}
          </ol>
        </details>
      )}
      {preview && !stale && (
        <>
          <ol>
            {preview.draft.steps.map((step) => {
              const original = preview.sourceSteps.find((s) => s.id === step.stepId)
              return (
                <li key={step.stepId}>
                  {step.label || step.stepId}
                  {typeof step.description === 'string' && <div>{step.description}</div>}
                  {original && (
                    <details>
                      <summary>Source · page {original.provenance.pageStart}</summary>
                      {original.sourceText}
                    </details>
                  )}
                </li>
              )
            })}
          </ol>
          {!!view.sourceContext?.length && (
            <details>
              <summary>Unmapped source passages ({view.sourceContext.length})</summary>
              {view.sourceContext.map((p, i) => (
                <p key={i}>
                  Page {p.page} · {p.text}
                </p>
              ))}
            </details>
          )}
          <details>
            <summary>Source steps and materials</summary>
            {[...preview.sourceSteps, ...preview.materials, ...preview.equipment, ...preview.labware].map(
              (s, i) => (
                <p key={i}>
                  <small>Page {s.provenance.pageStart}</small> {s.sourceText}
                </p>
              ),
            )}
          </details>
          <ProtocolAcceptancePanel runId={runId} workbenchToken={view.token} blocked={busy || !!error} />
        </>
      )}
      <Link to={'/runs/' + encodeURIComponent(runId) + '/protocol?stage=draft'}>Edit in Protocol Workbench</Link>
    </section>
  )
}
