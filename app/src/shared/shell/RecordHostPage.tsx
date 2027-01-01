/**
 * RecordHostPage — standalone route for a record editor in its own top-level tab.
 *
 * Two modes:
 *  - edit:   /record/:recordId            → RecordEditPanel
 *  - create: /record/new/:nodeType/:parentId? → RecordCreatePanel
 *
 * Mirrors ArtifactHostPage: wraps the panel in the workspace shell (tab strip +
 * right pane) so the two-pane layout and the per-tab breadcrumb are preserved.
 */
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { AppShell } from './AppShell'
import { WorkspaceTabStrip } from './WorkspaceTabStrip'
import { useOptionalOpenTabs } from './OpenTabsContext'
import { RightPane } from '../../event-editor/right-pane/RightPane'
import { WorkspaceProvider } from '../../event-editor/workspace/WorkspaceContext'
import { RecordCreatePanel, type CreateNodeType } from '../../event-editor/create/RecordCreatePanel'
import { RecordEditPanel } from '../../event-editor/create/RecordEditPanel'
import { SCRATCH_STUDY_ID } from '../../event-editor/legacyRouteResolution'
import { recordCreateTabId, recordEditTabId, type WorkspaceTab } from '../../event-editor/workspace/types'
import { apiClient, type AccessPolicyResponse } from '../../shared/api/client'
import { ShareRecordDialog } from '../sharing/ShareRecordDialog'
import { SurfaceChatBridge } from './SurfaceChatBridge'
import type { AiContext } from '../../types/aiContext'
import {useAgentTask} from '../../agent/AgentTaskProvider'
import {TaskSurfaceContext} from '../../agent/TaskSurfaceContext'
import {CreationFieldsProvider} from '../../collections/CreationFieldsContext'

/**
 * L2-CHAT-UI-1 LEG C2: the record host's universal chat. Renders nothing
 * (SurfaceChatBridge); RightPane's panelSlot?.chat arm shows
 * HarnessChatPane. Thread-scoped on the recordId — one conversation per
 * record (the run/deck scope discipline), so switching /record/<id> re-keys
 * the chat instead of carrying a stale thread.
 */
function RecordSurfaceChat({ recordId, nodeType, studyId }: {
  recordId: string | undefined
  nodeType: string | undefined
  studyId: string
}) {
  const isCreate = !!nodeType
  const aiContext = useMemo<AiContext>(() => ({
    surface: 'analysis',
    summary: isCreate
      ? `Record creation — new ${nodeType} (project ${studyId})`
      : `Record editor — ${recordId ?? '(unknown record)'} (project ${studyId})`,
    surfaceContext: {
      studyId,
      ...(recordId ? { recordId } : {}),
      ...(recordId&&!isCreate?{recordDraftTarget:{recordId}}:{}),
      mode: isCreate ? 'record-create' : 'record-edit',
      ...(isCreate ? { nodeType } : {}),
    },
  }), [recordId, nodeType, studyId, isCreate])
  return (
    <SurfaceChatBridge
      host="record-host"
      base={{
        context: aiContext,
        ...(recordId && !isCreate ? { scope: recordId } : {}),
      }}
    />
  )
}

