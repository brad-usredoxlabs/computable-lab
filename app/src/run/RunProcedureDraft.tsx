import { sourceOutline } from '../../../server/src/workspace/sourceOutline'
import { ProcedureList, type Evidence } from './ProcedureList'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAgentTask } from '../agent/AgentTaskProvider'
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
  const request = delivery?.result.workingLink ?? delivery?.result.procedureDraft
  const [links, setLinks] = useState<Awaited<ReturnType<typeof apiClient.workingLinks>>>([])
  const linked = links.find((link) => link.role === 'protocol')
  const formulation = links.find((link) => link.role === 'formulation')
  const [view, setView] = useState<ProtocolAuthoringView>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [refresh, reload] = useState(0)
  const tools = usePlateTools()
  const opened = useRef<string | undefined>(undefined)
  const serial = useRef(0)
  useEffect(() => {
    setLinks([])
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
        const loaded = apiClient.workingLinks ? await apiClient.workingLinks(id) : []
        if (generation !== serial.current) return
        setLinks(loaded)
        if (loaded.some((link) => link.pending)) timer = setTimeout(() => void read(id), 5000)
        const { workbench } = await apiClient.getProtocolSource(id)
        if (generation !== serial.current) return
        const next = workbench?.status === 'ready' ? await apiClient.getProtocolAuthoring(id) : undefined
        if (generation !== serial.current) return
        if (next?.preview && apiClient.getProtocolAcceptance) {
          const acceptance = await apiClient.getProtocolAcceptance(id).catch(() => undefined)
          if (acceptance) next.acceptance = acceptance
          if (generation !== serial.current) return
        }
        setView(next)
        setError('')
      } catch (e) {
        if (generation === serial.current) {
          setView(undefined)
          setError((e as Error).message)
        }
      }
    }
    void read(runId)
    return () => {
      clearTimeout(timer)
      serial.current++
    }
  }, [runId, delivery?.deliveryId, request?.sourceToken, refresh])
  useEffect(() => {
    if (!tools) return
    const done =
      request &&
      request.runId === runId &&
      (request.sourceId === view?.source.id || request.sourceId === formulation?.sourceId)
    if (done && opened.current !== turn?.messageId) {
      opened.current = turn?.messageId
      tools.open('protocol')
    }
  }, [request, runId, tools, turn?.messageId, view, formulation])
  async function advance(choice?: Record<string, string>) {
    if (!view || !runId || busy || !choice) return
    setBusy(true)
    setError('')
    const generation = serial.current
    let next = view
    const run = async (operation: 'choose' | 'draft') => {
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
      await run('choose')
      if (next.complete && !next.preview && !next.stale) await run('draft')
    } catch (e) {
      if (generation === serial.current) setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const changed =
    linked && linked.sourceId === view?.source.id
      ? linked.sourceToken !== view?.sourceToken
      : delivery?.result.workingLink?.role !== 'formulation' &&
        request?.runId === runId &&
        request &&
        request.sourceId === view?.source.id &&
        request.sourceToken !== view.sourceToken
  const outline = linked && linked.sourceId === view?.source.id ? linked : undefined
  const rows = outline?.rows ?? sourceOutline(view?.source.pages ?? []).protocol
  const normalize = (text: string) => text.trim().replace(/\s+/g, ' ')
  const evidence: Evidence = {}
  if (!view?.stale && !changed)
    for (const item of view?.preview?.sourceSteps ?? []) {
      const matches = rows.filter(
        (row) =>
          row.page === item.provenance.pageStart &&
          item.sourceText.trim() &&
          normalize(row.quote).includes(normalize(item.sourceText)),
      )
      evidence[item.id] = {
        page: item.provenance.pageStart,
        quote: item.sourceText,
        section: matches.length === 1 ? matches[0]!.section : '',
      }
    }
  const saved = view?.acceptance?.attached && view.acceptance.compiled?.result
  return {
    rows,
    limited: outline?.limited,
    pending: outline?.pending,
    formulation,
    remove: async () => {
      if (formulation && runId)
        try {
          await apiClient.removeWorkingLink(runId, formulation)
          reload((r) => r + 1)
        } catch (e) {
          setError((e as Error).message)
        }
    },
    evidence,
    attached: saved && {
      id: saved.localProtocolId ?? saved.procedureId,
      revision: (saved.localProtocolRevisionRef ?? saved.procedureRevisionRef)?.id,
    },
    view: changed && view ? { ...view, stale: true } : view,
    busy: busy,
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
      <p>{stale ? 'Source changed — review required' : 'Provisional'}</p>
      {!stale && preview && (
        <ProcedureList
          steps={preview.draft.steps}
          evidence={state.evidence}
          render={(step) => <>{step.label || step.stepId}</>}
        />
      )}
      {!preview &&
        !stale &&
        (state.rows.length ? (
          <ProcedureList
            steps={state.rows}
            evidence={Object.fromEntries(state.rows.map((row) => [row.stepId, row]))}
            render={(row) => row.label}
          />
        ) : (
          <p>
            {state.pending
              ? 'Preparing steps in the background…'
              : 'No numbered steps available. Inspect the source or open the editor.'}
          </p>
        ))}
      {state.limited && !preview && <p>Partial preview. Inspect the source for the remaining text.</p>}
      <details>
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
      <Link to={'/runs/' + encodeURIComponent(runId) + '/protocol?stage=draft'}>Edit in Protocol Workbench</Link>
    </section>
  )
}

export function RunFormulation({ state }: { state: ReturnType<typeof useRunProcedure> }) {
  const link = state.formulation
  if (!link) return null
  return (
    <section className="run-procedure" aria-label="Working formulation">
      <strong>Formulation · {link.title}</strong>
      {link.stale ? (
        <p>Source changed. Select it again.</p>
      ) : (
        <>
          <p>Provisional</p>
          {link.rows.length ? (
            <ProcedureList
              steps={link.rows}
              evidence={Object.fromEntries(link.rows.map((row) => [row.stepId, row]))}
              render={(row) => row.label}
            />
          ) : (
            <p>No explicit formulation section found.</p>
          )}
          {link.limited && <p>Partial preview</p>}
        </>
      )}
      <button type="button" onClick={() => void state.remove()}>
        Remove formulation link
      </button>
    </section>
  )
}
