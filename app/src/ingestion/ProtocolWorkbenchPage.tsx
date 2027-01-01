import { findSaved, linkInSearch, SavedMatches, SearchDetails, type SearchInfo, type SavedSource } from './sourceDiscovery'
import { journey, sourceJourney } from './protocolJourney'
import {HistoryAndSources} from '../shared/provenance/HistoryAndSources';
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom'
import { AppShell } from '../shared/shell'
import { WorkspaceTabStrip } from '../shared/shell/WorkspaceTabStrip'
import { SurfaceChatBridge } from '../shared/shell/SurfaceChatBridge'
import { useOptionalOpenTabs } from '../shared/shell/OpenTabsContext'
import { apiClient, type GraphLemurPdfSearchResult, type ProtocolSourceCheckpoint, type ProtocolSourceRequest } from '../shared/api/client'
import type { AiContext } from '../types/aiContext'
import { HarnessChatPane } from '../agent/HarnessChatPane'
import { ProtocolDraftingPanel, type WorkbenchContext } from './ProtocolDraftingPanel'
import {useAgentTask} from '../agent/AgentTaskProvider'
import {TaskSurfaceContext} from '../agent/TaskSurfaceContext'
import {CreationFieldsProvider} from '../collections/CreationFieldsContext'
import {useCreationField} from '../collections/useCreationField'
import './ProtocolWorkbenchPage.css'
import {SourcePdfPage} from './SourcePdfPage'

interface SourceView {
  title?: string
  source?: { url?: string; vendor?: string; originalFileName?: string; engine?: string }
  file?: { media_type?: string; file_name?: string }
  extractedText?: Array<{ pageNumber: number; text: string }>
  extractionDiagnostics?: Array<{ code: string; message: string }>
}
function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('Could not read the selected document'))
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
    reader.readAsDataURL(file)
  })
}