export function RecordHostPage(){
  const params=new URLSearchParams(window.location.search)
  return params.has('agentConversation')&&params.has('agentAction')?<TaskLocalRecordPage/>:<StandaloneRecordHostPage/>
}
function TaskLocalRecordPage(){
  const controller=useAgentTask(),interaction=controller?.interaction,task=controller?.view?.state.tasks.find(t=>t.taskId===interaction?.taskId),action=task?.actions.find(a=>a.actionId===interaction?.actionId)
  const storedAttestation=interaction?.workingValues.localAttested===true
  const [attested,setAttested]=useState(storedAttestation)
  useEffect(()=>setAttested(storedAttestation),[storedAttestation,interaction?.actionId])
  if(!controller||!interaction||!action)return <AppShell brand="Local record creation"><p role="status">{controller?.error||'Restoring local record creation…'}</p></AppShell>
  const kind=String(interaction.workingValues.kindChoice??action.input.nodeType),kinds=action.input.allowedKinds as string[],ids=action.input.ids as Record<string,string>,fields=(interaction.workingValues.fields??{}) as Record<string,unknown>,physical=(action.input.physicalKinds as string[]).includes(kind)
  const board=action.adapterId==='local-equipment-creation'?'local-equipment-creation':'local-record-creation'
  return <AppShell brand="Local record creation"><TaskSurfaceContext summary="Local record creation" fields={{kind,workingValues:interaction.workingValues}}/><div className="local-creation-page" data-journey-board={board} tabIndex={-1} style={{padding:'1rem'}}>
    {kinds.length>1&&<label>Record type<select aria-label="Record type" value={kind} onChange={event=>{const next=event.target.value;controller.beginEdit();void controller.update({kindChoice:next,localAttested:false,fields:{...fields,[interaction.actionId+'.record.fields']:{kind:next,id:ids[next],name:action.input.query}}})}}>{kinds.map(kind=><option key={kind}>{kind}</option>)}</select></label>}
    <p>The native schema defines this identity. A concept or product does not attest that physical inventory exists.</p>
    {physical&&<label><input type="checkbox" checked={attested} onChange={event=>{setAttested(event.target.checked);controller.beginEdit();void controller.update({localAttested:event.target.checked})}}/>I attest that this physical sample or equipment exists.</label>}
    {kind!==kinds[0]&&<div><label>Missing source concept<input value={String(interaction.workingValues.conceptQuery??'')} onChange={event=>{controller.beginEdit();void controller.update({conceptQuery:event.target.value})}}/></label><button type="button" disabled={!String(interaction.workingValues.conceptQuery??'').trim()} onClick={()=>void controller.dependency('concept',String(interaction.workingValues.conceptQuery)).catch(controller.reportError)}>Acquire source concept</button></div>}
    <CreationFieldsProvider values={fields} change={(key,value)=>{controller.beginEdit();return controller.update(working=>({fields:{...((working.fields??{}) as Record<string,unknown>),[key]:value}}))}}><WorkspaceProvider studyId={SCRATCH_STUDY_ID}><RecordCreatePanel key={interaction.actionId+':'+kind} nodeType={kind} creationAttempt={interaction.actionId} nativeRecordId={ids[kind]} nativeEditablePaths={((action.input.editablePaths??{}) as Record<string,string[]>)[kind]??[]} prefillLabel={String(action.input.query??'')} onCreated={()=>{}} onSave={async payload=>{if(physical&&!attested)throw new Error('Explicitly attest that this physical sample or equipment exists.');await controller.saveInput({phase:'create',payload,...(physical?{attested}:{})})}}/></WorkspaceProvider></CreationFieldsProvider>
    <style>{`.local-creation-page input,.local-creation-page select {color:var(--cl-text,#111827);background:var(--cl-bg-elev,#fff);opacity:1;min-width:0;max-width:100%;box-sizing:border-box}.local-creation-page button {min-height:42px}.local-creation-page .record-create-panel__actions {position:sticky;bottom:0;background:var(--cl-bg,#fff);z-index:2}`}</style>
  </div></AppShell>
}
function StandaloneRecordHostPage() {
  const { recordId, nodeType, parentId } = useParams<{
    recordId?: string
    nodeType?: string
    parentId?: string
  }>()
  const navigate = useNavigate()
  const openTabs = useOptionalOpenTabs()

  // u3defprefill: read ?prefillName= ONCE at first render (lazy useState
  // initialiser — never an effect, which would clobber typed input on
  // re-render; the u1nounprefill pattern at LabLabwareNewPage.tsx:33-45).
  // Trim + cap 120 chars. Empty/missing/whitespace-only → '' (no prefill).
  // The panel seeds it into the kind's SCHEMA-DECLARED label slot only — the
  // spine's title seed (draftTitle) is a different prop and stays untouched.
  const [prefillLabel] = useState<string>(() => {
    const prefill = new URLSearchParams(window.location.search).get('prefillName')
    return (prefill ?? '').trim().slice(0, 120)
  })

  // Resolve the owning study for the right-pane context (best-effort).
  const [resolvedStudyId, setStudyId] = useState<string>(SCRATCH_STUDY_ID)
  const projectParent = nodeType === 'experiment' || (nodeType === 'run' && parentId?.startsWith('STU-'))
  const experimentId = nodeType === 'run' && !projectParent ? parentId : undefined
  const [owner, setOwner] = useState<{ experimentId: string; studyId?: string }>()
  const studyId = (projectParent ? parentId : experimentId ? owner?.studyId : resolvedStudyId) ?? SCRATCH_STUDY_ID
  useEffect(() => {
    if (!recordId) return
    let cancelled = false
    void apiClient
      .getRecord(recordId)
      .then((env) => {
        if (cancelled) return
        const p = env?.payload as { studyId?: string; links?: { studyId?: string } } | undefined
        const sid = p?.studyId ?? p?.links?.studyId
        if (recordId.startsWith('STU-')) setStudyId(recordId)
        else if (sid) setStudyId(sid)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [recordId])

  // Resolve the experiment before mounting the form so a slow lookup cannot
  // save a run to the scratch project or overwrite an in-progress draft.
  useEffect(() => {
    if (!experimentId) return
    let cancelled = false
    void apiClient.getRecord(experimentId).then(env => {
      if (cancelled) return
      const p = env?.payload as { kind?: string; studyId?: string; links?: { studyId?: string } } | undefined
      const sid = p?.studyId ?? p?.links?.studyId
      setOwner(p?.kind === 'experiment' && sid ? { experimentId, studyId: sid } : { experimentId })
    }).catch(() => { if (!cancelled) setOwner({ experimentId }) })
    return () => { cancelled = true }
  }, [experimentId])

  // Register/refresh the top-level tab so a deep link or refresh keeps it in
  // the strip (deep-link restore, Phase 4.3). openTab on an existing id
  // replaces the tab but preserves the breadcrumb seeded by the opener.
  // Deps use the stable `navigateActiveTab` callback (not the context object,
  // which has a fresh identity every provider render → infinite update loop).
  const navigateActiveTab = openTabs?.navigateActiveTab
  useEffect(() => {
    if (!navigateActiveTab) return
    if (!nodeType && recordId) {
      const tab: WorkspaceTab = {
        id: recordEditTabId(recordId),
        kind: 'record-edit',
        recordId,
        title: recordId,
      }
      navigateActiveTab(tab)
    } else if (nodeType) {
      const nt = nodeType as CreateNodeType
      const tab: WorkspaceTab = {
        id: recordCreateTabId(nt, parentId),
        kind: 'record-create',
        nodeType: nt,
        title: nt === 'study' ? 'New project' : `New ${nt}`,
        ...(experimentId ? { experimentId } : {}),
        ...(projectParent && parentId ? { studyId: parentId } : {}),
      }
      navigateActiveTab(tab)
    }
  }, [recordId, nodeType, parentId, experimentId, projectParent, navigateActiveTab])

  const isCreate = !!nodeType

  // OWN-14: the Share control's visibility is the ONE server-declared fact —
  // the (isPolicyRoot, canAdmin) pair from getAccessPolicy(recordId). No
  // client-side kind list, no payload.kind scan. Nothing renders while the
  // policy is loading, when the pair says no, on a failed read, or in create
  // mode (where no fetch happens at all).
  const [sharePolicy, setSharePolicy] = useState<AccessPolicyResponse | null>(null)
  const [shareOpen, setShareOpen] = useState(false)
  useEffect(() => {
    setSharePolicy(null)
    setShareOpen(false)
    if (nodeType || !recordId) return
    let cancelled = false
    void apiClient
      .getAccessPolicy(recordId)
      .then((policy) => {
        if (!cancelled) setSharePolicy(policy)
      })
      .catch(() => {
        // A record whose policy cannot be read shows NO share control — the
        // server fact is unavailable, so nothing is declared shareable.
        if (!cancelled) setSharePolicy(null)
      })
    return () => {
      cancelled = true
    }
  }, [recordId, nodeType])
  const canShare =
    !isCreate && Boolean(recordId) && Boolean(sharePolicy?.isPolicyRoot && sharePolicy.canAdmin)

  if (experimentId && owner?.experimentId !== experimentId) return <p role="status">Loading experiment…</p>
  if (experimentId && !owner?.studyId) return <p role="alert">Could not load the experiment’s project. <a href="/projects">Return to projects</a></p>
  const handleClose = () => navigate(isCreate && parentId ? `/project/${studyId}` : '/projects')

  const leftPane = isCreate ? (
    <RecordCreatePanel
      key={`create:${nodeType}:${parentId ?? ''}`}
      nodeType={(nodeType as CreateNodeType)}
      studyId={nodeType === 'run' ? studyId : (parentId ?? studyId)}
      experimentId={experimentId}
      onCreated={id => nodeType === 'run' ? navigate(`/runs/${id}`) : handleClose()}
      onCancel={handleClose}
      // u3defprefill: the noun the door was opened with (?prefillName=), seeded
      // by the panel into the kind's SCHEMA-DECLARED label slot only. Passed
      // conditionally (never prefillLabel={undefined} — the app's strict still
      // rejects an explicit undefined for an optional prop).
      {...(prefillLabel ? { prefillLabel } : {})}
    />
  ) : (
    <RecordEditPanel
      key={`edit:${recordId}`}
      recordId={recordId ?? ''}
      title={recordId ?? 'Record'}
      onClose={handleClose}
    />
  )

  return (
    <WorkspaceProvider studyId={studyId}>
      {/* L2-CHAT-UI-1 LEG C2: universal chat registrar (renders nothing). */}
      <RecordSurfaceChat recordId={recordId} nodeType={nodeType} studyId={studyId} />
      <AppShell
        brand={isCreate ? 'New record' : 'Record'}
        layout="workspace"
        topbarTabs={<WorkspaceTabStrip />}
        viewerToolbar={
          !isCreate && recordId && sharePolicy ? <>
            {sharePolicy.inCatalog && <Link style={{color:'var(--cl-accent)',fontSize:13}} to={'/my-access?id='+encodeURIComponent(recordId)}>
              {sharePolicy.canWrite ? 'Write access' : 'Read only'} · Who can see this?
            </Link>}
            {canShare ? (
            // AppShell's `.cl-workspace__toolbar` slot supplies the row layout;
            // the button reuses the record panel's existing button styling
            // (RecordCreatePanel.css is loaded by the panel in this pane).
            <button
              type="button"
              className="record-create-panel__btn record-share-button"
              data-testid="record-share-trigger"
              aria-label={`Share record ${recordId}`}
              onClick={() => setShareOpen(true)}
            >
              Share
            </button>
          ) : null}</> : undefined
        }
        leftPane={leftPane}
        rightPaneHasChat rightPane={<RightPane />}
      />
      {/* The dialog is a fixed-position overlay; it belongs at page level,
          not inside the toolbar row. */}
      {shareOpen && recordId ? (
        <ShareRecordDialog recordId={recordId} onClose={() => setShareOpen(false)} />
      ) : null}
    </WorkspaceProvider>
  )
}
