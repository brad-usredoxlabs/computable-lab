import { useCallback, useEffect, useRef, useState } from 'react'
import { apiClient } from '../shared/api/client'
import type { EditorProjectionResponse } from '../types/uiSpec'
import type { ProtocolAuthoringView, ProtocolAuthoringRequest, ProtocolBranchDraft } from '../types/protocolWorkbench'
import { ProjectionTapTabEditor } from '../editor/taptab/TapTabEditor'
import { ProtocolAcceptancePanel } from './ProtocolAcceptancePanel'
import type { ProtocolAcceptanceView } from '../types/protocolWorkbench'
import {useAgentTask} from '../agent/AgentTaskProvider'
import {ProtocolTaskEditReview} from './ProtocolTaskEditReview'
import {ProtocolTaskAcceptance} from './ProtocolTaskAcceptance'

const PROTOCOL_SCHEMA = 'https://computable-lab.com/schema/computable-lab/protocol.schema.yaml'
interface Props {
  owned?:boolean
  runId: string
  onGotoPage: (page: number) => void
  onContext?: (view: ProtocolAuthoringView) => void
  onBusy?: (busy: boolean) => void
}

export function ProtocolDraftingPanel({ runId, owned=false, onGotoPage, onContext, onBusy }: Props) {
  const controller=useAgentTask(),task=owned?controller:null
  const savedEdits=task?.interaction?.workingValues.pendingDraft as {draft?:ProtocolBranchDraft;token?:string}|undefined
  const [view, setView] = useState<ProtocolAuthoringView | null>(null)
  const [projection, setProjection] = useState<EditorProjectionResponse | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [workingDraft, setWorkingDraft] = useState<ProtocolBranchDraft | null>(savedEdits?.draft??null)
  const [dirty, setDirty] = useState(!!savedEdits?.draft)
  const [autoSave,setAutoSave]=useState(false)
  const [editorVersion, setEditorVersion] = useState(0)
  const [saveBusy, setSaveBusy] = useState(false)
  const [saveStatus, setSaveStatus] = useState<ProtocolAcceptanceView['status']>('none')
  const [saveView, setSaveView] = useState<ProtocolAcceptanceView | null>(null)
  const saveLocked = saveBusy || saveStatus === 'incomplete' || !!(owned && (task?.loading || task?.interaction?.status === 'saving'))
  const mounted = useRef(true)
  const editSerial = useRef(0)
  const contextSink = useRef(onContext)
  const busySink = useRef(onBusy)
  const rawDraft=useRef(savedEdits);rawDraft.current=savedEdits
  const controllerRef=useRef(task);controllerRef.current=task
  contextSink.current = onContext
  busySink.current = onBusy
  useEffect(() => { busySink.current?.(busy || saveLocked) }, [busy, saveLocked])
  const adoptView = useCallback((value: ProtocolAuthoringView, preserveEdits = false) => {
    setView(value)
    if (!preserveEdits) { setWorkingDraft(value.preview?.draft ?? null); setDirty(false);setAutoSave(false) }
  }, [])

  useEffect(() => {
    mounted.current = true
    let cancelled = false
    apiClient.getProtocolAuthoring(runId).then(value => { if (!cancelled) {
      const saved=rawDraft.current
      adoptView(value,!!saved?.draft)
      if(saved?.draft&&saved.token!==value.token)setError('The saved draft changed while edits were pending. Discard the pending edits or reload before continuing.')
    } })
      .catch(reason => { if (!cancelled) setError(reason instanceof Error ? reason.message : 'Could not load extraction') })
    apiClient.getEditorDraftProjection(PROTOCOL_SCHEMA).then(value => { if (!cancelled) setProjection(value) })
      .catch(() => { if (!cancelled) setError('The native protocol editor is unavailable. Reload to retry.') })
    return () => { cancelled = true; mounted.current = false; busySink.current?.(false) }
  }, [runId, adoptView])

  useEffect(() => {
    if (!view) return
    contextSink.current?.({ ...view, ...(saveView && !dirty ? { acceptance: saveView } : {}), preview: view.preview && workingDraft ? { ...view.preview, draft: workingDraft } : view.preview })
  }, [view, workingDraft, saveView, dirty])

  const phase = view?.authoring?.phase
  const running = phase === 'extracting' || phase === 'drafting'
  useEffect(() => {
    if (!running || busy) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      apiClient.getProtocolAuthoring(runId).then(value => { if (!cancelled) adoptView(value) })
        .catch(reason => { if (!cancelled) setError(reason instanceof Error ? reason.message : 'Could not refresh progress') })
    }, 2000)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [running, busy, view, runId, adoptView])

  const perform = useCallback(async (operation: ProtocolAuthoringRequest['operation'], extra: Pick<ProtocolAuthoringRequest, 'choices' | 'draft'> = {}) => {
    if (!view || busy) return
    const serial = editSerial.current
    setBusy(true); setError(null)
    try {
      const request={ operation, sourceId: view.source.id, sourceToken: view.sourceToken, expectedToken: view.token, ...extra }
      const next = controllerRef.current?await controllerRef.current.native(scope=>apiClient.updateProtocolAuthoring(runId,{...request,task:scope})):await apiClient.updateProtocolAuthoring(runId,request)
      if (mounted.current) adoptView(next, operation === 'edit' && editSerial.current !== serial)
      if(operation==='edit'&&editSerial.current===serial&&controllerRef.current)await controllerRef.current.update({pendingDraft:null})
    } catch (reason) {
      if (mounted.current) {
        setError(reason instanceof Error ? reason.message : 'Draft operation failed')
        // A lost response may already have a completed checkpoint. Read it;
        // never start another inference while recovering the screen.
        try { const next = await apiClient.getProtocolAuthoring(runId); if (mounted.current) adoptView(next, operation === 'edit') } catch {}
      }
    } finally { if (mounted.current) setBusy(false) }
  }, [view, busy, runId, adoptView])

  const observedToken=task?.interaction?.workingValues.nativeState as {revision?:string}|undefined
  useEffect(()=>{
    if(!task||!view||dirty||busy||!observedToken?.revision||observedToken.revision===view.token)return
    let active=true
    void apiClient.getProtocolAuthoring(runId).then(next=>{if(active)adoptView(next)}).catch(reason=>{if(active)setError((reason as Error).message)})
    return()=>{active=false}
  },[observedToken?.revision,view?.token,dirty,busy,runId,adoptView,!!task])

  useEffect(() => {
    if (!autoSave || !dirty || !workingDraft || busy || view?.stale || error) return
    const timer = window.setTimeout(() => { void perform('edit', { draft: workingDraft }) }, 500)
    return () => window.clearTimeout(timer)
  }, [autoSave,dirty, workingDraft, busy, view?.stale, error, perform])
  const remoteDraftKey=JSON.stringify(savedEdits)
  useEffect(()=>{
    if(!task||!view||busy||autoSave)return
    if(savedEdits?.draft&&!dirty){setWorkingDraft(savedEdits.draft);setDirty(true);if(savedEdits.token!==view.token)setError('Another device changed the saved draft. Review or discard these pending edits before continuing.')}
    else if(!savedEdits?.draft&&dirty){let active=true;void apiClient.getProtocolAuthoring(runId).then(next=>{if(active)adoptView(next)}).catch(reason=>{if(active)setError((reason as Error).message)});return()=>{active=false}}
  },[remoteDraftKey,!!task,view?.token,busy,autoSave,dirty,runId,adoptView])

  // Wildcard paths describe per-step metadata, not editable fields on the
  // protocol root. The step collection retains that metadata; citations below
  // render the actual selected source anchors without empty root controls.
  const nativeSlots = projection?.slots.filter(slot => !slot.path.includes('[*]')) ?? []
  const slotIds = new Set(nativeSlots.map(slot => slot.id))
  const nativeBlocks = projection?.blocks.map(block => ({ ...block, ...(block.slotIds ? { slotIds: block.slotIds.filter(id => slotIds.has(id)) } : {}) })).filter(block => !block.slotIds || block.slotIds.length) ?? []
  if (!view) return <section aria-label="Protocol drafting">{error ? <p role="alert">{error}</p> : <p role="status">Loading source extraction…</p>}</section>
  const disabled = busy || running || view.stale || dirty || saveLocked
  return <section className="protocol-drafting" data-testid="protocol-drafting-panel" aria-label="Protocol drafting">
    <header><h2>Extract and draft</h2><p>Source: <strong>{view.source.title}</strong>. Your run stays unchanged while you review this draft.</p></header>
    {error && <p role="alert">{error}</p>}
    {view.stale && <p role="alert">The source, extraction settings or family draft changed. Reload the extraction before continuing.</p>}
    {view.authoring?.error && !error && <p role="alert">{view.authoring.error}</p>}
    {!!view.sourceContext?.length && <details data-testid="protocol-source-context">
      <summary>Additional source context to review ({view.sourceContext.length} passages)</summary>
      <p>These passages are not fully represented by the extracted quotations. Review their conditions before accepting a procedure. They remain source context; they have not been added as executable steps.</p>
      {view.sourceContext.map((passage, i) => <blockquote key={i}><p>{passage.text}</p><button type="button" onClick={() => onGotoPage(passage.page)}>Source page {passage.page}</button></blockquote>)}
    </details>}
    {(running || busy) && <p role="status">{phase === 'drafting' ? 'Drafting the complete protocol family…' : phase === 'extracting' ? 'Extracting source steps and choices…' : 'Compiling the draft…'} You can reopen this workbench to resume.</p>}
    {!view.candidate || view.stale || phase === 'extracting' ? <button type="button" disabled={busy} onClick={() => perform('extract')}>
      {phase === 'extracting' ? 'Resume extraction' : view.stale ? 'Reload extraction' : 'Extract source'}
    </button> : <>
      <div className="protocol-drafting__questions" data-testid="protocol-branch-choices">
        <h3>Choose the procedure for this run</h3>
        {view.authoring?.edited && <p>Your saved edits apply to this branch. Changing a procedure choice creates a fresh draft from the family.</p>}
        {!view.questions.length && <p>This source has no alternative procedures to choose between.</p>}
        {view.questions.map(question => <fieldset key={question.axisId} disabled={disabled}>
          <legend>{question.question}</legend>
          {question.conditions.map(option => <label key={option.id}>
            <input type="radio" name={question.axisId} checked={view.choices[question.axisId] === option.id} onChange={() => perform('choose', { choices: { ...view.choices, [question.axisId]: option.id } })} /> {option.label ?? option.id}
          </label>)}
          {!!question.evidence?.length && <details><summary>Source evidence</summary>
            {question.evidence.map((evidence, i) => <div className="protocol-drafting__evidence" key={i}><q>{evidence.quote}</q>{evidence.page && <button type="button" onClick={() => onGotoPage(evidence.page!)}>Source page {evidence.page}</button>}</div>)}
          </details>}
        </fieldset>)}
      </div>
      {!view.preview && <button type="button" disabled={busy || view.stale || !view.complete} onClick={() => perform('draft')}>
        {phase === 'drafting' ? 'Resume drafting' : 'Draft protocol'}
      </button>}
    </>}
    {view.preview && workingDraft && <section className="protocol-drafting__preview" data-testid="protocol-branch-draft">
      <h3>Draft for the selected procedure</h3>
      <p className="protocol-drafting__notice">{owned?'Working draft — edits are retained in this conversation.':saveStatus === 'accepted' && !dirty ? 'Saved procedure — immutable reviewed snapshot available below.' : 'Draft — review and save before attaching to the run.'}</p>
      <p>{workingDraft.steps.length} {view.authoring?.edited || dirty ? 'draft steps (edited)' : 'selected steps'}. The reusable family retains all {view.family?.steps.length ?? 0} extracted steps and its alternatives.</p>
      <details><summary>Source materials, equipment and labware</summary>{(['materials', 'equipment', 'labware'] as const).map(kind => <section key={kind} aria-label={kind}><h4>{kind === 'materials' ? 'Materials' : kind === 'equipment' ? 'Equipment' : 'Labware'}</h4>
        {view.preview![kind].length ? <ul>{view.preview![kind].map(item => <li key={item.id}>{item.label} <button type="button" onClick={() => onGotoPage(item.provenance.pageStart)}>Source page {item.provenance.pageStart}</button></li>)}</ul> : <p>None specified in the selected source steps.</p>}
      </section>)}</details>
      <div className={`protocol-drafting__native${saveStatus === 'accepted' && !dirty ? ' protocol-drafting__native--saved' : ''}`} data-testid="protocol-native-editor">
        {projection ? <ProjectionTapTabEditor key={JSON.stringify([view.authoring?.familyDraftId, view.choices, editorVersion])} disabled={busy || view.stale || saveLocked} blocks={nativeBlocks} slots={nativeSlots} data={workingDraft} onUpdate={(value, isDirty) => {
          if (isDirty === false) return
          const draft={...workingDraft,...value} as ProtocolBranchDraft
          editSerial.current += 1; setWorkingDraft(draft); setDirty(true);setAutoSave(true);setError(null)
          if(task){task.beginEdit();void task.update({pendingDraft:{draft,token:view.token}}).catch(()=>{})}
        }} /> : <p role="status">Loading native protocol editor…</p>}
      </div>
      {dirty && <p role="status">Draft edits pending validation…</p>}
      {dirty&&!autoSave&&<button type="button" disabled={busy} onClick={()=>{setError(null);void perform('edit',{draft:workingDraft})}}>Validate draft edits</button>}
      {dirty && <button type="button" disabled={busy} onClick={() => { setWorkingDraft(view.preview!.draft); setDirty(false); setError(null); setEditorVersion(version => version + 1);if(task)void task.update({pendingDraft:null}).catch(()=>{}) }}>Discard draft edits</button>}
      <details><summary>Source steps and page references</summary>{view.preview.sourceSteps.map(step => <div key={step.id}><p>{step.sourceText}</p><button type="button" onClick={() => onGotoPage(step.provenance.pageStart)}>Source page {step.provenance.pageStart}</button></div>)}</details>
      {owned?<><p role="status">Working draft retained in this conversation.</p><ProtocolTaskEditReview runId={runId} view={view} blocked={busy||dirty||view.stale} onApplied={next=>{adoptView(next);setEditorVersion(version=>version+1)}} /><ProtocolTaskAcceptance workbenchToken={view.token} blocked={busy||dirty||view.stale} /></>:<ProtocolAcceptancePanel runId={runId} workbenchToken={view.token} blocked={busy || dirty || view.stale} onState={setSaveStatus} onView={setSaveView} onBusy={setSaveBusy} />}
    </section>}
  </section>
}