export function ProtocolWorkbenchPage() {
  const task=useAgentTask(),[params]=useSearchParams(),id=params.get('agentConversation')
  const { runId } = useParams()
  const family = params.get('attachFamily')
  if (runId && family && !id) return <Navigate replace to={`/runs/${encodeURIComponent(runId)}?mode=plan&attachProtocol=${encodeURIComponent(family)}`} />
  const current=task?.view?.state.tasks.find(t=>t.taskId===task.view?.state.activeTaskId),action=current?.actions.find(a=>a.actionId===current.currentActionId)
  // Chat bookmarks also carry agentConversation. Only a native action owns
  // the workbench fields and needs a restored interaction.
  const native = id && (params.has('agentAction') || (task?.view?.state.conversationId===id && action?.adapterId==='protocol-workbench'))
  if(native&&(!task?.interaction||task.view?.state.conversationId!==id||action?.adapterId!=='protocol-workbench'))return <AppShell brand="Protocol workbench" layout="workspace" topbarTabs={<WorkspaceTabStrip />} rightPaneHasChat rightPane={<HarnessChatPane />} leftPane={<p role="status">Restoring protocol task…</p>} />
  if(native&&task?.interaction)return <CreationFieldsProvider values={(task.interaction.workingValues.fields??{}) as Record<string,unknown>} change={async(key,value)=>{task.beginEdit();await task.update(values=>({fields:{...(values.fields as Record<string,unknown>??{}),[key]:value}}))}}><ProtocolWorkbenchContent key={task.interaction.actionId} owned /></CreationFieldsProvider>
  return <ProtocolWorkbenchContent />
}
function ProtocolWorkbenchContent({owned=false}:{owned?:boolean}) {
  const task=useAgentTask(),attempt=owned?task?.interaction?.actionId:undefined
  const { runId = '' } = useParams<{ runId: string }>()
  const [params, setParams] = useSearchParams()
  const [query, setQuery] = useCreationField(attempt,'query',params.get('q') ?? '')
  const [title, setTitle] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [checkpoint, setCheckpoint] = useState<ProtocolSourceCheckpoint | null>(null)
  const [source, setSource] = useState<SourceView | null>(null)
  const [unavailable,setUnavailable] = useState(false)
  const [savedMatches, setSavedMatches] = useState<SavedSource[]>([])
  const [plan,setPlan] = useState<SearchInfo>()
  const [results, setResults] = useCreationField<GraphLemurPdfSearchResult[]>(attempt,'results',[])
  const [searched, setSearched] = useCreationField(attempt,'searched',false)
  const [searching, setSearching] = useState(false)
  const operation = useRef(0)
  const saving = useRef(false)
  const [preview, setPreview] = useState<string>()
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])
  const [busy, setBusy] = useState(false)
  const [choosing, setChoosing] = useCreationField(attempt,'choosing',false)
  const [stage,setStage]=useCreationField(attempt,'stage',params.get('stage')??'')
  const [authoring, setAuthoring] = useState<WorkbenchContext | null>(null)
  const [authoringBusy, setAuthoringBusy] = useState(false)
  const [evidencePage, setEvidencePage] = useState<number | null>(null)
  const evidence = useRef<HTMLDetailsElement>(null)
  const nativeState=task?.interaction?.workingValues.nativeState as {revision?:string}|undefined
  const fileInput = useRef<HTMLInputElement>(null)
  const mounted = useRef(true)
  const activeRunId = useRef(runId)
  activeRunId.current = runId
  const openTab = useOptionalOpenTabs()?.openTab
  const reviewingLocal = !owned && params.get('section') === 'local'
  const reviewSource = params.get('reviewSource')
  const reviewDraft = params.get('reviewDraft')
  const labels = journey.workbench.stages
  const displayedStage=owned?stage:params.get('stage')
  const drafting = displayedStage === 'draft' || (displayedStage !== 'source' && !!checkpoint?.authoring)
  const draftParams = new URLSearchParams(params)
  draftParams.set('stage', 'draft')
  const gotoPage = useCallback((page: number) => {
    setEvidencePage(page)
    if (evidence.current) { evidence.current.open = true; evidence.current.scrollIntoView?.({ block: 'start', behavior: 'smooth' }) }
  }, [])
  useEffect(() => { setAuthoring(null); setEvidencePage(null) }, [checkpoint?.sourceId])

  useEffect(() => {
    mounted.current = true
    operation.current++
    saving.current = false
    setPreview(undefined)
    let cancelled = false
    setTitle(null)
    setLoadError(null)
    setError(null)
    setBusy(false)
    setSearching(false)
    setUnavailable(false);setSavedMatches([]);setPlan(undefined)
    if(!owned){setResults([]);setSearched(false);setChoosing(false)}
    setCheckpoint(null)
    setSource(null)
    Promise.all([apiClient.getRecord(runId), apiClient.getProtocolSource(runId)])
      .then(([run, saved]) => {
        if (cancelled) return
        const payload = run.payload as { title?: string }
        if (!owned && reviewDraft && (saved.workbench?.sourceId !== reviewSource ||
            saved.workbench?.authoring?.familyDraftId !== reviewDraft)) {
          setLoadError('The run now uses a different source or draft. Return to Ingestion and check the selected document.')
          return
        }
        setTitle(payload.title ?? runId)
        setCheckpoint(saved.workbench)
      })
      .catch(reason => { if (!cancelled) setLoadError(reason instanceof Error ? reason.message : 'Could not open this run') })
    return () => { cancelled = true; mounted.current = false; operation.current++ }
  }, [runId, reviewSource, reviewDraft, owned])
  const state=task?.view?.state
  const active=state?.tasks.find(t=>t.taskId===state.activeTaskId)
  const delivery=(active?.turns?.at(-1)??active?.chatTurn)?.delivery
  const draft=delivery?.result.procedureDraft
  const [loadedReply,setLoadedReply]=useState<string>()
  useEffect(()=>{
    if(owned || reviewDraft || busy || authoringBusy || authoring?.unsavedEdits ||
       !delivery || loadedReply===delivery.deliveryId || !draft || draft.runId!==runId ||
       state?.binding.scope!==runId) return
    let cancelled=false
    void apiClient.getProtocolSource(runId).then(({workbench})=>{
      if(cancelled || workbench?.sourceId!==draft.sourceId || workbench.status!=='ready')return
      setCheckpoint(workbench)
      setChoosing(false)
      setLoadedReply(delivery.deliveryId)
      if(params.get('stage')==='source' && workbench.authoring){
        const next=new URLSearchParams(params)
        next.set('stage','draft')
        setParams(next,{replace:true})
      }
    }).catch(reason=>{if(!cancelled)setError((reason as Error).message)})
    return ()=>{cancelled=true}
  },[owned,reviewDraft,busy,authoringBusy,authoring?.unsavedEdits,delivery,draft,loadedReply,runId,state?.binding.scope,params,setParams,setChoosing])

  useEffect(()=>{
    if(!owned||!nativeState?.revision||busy)return
    let active=true
    void apiClient.getProtocolSource(runId).then(saved=>{if(active)setCheckpoint(saved.workbench)}).catch(reason=>{if(active)setError((reason as Error).message)})
    return()=>{active=false}
  },[nativeState?.revision,owned,busy,runId])

  useEffect(() => {
    if (title) openTab?.({ id: `protocol-workbench:${runId}`, kind: 'protocol-workbench', runId, title: `Protocol · ${title}` }, true)
  }, [openTab, runId, title])

  useEffect(() => {
    setSource(null)
    const id = checkpoint?.sourceId
    if (!id) return
    let version = 0
    const refresh = () => {
      const request = ++version
      apiClient.getRecord(id).then(record => {
        if (version === request) setSource(record.payload as SourceView)
      }).catch(reason => {
        if (version !== request) return
        operation.current++
        saving.current = false
        setBusy(false)
        setSearching(false)
        setPreview(undefined)
        setSource(null)
        setEvidencePage(null)
        setLoadError(reason instanceof Error ? reason.message : 'Could not load the saved source')
      })
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => { version++; window.removeEventListener('focus', refresh) }
  }, [checkpoint?.sourceId])

  // Reload observes an in-flight acquisition; it never starts one. An explicit
  // Resume joins the operation or recovers a saved document after restart.
  useEffect(() => {
    if (checkpoint?.status !== 'acquiring' || busy) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      apiClient.getProtocolSource(runId).then(saved => { if (!cancelled) setCheckpoint(saved.workbench) })
        .catch(reason => { if (!cancelled) setError(reason instanceof Error ? reason.message : 'Could not refresh source status') })
    }, 1500)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [checkpoint, busy, runId])

  const accepted = drafting && !busy && !authoringBusy && !authoring?.stale && !authoring?.unsavedEdits &&
    authoring?.source.id === checkpoint?.sourceId && authoring?.acceptance?.status === 'accepted' &&
    authoring.acceptance.attached ? authoring.acceptance.compiled?.result : undefined
  const context = useMemo<AiContext>(() => ({
    surface: 'ingestion',
    summary: `Protocol source workbench for ${title ?? runId}. ${busy ? 'Source acquisition is in progress.' : checkpoint?.status === 'ready' ? 'Source saved; ready for extraction review.' : 'Choose a source by search or upload.'}`,
    surfaceContext: { runId, ...(owned&&checkpoint?{recordId:checkpoint.recordId}:{}),
      attachedProtocol: accepted?.procedureId && accepted.runId === runId && accepted.procedureRevisionRef?.id && authoring?.preview ? {
        recordId: accepted.procedureId, revisionRef: accepted.procedureRevisionRef, readOnly: true,
        steps: authoring.preview.draft.steps.map((step,i)=>({stepId:step.stepId,ordinal:step.ordinal??i+1,label:step.label??step.stepId,kind:step.kind})),
        ...((authoring.preview.draft.roles as Record<string,unknown>)??{}),
      } : owned&&!busy&&!authoringBusy&&!authoring?.stale&&authoring?.preview ? {recordId:checkpoint?.recordId,sha:authoring.token,steps:authoring.preview.draft.steps.map((step,i)=>({stepId:step.stepId,ordinal:step.ordinal??i+1,label:step.label??step.stepId,...(step.kind?{kind:step.kind}:{})})),...((authoring.preview.draft.roles as Record<string,unknown>)??{})} : null,
      sourceDiscovery: drafting ? undefined : { purpose:'protocol', query },
      mode: drafting ? 'protocol-drafting' : 'protocol-source-acquisition', sourceId: busy ? null : checkpoint?.sourceId ?? null, selection: busy ? null : checkpoint?.selection ?? null, status: busy ? 'acquiring' : checkpoint?.status ?? 'choose-source',
      workstateBindings: !authoring?.stale && !authoring?.unsavedEdits && authoring?.acceptance?.status === 'accepted' && authoring.acceptance.compiled ? { protocolHandoff: { runId, savedReviewId: authoring.acceptance.compiled.draftId, attach: true } } : null,
      authoring: drafting && authoring && authoring.source.id === checkpoint?.sourceId ? {
        localMethodEnabled: authoring.localMethodEnabled, localMethodReview: authoring.localMethodReview,
        unsavedEdits: authoring.unsavedEdits, phase: authoring.authoring?.phase, questions: authoring.questions, choices: authoring.choices, draft: authoring.preview?.draft, familyStepCount: authoring.family?.steps.length, stale: authoring.stale,
        acceptance: authoring.acceptance ? { status: authoring.acceptance.status, attached: authoring.acceptance.attached, savedReviewId: authoring.acceptance.compiled?.draftId, result: authoring.acceptance.compiled?.result } : null } : null,
      source: !busy && source ? { title: source.title, provenance: source.source, text: source.extractedText?.map(page => `[Page ${page.pageNumber}]\n${page.text}`).join('\n\n').slice(0, 12000) } : null },
  }), [title, runId, checkpoint, source, busy, drafting, authoring,owned,authoringBusy,query,accepted])

  async function search(web = false) {
    const q = query.trim()
    if (q.length < 2 || searching || saving.current) return
    if (linkInSearch(q)) {
      setError('Use public search words here. To add a linked document, download it and upload the file.')
      return
    }
    const requestId = ++operation.current
    const next = new URLSearchParams(params)
    next.set('q', q)
    setParams(next, { replace: true })
    setSearching(true)
    setError(null)
    try {
      setUnavailable(false); setSavedMatches([]); setPlan(undefined); setSearched(false); setResults([])
      if (!web) {
        const local = await findSaved(q).catch(() => null)
        if (operation.current !== requestId || !mounted.current || activeRunId.current !== runId) return
        if (!local) { setUnavailable(true); return }
        if (local.length) {setSavedMatches(local); return}
      }
      const response = await apiClient.searchGraphLemurVendorPdfs({ q, limit: 12, purpose: 'protocol' })
      if (operation.current === requestId && mounted.current && activeRunId.current === runId) setPlan(response.discovery)
      if (operation.current === requestId && mounted.current && activeRunId.current === runId) { setResults(response.items); setSearched(true) }
    } catch (reason) { if (operation.current === requestId && mounted.current && activeRunId.current === runId) setError(reason instanceof Error ? reason.message : 'Search failed') }
    finally { if (operation.current === requestId && mounted.current && activeRunId.current === runId) setSearching(false) }
  }

  function stopWaiting() {
    operation.current++
    saving.current = false
    setBusy(false)
    setSearching(false)
    setPreview(undefined)
    setError(busy ? 'Stopped waiting. A submitted upload may still finish. Reload to check its status.' : null)
  }

  async function acquire(input: ProtocolSourceRequest | File) {
    if (saving.current || searching) return
    saving.current = true
    const requestId = ++operation.current
    const current = () => mounted.current && activeRunId.current === runId && operation.current === requestId
    setBusy(true)
    setError(null)
    try {
      let request: ProtocolSourceRequest
      if (input instanceof File) {
        if (input.type === 'application/pdf' && typeof URL.createObjectURL === 'function') {
          setPreview(URL.createObjectURL(input))
        }
        const prior = checkpoint && checkpoint.status !== 'ready'
          && (checkpoint.status === 'needs-upload' || checkpoint.selection.method === 'upload') ? checkpoint.selection : null
        const contentBase64 = await readFile(input)
        if (!current()) return
        request = { method:'upload', fileName:input.name, contentBase64,
          ...(query.trim() ? {query:query.trim()} : {}),
          ...(prior?.url ? {url:prior.url} : {}),
          ...(prior?.title ? {title:prior.title} : {}),
          ...(prior?.vendor ? {vendor:prior.vendor} : {}) }
      } else request = input
      const saved = owned && task
        ? await task.native(scope => apiClient.acquireProtocolSource(runId, {...request,task:scope}))
        : await apiClient.acquireProtocolSource(runId, request)
      if (current()) { setCheckpoint(saved.workbench); setChoosing(false) }
    } catch (reason) {
      if (current()) setError(reason instanceof Error ? reason.message : 'Source acquisition failed')
    } finally {
      if (current()) { saving.current = false; setBusy(false); setPreview(undefined) }
    }
  }

  const selectVisible = !checkpoint || checkpoint.status !== 'ready' || choosing
  return <>
    {owned?<TaskSurfaceContext summary={context.summary} fields={context.surfaceContext} />:<SurfaceChatBridge host="protocol-workbench" base={{ context, scope: runId }} />}
    <AppShell brand="Protocol workbench" layout="workspace" topbarTabs={<WorkspaceTabStrip />} rightPaneHasChat rightPane={<HarnessChatPane />} leftPane={
      <main className="protocol-workbench" data-testid="protocol-workbench" data-journey-board="protocol-workbench" tabIndex={-1}>
        <header>
          {owned?<button type="button" onClick={()=>task?.defer()}>Return to conversation</button>:<Link to={`/runs/${encodeURIComponent(runId)}`} onClick={(event: MouseEvent<HTMLAnchorElement>) => {
            if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
              openTab?.({ id: `run:${runId}`, kind: 'run', runId, title: title ?? runId }, true)
            }
          }}>Return to run</Link>}
          <h1>{reviewingLocal ? 'Review lab method' : 'Protocol workbench'}</h1><HistoryAndSources includeWorkingTask={owned} target={{kind:"record",id:runId}}/>
          {title && <p className="protocol-workbench__run">For <strong>{title}</strong> <span>{runId}</span></p>}
          <p>{reviewingLocal ? 'Review what differs from the source. Changes remain local to this method.' : 'Choose a source, select its procedure, and review a protocol draft for this run.'}</p>
        </header>
        <ol className="protocol-workbench__steps" aria-label="Protocol progress">
          <li aria-current={!drafting ? 'step' : undefined}>1. {labels.source}</li>
          <li aria-current={drafting && !authoring?.preview ? 'step' : undefined}>2. {labels.choices}</li>
          <li aria-current={drafting && authoring?.preview ? 'step' : undefined}>3. {reviewingLocal ? labels.local : labels.draft}</li>
        </ol>
        {loadError ? (/unavailable|not found|not_found|unauthenticated|forbidden/i.test(loadError) ? (
          // M3 independent review F3: the workbench dead-ends here for users
          // without read access to the run. Explain whose access governs and
          // offer the two honest recoveries instead of a bare error string.
          <section data-testid="workbench-run-unavailable" role="alert">
            <p>{loadError}</p>
            <p>The protocol workbench opens only for runs the current user can read. The seeded runs belong to their creator, so workbench access follows the run's read policy.</p>
            <p>Recovery: switch to the run's creator from the user menu in the header, or <Link to={`/runs/${encodeURIComponent(runId)}`}>return to the run workspace</Link> to continue with the bindings already attached.</p>
          </section>
        ) : <p role="alert">{loadError}</p>) : !title ? <p role="status">Loading run and saved source…</p> : <>
          {error && <p role="alert">{error}</p>}
          {busy && <p role="status">Saving source… You can reopen this workbench to check progress.</p>}
          {(busy || searching) && <button type="button" onClick={stopWaiting}>{busy ? 'Stop waiting' : 'Cancel search'}</button>}
          {preview && <SourcePdfPage key={preview} title="Local PDF preview" url={preview} page={1} />}
          {checkpoint && checkpoint.status !== 'ready' && <section className="protocol-workbench__status" aria-label="Selected source">
            <h2>{checkpoint.selection.title ?? checkpoint.selection.fileName ?? 'Selected source'}</h2>
            {checkpoint.selection.url && <a href={checkpoint.selection.url} target="_blank" rel="noreferrer">Open source in browser</a>}
            <p>{checkpoint.status === 'acquiring' ? 'Acquisition is in progress. Resume safely if it was interrupted.' : checkpoint.error}</p>
            {checkpoint.selection.method === 'url' && checkpoint.status !== 'needs-upload' && <button type="button" disabled={busy} onClick={() => acquire(checkpoint.selection)}>{checkpoint.status === 'acquiring' ? 'Resume acquisition' : 'Retry acquisition'}</button>}
            {checkpoint.selection.method === 'upload' && <p>Choose the same file again to resume the upload.</p>}
            {checkpoint.status === 'needs-upload' && <p>Download this document in your browser, then use Upload a document below.</p>}
          </section>}
          {selectVisible && <section data-journey-board="add-source" tabIndex={-1} aria-label="Choose a protocol source">
            <h2>{sourceJourney.title}</h2>
            <form className="protocol-workbench__search" onSubmit={event => { event.preventDefault(); void search() }}>
              <label htmlFor="protocol-source-query">Search by kit, vendor or protocol</label>
              <div><input id="protocol-source-query" type="search" maxLength={500} disabled={busy||authoringBusy||searching} value={query} onChange={event => {
                  setQuery(event.target.value); setUnavailable(false); setSavedMatches([]); setPlan(undefined)
                  if (searched) { setSearched(false); setResults([]) }
                }} data-testid="vendor-pdf-search-input" />
                <button type="submit" disabled={searching || busy || query.trim().length < 2} data-testid="vendor-pdf-search-submit">{searching ? 'Searching…' : 'Search'}</button></div>
            </form>
            <p>Search saved titles first. If none match, your words and protocol document type go to Exa.</p>
            <SavedMatches unavailable={unavailable} items={savedMatches} disabled={busy||searching} web={()=>void search(true)} open={existingId=>void acquire({method:'existing',existingId})} />
            <SearchDetails info={plan}/>
            <p>Or bring a document you already have.</p>
            <input ref={fileInput} aria-label="Protocol source file" type="file" hidden accept=".pdf,.docx,.doc,.rtf,.md,.markdown,.txt,.html,.htm,.xlsx,.xls,.csv,.png,.jpg,.jpeg,.tif,.tiff,.webp" onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void acquire(file) }} />
            <button type="button" disabled={busy || searching} onClick={() => fileInput.current?.click()}>Upload a document</button>
            {searched && !results.length && <p>No sources found. Try another search or upload a document.</p>}
            <div className="protocol-workbench__results">{results.map(result => <article key={result.url}>
              <h3>{result.title || result.url}</h3>
              <p>{result.vendor || new URL(result.url).hostname}</p>
              {result.snippet && <p className="protocol-workbench__excerpt">{result.snippet}</p>}
              <a href={result.url} target="_blank" rel="noreferrer">View original</a>{' '}
              <button type="button" disabled={busy} onClick={() => acquire({ method: 'url', url: result.url, ...(result.title ? { title: result.title } : {}), ...(result.vendor ? { vendor: result.vendor } : {}), query: query.trim() })}>Use this source</button>
            </article>)}</div>
          </section>}
          {drafting && checkpoint?.sourceId && !busy && <ProtocolDraftingPanel key={`${runId}:${checkpoint.sourceId}:${loadedReply??""}`} runId={runId} owned={owned} reviewingLocal={reviewingLocal} onGotoPage={gotoPage} onContext={setAuthoring} onBusy={setAuthoringBusy} />}
          {checkpoint?.status === 'ready' && !source && !error && <p role="status">Loading saved source…</p>}
          {source && checkpoint?.sourceId && <section data-testid="protocol-source-preview">
            <div className="protocol-workbench__source-heading"><div><h2>{source.title ?? 'Selected document'}</h2><p>Saved source · {source.source?.vendor ?? source.source?.originalFileName ?? source.file?.file_name ?? checkpoint.sourceId}</p></div>
              <div className="protocol-workbench__source-actions">
                {sourceJourney.canDraft && !busy && !drafting && !choosing && <Link className="protocol-workbench__continue" onClick={()=>{if(owned)setStage('draft')}} to={journey.workbench.route.replace(':runId', encodeURIComponent(runId)) + '?' + draftParams}>Continue to extraction</Link>}
                <button type="button" disabled={busy || authoringBusy} onClick={() => { setChoosing(value => !value); if(owned)setStage('source'); const next = new URLSearchParams(params); next.set('stage', 'source'); setParams(next) }}>{choosing ? 'Keep this source' : 'Choose another source'}</button>
              </div></div>
            {source.source?.url && <a href={source.source.url} target="_blank" rel="noreferrer">View original source</a>}
            {!!source.extractedText?.length && <SourceMatches key={checkpoint.sourceId} pages={source.extractedText}
              partial={!!source.extractionDiagnostics?.length} open={gotoPage} />}
            <details ref={evidence} open={!drafting || evidencePage !== null} className="protocol-workbench__source-evidence"><summary>Source document and text</summary>
            {evidencePage !== null && <section aria-label="Selected evidence" aria-live="polite">
              <h3>Page {evidencePage}</h3>
              <pre>{source.extractedText?.find(page => page.pageNumber === evidencePage)?.text || 'Check this page in the original document.'}</pre>
            </section>}
            {source.file?.media_type === 'application/pdf' && <SourcePdfPage key={checkpoint.sourceId+':'+(evidencePage ?? 1)} title="Saved source document" url={apiClient.vendorPdfBlobUrl(checkpoint.sourceId)} page={evidencePage ?? 1} />}
            {source.file?.media_type?.startsWith('image/') && <img className="protocol-workbench__document" alt="Saved source document" src={apiClient.vendorPdfBlobUrl(checkpoint.sourceId)} />}
            <h3>Source text</h3>
            {source.extractedText?.some(page => page.text.trim()) ? source.extractedText.map(page => <section key={page.pageNumber}><h4>Page {page.pageNumber}</h4><pre>{page.text}</pre></section>) : <p>No readable text was found. Review the stored document or choose another source.</p>}
            {source.extractionDiagnostics?.map((item, index) => <p role="status" key={index}>{item.message}</p>)}
            </details>
            <footer><p>This source is saved for the run. Drafts remain separate from protocol acceptance and run attachment.</p></footer>
          </section>}
        </>}
      </main>
    } />
  </>
}

