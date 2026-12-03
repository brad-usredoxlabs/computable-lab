import {HistoryAndSources} from '../shared/provenance/HistoryAndSources';
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { AppShell } from '../shared/shell'
import { WorkspaceTabStrip } from '../shared/shell/WorkspaceTabStrip'
import { SurfaceChatBridge } from '../shared/shell/SurfaceChatBridge'
import { useOptionalOpenTabs } from '../shared/shell/OpenTabsContext'
import { apiClient, type GraphLemurPdfSearchResult, type ProtocolSourceCheckpoint, type ProtocolSourceRequest } from '../shared/api/client'
import type { AiContext } from '../types/aiContext'
import { HarnessChatPane } from '../agent/HarnessChatPane'
import { ProtocolDraftingPanel } from './ProtocolDraftingPanel'
import type { ProtocolAuthoringView } from '../types/protocolWorkbench'
import {useAgentTask} from '../agent/AgentTaskProvider'
import {TaskSurfaceContext} from '../agent/TaskSurfaceContext'
import {CreationFieldsProvider} from '../collections/CreationFieldsContext'
import {useCreationField} from '../collections/useCreationField'
import './ProtocolWorkbenchPage.css'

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
  const current=task?.view?.state.tasks.find(t=>t.taskId===task.view?.state.activeTaskId),action=current?.actions.find(a=>a.actionId===current.currentActionId)
  if(id&&(!task?.interaction||task.view?.state.conversationId!==id||action?.adapterId!=='protocol-workbench'))return <AppShell brand="Protocol workbench" layout="workspace" topbarTabs={<WorkspaceTabStrip />} rightPaneHasChat rightPane={<HarnessChatPane />} leftPane={<p role="status">Restoring protocol task…</p>} />
  if(id&&task?.interaction)return <CreationFieldsProvider values={(task.interaction.workingValues.fields??{}) as Record<string,unknown>} change={async(key,value)=>{task.beginEdit();await task.update(values=>({fields:{...(values.fields as Record<string,unknown>??{}),[key]:value}}))}}><ProtocolWorkbenchContent key={task.interaction.actionId} owned /></CreationFieldsProvider>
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
  const [results, setResults] = useCreationField<GraphLemurPdfSearchResult[]>(attempt,'results',[])
  const [searched, setSearched] = useCreationField(attempt,'searched',false)
  const [searching, setSearching] = useState(false)
  const [busy, setBusy] = useState(false)
  const [choosing, setChoosing] = useCreationField(attempt,'choosing',false)
  const [stage,setStage]=useCreationField(attempt,'stage',params.get('stage')??'')
  const [authoring, setAuthoring] = useState<ProtocolAuthoringView | null>(null)
  const [authoringBusy, setAuthoringBusy] = useState(false)
  const [evidencePage, setEvidencePage] = useState<number | null>(null)
  const evidence = useRef<HTMLDetailsElement>(null)
  const nativeState=task?.interaction?.workingValues.nativeState as {revision?:string}|undefined
  const fileInput = useRef<HTMLInputElement>(null)
  const mounted = useRef(true)
  const activeRunId = useRef(runId)
  activeRunId.current = runId
  const openTab = useOptionalOpenTabs()?.openTab
  const displayedStage=owned?stage:params.get('stage')
  const drafting = displayedStage === 'draft' || (displayedStage !== 'source' && !!checkpoint?.authoring)
  const draftParams = new URLSearchParams(params)
  draftParams.set('stage', 'draft')
  const gotoPage = useCallback((page: number) => {
    setEvidencePage(page)
    if (evidence.current) { evidence.current.open = true; evidence.current.scrollIntoView({ block: 'start', behavior: 'smooth' }) }
  }, [])
  useEffect(() => { setAuthoring(null); setEvidencePage(null) }, [checkpoint?.sourceId])

  useEffect(() => {
    mounted.current = true
    let cancelled = false
    setTitle(null)
    setLoadError(null)
    setError(null)
    setBusy(false)
    setSearching(false)
    if(!owned){setResults([]);setSearched(false);setChoosing(false)}
    setCheckpoint(null)
    setSource(null)
    Promise.all([apiClient.getRecord(runId), apiClient.getProtocolSource(runId)])
      .then(([run, saved]) => {
        if (cancelled) return
        const payload = run.payload as { title?: string }
        setTitle(payload.title ?? runId)
        setCheckpoint(saved.workbench)
      })
      .catch(reason => { if (!cancelled) setLoadError(reason instanceof Error ? reason.message : 'Could not open this run') })
    return () => { cancelled = true; mounted.current = false }
  }, [runId])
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
    if (!checkpoint?.sourceId) return
    let cancelled = false
    apiClient.getRecord(checkpoint.sourceId)
      .then(record => { if (!cancelled) setSource(record.payload as SourceView) })
      .catch(reason => { if (!cancelled) setError(reason instanceof Error ? reason.message : 'Could not load the saved source') })
    return () => { cancelled = true }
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

  const context = useMemo<AiContext>(() => ({
    surface: 'ingestion',
    summary: `Protocol source workbench for ${title ?? runId}. ${busy ? 'Source acquisition is in progress.' : checkpoint?.status === 'ready' ? 'Source saved; ready for extraction review.' : 'Choose a source by search or upload.'}`,
    surfaceContext: { runId, ...(owned&&checkpoint?{recordId:checkpoint.recordId}:{}),
      attachedProtocol: owned&&!busy&&!authoringBusy&&!authoring?.stale&&authoring?.preview ? {recordId:checkpoint?.recordId,sha:authoring.token,steps:authoring.preview.draft.steps.map((step,i)=>({stepId:step.stepId,ordinal:step.ordinal??i+1,label:step.label??step.stepId,...(step.kind?{kind:step.kind}:{})})),...((authoring.preview.draft.roles as Record<string,unknown>)??{})} : null,
      mode: drafting ? 'protocol-drafting' : 'protocol-source-acquisition', sourceId: busy ? null : checkpoint?.sourceId ?? null, selection: busy ? null : checkpoint?.selection ?? null, status: busy ? 'acquiring' : checkpoint?.status ?? 'choose-source',
      workstateBindings: !authoring?.stale && authoring?.acceptance?.status === 'accepted' && authoring.acceptance.compiled ? { protocolHandoff: { runId, savedReviewId: authoring.acceptance.compiled.draftId, attach: true } } : null,
      authoring: drafting && authoring ? { phase: authoring.authoring?.phase, questions: authoring.questions, choices: authoring.choices, draft: authoring.preview?.draft, familyStepCount: authoring.family?.steps.length, stale: authoring.stale,
        acceptance: authoring.acceptance ? { status: authoring.acceptance.status, attached: authoring.acceptance.attached, savedReviewId: authoring.acceptance.compiled?.draftId, result: authoring.acceptance.compiled?.result } : null } : null,
      source: !busy && source ? { title: source.title, provenance: source.source, text: source.extractedText?.map(page => `[Page ${page.pageNumber}]\n${page.text}`).join('\n\n').slice(0, 12000) } : null },
  }), [title, runId, checkpoint, source, busy, drafting, authoring,owned,authoringBusy])

  async function search() {
    const q = query.trim()
    if (!q) return
    const next = new URLSearchParams(params)
    next.set('q', q)
    setParams(next, { replace: true })
    setSearching(true)
    setError(null)
    try {
      const response = await apiClient.searchGraphLemurVendorPdfs({ q, limit: 12 })
      if (mounted.current && activeRunId.current === runId) { setResults(response.items); setSearched(true) }
    } catch (reason) { if (mounted.current && activeRunId.current === runId) setError(reason instanceof Error ? reason.message : 'Search failed') }
    finally { if (mounted.current && activeRunId.current === runId) setSearching(false) }
  }

  async function acquire(request: ProtocolSourceRequest) {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const saved = owned&&task ? await task.native(scope=>apiClient.acquireProtocolSource(runId,{...request,task:scope})) : await apiClient.acquireProtocolSource(runId, request)
      if (mounted.current && activeRunId.current === runId) { setCheckpoint(saved.workbench); setChoosing(false) }
    } catch (reason) { if (mounted.current && activeRunId.current === runId) setError(reason instanceof Error ? reason.message : 'Source acquisition failed') }
    finally { if (mounted.current && activeRunId.current === runId) setBusy(false) }
  }

  async function upload(file: File) {
    if (busy) return
    setBusy(true)
    try {
      // The URL belongs to this document only on the blocked-source recovery
      // path. A fresh local upload never inherits a previous source's URL.
      const prior = checkpoint && checkpoint.status !== 'ready'
        && (checkpoint.status === 'needs-upload' || checkpoint.selection.method === 'upload') ? checkpoint.selection : null
      await acquire({ method: 'upload', fileName: file.name, contentBase64: await readFile(file),
        ...(query.trim() ? { query: query.trim() } : {}),
        ...(prior?.url ? { url: prior.url } : {}),
        ...(prior?.title ? { title: prior.title } : {}),
        ...(prior?.vendor ? { vendor: prior.vendor } : {}),
      })
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not read document'); setBusy(false) }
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
          <h1>Protocol workbench</h1><HistoryAndSources includeWorkingTask={owned} target={{kind:"record",id:runId}}/>
          {title && <p className="protocol-workbench__run">For <strong>{title}</strong> <span>{runId}</span></p>}
          <p>Choose a source, select its procedure, and review a protocol draft for this run.</p>
        </header>
        <ol className="protocol-workbench__steps" aria-label="Protocol progress">
          <li aria-current={!drafting ? 'step' : undefined}>1. Source</li>
          <li aria-current={drafting && !authoring?.preview ? 'step' : undefined}>2. Procedure choices</li>
          <li aria-current={drafting && authoring?.preview ? 'step' : undefined}>3. Draft review</li>
        </ol>
        {loadError ? <p role="alert">{loadError}</p> : !title ? <p role="status">Loading run and saved source…</p> : <>
          {error && <p role="alert">{error}</p>}
          {busy && <p role="status">Saving source… You can reopen this workbench to check progress.</p>}
          {checkpoint && checkpoint.status !== 'ready' && <section className="protocol-workbench__status" aria-label="Selected source">
            <h2>{checkpoint.selection.title ?? checkpoint.selection.fileName ?? 'Selected source'}</h2>
            {checkpoint.selection.url && <a href={checkpoint.selection.url} target="_blank" rel="noreferrer">Open source in browser</a>}
            <p>{checkpoint.status === 'acquiring' ? 'Acquisition is in progress. Resume safely if it was interrupted.' : checkpoint.error}</p>
            {checkpoint.selection.method === 'url' && checkpoint.status !== 'needs-upload' && <button type="button" disabled={busy} onClick={() => acquire(checkpoint.selection)}>{checkpoint.status === 'acquiring' ? 'Resume acquisition' : 'Retry acquisition'}</button>}
            {checkpoint.selection.method === 'upload' && <p>Choose the same file again to resume the upload.</p>}
            {checkpoint.status === 'needs-upload' && <p>Download this document in your browser, then use Upload a document below.</p>}
          </section>}
          {selectVisible && <section aria-label="Choose a protocol source">
            <h2>Find a protocol document</h2>
            <form className="protocol-workbench__search" onSubmit={event => { event.preventDefault(); void search() }}>
              <label htmlFor="protocol-source-query">Search by kit, vendor or protocol</label>
              <div><input id="protocol-source-query" type="search" disabled={busy||authoringBusy} value={query} onChange={event => setQuery(event.target.value)} data-testid="vendor-pdf-search-input" />
                <button type="submit" disabled={searching || busy || !query.trim()} data-testid="vendor-pdf-search-submit">{searching ? 'Searching…' : 'Search'}</button></div>
            </form>
            <p>Or bring a document you already have.</p>
            <input ref={fileInput} aria-label="Protocol source file" type="file" hidden accept=".pdf,.docx,.doc,.rtf,.md,.markdown,.txt,.html,.htm,.xlsx,.xls,.csv,.png,.jpg,.jpeg,.tif,.tiff,.webp" onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void upload(file) }} />
            <button type="button" disabled={busy} onClick={() => fileInput.current?.click()}>Upload a document</button>
            {searched && !results.length && <p>No sources found. Try another search or upload a document.</p>}
            <div className="protocol-workbench__results">{results.map(result => <article key={result.url}>
              <h3>{result.title || result.url}</h3>
              <p>{result.vendor || new URL(result.url).hostname}</p>
              {result.snippet && <p className="protocol-workbench__excerpt">{result.snippet}</p>}
              <a href={result.url} target="_blank" rel="noreferrer">View original</a>{' '}
              <button type="button" disabled={busy} onClick={() => acquire({ method: 'url', url: result.url, ...(result.title ? { title: result.title } : {}), ...(result.vendor ? { vendor: result.vendor } : {}), query: query.trim() })}>Use this source</button>
            </article>)}</div>
          </section>}
          {drafting && checkpoint?.sourceId && !busy && <ProtocolDraftingPanel key={`${runId}:${checkpoint.sourceId}`} runId={runId} owned={owned} onGotoPage={gotoPage} onContext={setAuthoring} onBusy={setAuthoringBusy} />}
          {checkpoint?.status === 'ready' && !source && !error && <p role="status">Loading saved source…</p>}
          {source && checkpoint?.sourceId && <section data-testid="protocol-source-preview">
            <div className="protocol-workbench__source-heading"><div><h2>{source.title ?? 'Selected document'}</h2><p>Saved source · {source.source?.vendor ?? source.source?.originalFileName ?? source.file?.file_name ?? checkpoint.sourceId}</p></div>
              <div className="protocol-workbench__source-actions">
                {!busy && !drafting && <Link className="protocol-workbench__continue" onClick={()=>{if(owned)setStage('draft')}} to={`/runs/${encodeURIComponent(runId)}/protocol?${draftParams}`}>Continue to extraction</Link>}
                <button type="button" disabled={busy || authoringBusy} onClick={() => { setChoosing(value => !value); if(owned)setStage('source'); const next = new URLSearchParams(params); next.set('stage', 'source'); setParams(next) }}>{choosing ? 'Keep this source' : 'Choose another source'}</button>
              </div></div>
            {source.source?.url && <a href={source.source.url} target="_blank" rel="noreferrer">View original source</a>}
            <details ref={evidence} open={!drafting || evidencePage !== null} className="protocol-workbench__source-evidence"><summary>Source document and text</summary>
            {source.file?.media_type === 'application/pdf' && <iframe className="protocol-workbench__document" title="Saved source document" src={`${apiClient.vendorPdfBlobUrl(checkpoint.sourceId)}${evidencePage ? `#page=${evidencePage}` : ''}`} />}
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
