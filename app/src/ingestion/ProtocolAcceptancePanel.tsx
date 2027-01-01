import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useOptionalOpenTabs } from '../shared/shell/OpenTabsContext'
import { apiClient } from '../shared/api/client'
import type { ProtocolAcceptanceView, ProtocolAcceptanceRequest, LocalMethodReview } from '../types/protocolWorkbench'

interface Props {
  runId: string
  workbenchToken: string
  blocked: boolean
  localMethod?:LocalMethodReview
  onState?: (state: ProtocolAcceptanceView['status']) => void
  onView?: (view: ProtocolAcceptanceView | null) => void
  onBusy?: (busy: boolean) => void
}
export function ProtocolAcceptancePanel({ runId, workbenchToken, blocked, localMethod, onState, onView, onBusy }: Props) {
  const openTab = useOptionalOpenTabs()?.openTab
  const navigate = useNavigate()
  const openProcedure = (plan: NonNullable<ProtocolAcceptanceView['compiled']>['result']) => {
    // Navigate to whichever record the save produced. A lab-local save yields a
    // local-protocol id with no procedureId, so gating on procedureId alone
    // silently dropped the post-attach navigation for the local-method flow —
    // mirror the `localProtocolId ?? procedureId` selection used by the attach
    // and attached-state checks instead.
    const selectedId=plan.localProtocolId??plan.procedureId
    if (!selectedId) return
    openTab?.({ id: `run:${runId}`, kind: 'run', runId, title: plan.runTitle ?? runId, activeProtocolId: selectedId }, true)
    navigate(`/runs/${encodeURIComponent(runId)}?protocol=${encodeURIComponent(selectedId)}`)
  }
  const [view, setView] = useState<ProtocolAcceptanceView | null>(null)
  const [reviewed, setReviewed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const serial = useRef(0), mounted = useRef(true)
  const callbacks = useRef({ onState, onView, onBusy })
  callbacks.current = { onState, onView, onBusy }
  useEffect(() => {
    mounted.current = true
    const request = ++serial.current
    setView(null); setReviewed(false); setError(null); setBusy(false)
    callbacks.current.onBusy?.(false)
    apiClient.getProtocolAcceptance(runId).then(next => { if (mounted.current && request === serial.current) setView(next) })
      .catch(reason => { if (mounted.current && request === serial.current) setError(reason instanceof Error ? reason.message : 'Could not load save review') })
    return () => { mounted.current = false; callbacks.current.onBusy?.(false) }
  }, [runId, workbenchToken])
  useEffect(() => { callbacks.current.onState?.(view?.status ?? 'none'); callbacks.current.onView?.(view) }, [view])

  const perform = async (input?: ProtocolAcceptanceRequest) => {
    if (busy) return
    const request = ++serial.current
    setBusy(true); setError(null); callbacks.current.onBusy?.(true)
    try {
      const next = input ? await apiClient.updateProtocolAcceptance(runId, input) : await apiClient.getProtocolAcceptance(runId)
      if (mounted.current && request === serial.current) {
        setView(next)
        if (input && (input.operation === 'accept' || input.operation === 'attach') && next.status === 'accepted') window.dispatchEvent(new Event('cl:records-changed'))
        if (input?.operation === 'attach' && next.attached && next.compiled) openProcedure(next.compiled.result)
      }
    } catch (reason) {
      if (mounted.current && request === serial.current) {
        setError(reason instanceof Error ? reason.message : 'Save operation failed')
        try { const next = await apiClient.getProtocolAcceptance(runId); if (mounted.current && request === serial.current) setView(next) } catch {}
      }
    } finally {
      if (mounted.current && request === serial.current) { setBusy(false); callbacks.current.onBusy?.(false) }
    }
  }
  const compiled = view?.compiled, plan = compiled?.result
  const review = compiled ? { draftId: compiled.draftId, revision: compiled.revision, reviewHash: compiled.reviewHash } : null
  const disabled = blocked || busy || !!error
  return <section className="protocol-drafting__save" aria-label="Save and attach protocol" data-testid="protocol-save-panel">
    <h3>Save this procedure</h3>
    {error && <><p role="alert">{error}</p><button type="button" disabled={busy} onClick={() => perform()}>Reload save status</button></>}
    {busy && <p role="status">{view?.status === 'accepted' ? 'Attaching the saved revision…' : 'Preparing or saving the reviewed protocol…'}</p>}
    {!view && !error && <p role="status">Loading saved review…</p>}
    {blocked && <p>Finish validating the current draft before saving or attaching.</p>}
    {view && (view.status === 'none' || view.status === 'rejected') && <>
      <label><input type="checkbox" checked={reviewed} disabled={blocked || busy} onChange={event => setReviewed(event.target.checked)} /> I reviewed the source context and remaining conditions for this procedure.</label>
      <p>Review will prepare the reusable family, this procedure and immutable source revisions. The run stays unchanged until you attach the saved procedure.</p>
      <button type="button" disabled={disabled || !reviewed} onClick={() => perform({ operation: 'compile', workbenchToken, reviewedSourceContext: true,...(localMethod?{localMethod}:{}) })}>Review save</button>
    </>}
    {compiled && view?.status !== 'rejected' && <>
      {compiled.diagnostics.map((diagnostic, i) => <p key={i} role={diagnostic.severity === 'error' ? 'alert' : 'status'}>{diagnostic.message}</p>)}
      {plan?.localProtocolId&&<p>Local method: {plan.localProtocolTitle} ({plan.localProtocolStepCount} steps). Its reviewed edits and material pins are saved separately from the source.</p>}
      {plan?.familyId && <p>{plan.familyStepCount} family steps in <strong>{plan.familyTitle}</strong>; {plan.procedureStepCount} reviewed procedure steps in <strong>{plan.procedureTitle}</strong>. Both save as draft protocols with immutable snapshots.</p>}
      {!!plan?.relatedProtocols?.length && <section>
        <h4>Additional protocols</h4>
        <ul>{plan.relatedProtocols.map(child=><li key={child.id}>
          {view?.status === 'accepted' ? <Link to={`/record/${encodeURIComponent(child.revisionRef.id)}`}>{child.label}</Link> : child.label}
        </li>)}</ul>
      </section>}
      {(view?.status === 'review' || view?.status === 'incomplete') && review && <>
        {view.status === 'incomplete' && <p role="alert">Save incomplete. Retry to finish the same records before attaching or changing the draft.</p>}
        <button type="button" disabled={disabled || !compiled.canAccept} onClick={() => perform({ operation: 'accept', ...review })}>{view.status === 'incomplete' ? 'Retry save' : 'Accept and save'}</button>{' '}
        {view.status === 'review' && <button type="button" disabled={blocked || busy} onClick={() => perform({ operation: 'reject', ...review })}>Reject save</button>}
      </>}
      {view?.status === 'accepted' && plan && review && <>
        <p>Saved: <Link to={`/record/${encodeURIComponent(plan.localProtocolId??plan.procedureId!)}`}>{plan.localProtocolTitle??plan.procedureTitle}</Link>{' '}
          (<Link to={`/record/${encodeURIComponent((plan.localProtocolRevisionRef??plan.procedureRevisionRef)!.id)}`}>reviewed revision</Link>).{' '}
          Family: <Link to={`/record/${encodeURIComponent(plan.familyId!)}`}>{plan.familyTitle}</Link>.</p>
        {view.attached ? <p role="status">Attached to {plan.runTitle}. <Link to={`/runs/${encodeURIComponent(runId)}?protocol=${encodeURIComponent(plan.localProtocolId??plan.procedureId!)}`} onClick={(event: MouseEvent<HTMLAnchorElement>) => {
          if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) { event.preventDefault(); openProcedure(plan) }
        }}>Return to run</Link></p> : <>
          <p>Append this saved revision to {plan.runTitle}. Existing methods and events stay in place.</p>
          <button type="button" disabled={disabled || !view.runToken} onClick={() => perform({ operation: 'attach', ...review, expectedRunToken: view.runToken! })}>Attach to {plan.runTitle}</button>
        </>}
      </>}
    </>}
  </section>
}