function SourceMatches({pages, partial, open}: {
  pages: NonNullable<SourceView['extractedText']>
  partial: boolean
  open: (page: number) => void
}) {
  const [term, setTerm] = useState('')
  const query = term.trim().toLowerCase()
  const incomplete = partial || pages.some((page,i) => !page.text.trim() || page.pageNumber !== i+1)
  const matches = useMemo(() => {
    const results = []
    if (query) for (const page of pages) {
      const at = page.text.toLowerCase().indexOf(query)
      if (at < 0) continue
      results.push({page:page.pageNumber, excerpt:page.text.slice(Math.max(0,at-45),at+query.length+65)})
      if (results.length === 21) break
    }
    return results
  }, [pages, query])
  return <section className="protocol-workbench__matches" aria-label="Find evidence">
    <label>Find in source text <input type="search" maxLength={200} value={term} onChange={event=>setTerm(event.target.value)} /></label>
    <p role="status">{incomplete && 'Partial text available. Check the original for missing pages. '}
      {query && (!matches.length ? 'No matches in the available text.' : matches.length > 20 ? 'Showing the first 20 matching pages.' : matches.length === 1 ? '1 matching page.' : matches.length+' matching pages.')}
    </p>
    {matches.slice(0,20).map(match => <button type="button" key={match.page} onClick={()=>open(match.page)}>
      <strong>Page {match.page}</strong> {match.excerpt}
    </button>)}
  </section>
}
