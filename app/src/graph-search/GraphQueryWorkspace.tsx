import { KnowledgeDatasetPanel } from '../knowledge/KnowledgeDatasetPanel'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { graphQueryCapabilities, graphQuery, planGraphQuestion, graphPlanSearch, graphSearch, type QueryCapabilities, type ComposableGraphQuery, type ComposableGraphResult, type QuestionResult, type GraphResult, type QueryScope } from '../shared/api/graphSearchClient'
import { useOptionalCurrentUser } from '../shared/identity/CurrentUserProvider'
import { getCurrentUserId } from '../shared/api/base'
import { SURFACE_AI_REQUEST_EVENT, surfaceAiPrompt, type SurfaceContext } from '../shared/context/SurfaceContext'
import { useOptionalAiPanel } from '../shared/context/AiPanelContext'
import { GraphQueryResults } from './GraphQueryResults'
import { GraphSearchTable } from './GraphSearchTable'
import { GraphSearchPlateView } from './GraphSearchPlateView'
import { groupByPlate } from './wellNodes'
import { selectionContext } from './queryPresentation'
import './GraphQueryWorkspace.css'
import './GraphSearchPage.css'
type Mode = 'question' | 'structured' | 'legacy'
interface Draft { version: 1; text: string; mode: Mode; structured: string; scopeType: string; scopeId: string; query?: ComposableGraphQuery; filter: string; column: string; selected: string[]; scroll: number }
const empty = (): Draft => ({ version: 1, text: '', mode: 'question', structured: '', scopeType: '', scopeId: '', filter: '', column: '', selected: [], scroll: 0 })
function restore(key: string | null): Draft { try { const raw = key && sessionStorage.getItem(key); if (raw && raw.length <= 65536) { const value = JSON.parse(raw); if (value.version === 1) return { ...empty(), ...value } } } catch { } return empty() }
export interface GraphQueryWorkspaceProps { initialQuestion?: string; initialQuery?: ComposableGraphQuery; storageKey?: string; scope?: Pick<QueryScope, 'type' | 'id'>; selectedRecordIds?: string[]; onQuestionRun?: (question: string) => void }
/** The single Find workflow, shared by the routed page and contextual dialog.
 * Only working inputs are retained locally; every restored row is reauthorized. */
export function GraphQueryWorkspace(props: GraphQueryWorkspaceProps) { const user = useOptionalCurrentUser(), actor = user ? user.currentUserId : getCurrentUserId(); return <FindSession key={JSON.stringify([actor, props.storageKey])} {...props} actor={actor} /> }
function FindSession({ initialQuestion, initialQuery, storageKey = 'global', scope: initialScope, selectedRecordIds, onQuestionRun, actor }: GraphQueryWorkspaceProps & { actor: string | null }) {
  const panel = useOptionalAiPanel()
  const personalEntry=initialQuestion?.trim().toLowerCase()==='my knowledge'
  const storage = actor ? `find:${actor}:${storageKey}` : null, initial = useRef(restore(storage)).current
  const [text, setText] = useState(initialQuestion ?? initial.text), [mode, setMode] = useState<Mode>(initialQuery ? 'structured' : initialQuestion ? 'question' : initial.mode), [structured, setStructured] = useState(initialQuery ? JSON.stringify(initialQuery, null, 2) : initial.structured), [scopeType, setScopeType] = useState(initialScope?.type ?? (personalEntry ? '' : initial.scopeType)), [scopeId, setScopeId] = useState(initialScope?.id ?? (personalEntry ? '' : initial.scopeId))
  const [capabilities, setCapabilities] = useState<QueryCapabilities | null>(null), [capabilityError, setCapabilityError] = useState(''), [result, setResult] = useState<ComposableGraphResult | null>(null), [legacy, setLegacy] = useState<GraphResult | null>(null), [query, setQuery] = useState<ComposableGraphQuery | undefined>(initialQuery ?? initial.query), [questionState, setQuestionState] = useState<QuestionResult | null>(null), [interpretation, setInterpretation] = useState(''), [executed, setExecuted] = useState('')
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [stale, setStale] = useState(false), [notice, setNotice] = useState(''), [selected, setSelected] = useState<Set<string>>(new Set(initial.selected)), [filter, setFilter] = useState(initial.filter), [column, setColumn] = useState(initial.column), [goal, setGoal] = useState('Explain the selected results'), [page, setPage] = useState(0)
  const root = useRef<HTMLDivElement>(null), generation = useRef(0), controller = useRef<AbortController>(), lastAuto = useRef(''), submitted = useRef<string | null>(null), cursors = useRef<Array<string | undefined>>([undefined]), restoreScroll = useRef(initial.scroll), lastScroll = useRef(initial.scroll), loaded = useRef(false)
  useEffect(() => { let active = true; void graphQueryCapabilities().then(value => { if (active) setCapabilities(value) }).catch(() => { if (active) setCapabilityError('Query capabilities are unavailable. Find still checks access when you submit a question.') }); return () => { active = false; generation.current++; controller.current?.abort(); lastAuto.current = ''; submitted.current = null } }, [])
  const remember = useRef<() => void>(() => { })
  remember.current = () => { if (!storage) return; try { const value: Draft = { version: 1, text, mode, structured, scopeType, scopeId, ...(query ? { query: { ...query, ...(query.page ? { page: { size: query.page.size } } : {}) } } : {}), filter, column, selected: [...selected], scroll: root.current?.scrollTop ?? lastScroll.current }; const raw = JSON.stringify(value); if (raw.length <= 65536) sessionStorage.setItem(storage, raw) } catch { } }
  useEffect(() => { remember.current() }, [text, mode, structured, scopeType, scopeId, query, filter, column, selected])
  useLayoutEffect(() => { if ((result || legacy) && restoreScroll.current) { root.current?.scrollTo?.(0, restoreScroll.current); if (root.current) root.current.scrollTop = restoreScroll.current; lastScroll.current = restoreScroll.current; restoreScroll.current = 0 } }, [result, legacy])
  useEffect(() => () => remember.current(), [])
  const fail = (cause: unknown) => { const code = (cause as { code?: string })?.code; if (['unauthenticated', 'source-unavailable', 'index-not-current', 'version-not-admitted'].includes(code ?? '')) { setResult(null); setLegacy(null); setSelected(new Set()) } setError(cause instanceof Error ? cause.message : 'The query is unavailable. Refine the question or refresh the sources.'); setStale(true) }
  const execute = useCallback(async (input: { question?: string; query?: ComposableGraphQuery; legacy?: boolean; ids?: string[]; page?: number }) => {
    controller.current?.abort(); const abort = new AbortController(); controller.current = abort; const current = ++generation.current; if (input.question !== undefined) { submitted.current = input.question; onQuestionRun?.(input.question) } setBusy(true); setError(''); setNotice(''); setQuestionState(null); setStale(true)
    try {
      if (input.legacy) { const planned = await graphPlanSearch(input.question ?? '', abort.signal), found = await graphSearch(planned.query, abort.signal); if (current !== generation.current) return; setLegacy({ ...found, explain: planned.explain }); setResult(null); setInterpretation(planned.explain); setExecuted(input.question ?? ''); setSelected(new Set()); setStale(false); return }
      let compiled = input.query, found: ComposableGraphResult | undefined, explain = ''
      if (!compiled) {
        if (scopeType && !scopeId.trim()) throw new Error('Enter the saved scope ID or choose all accessible sources.')
        const value = await planGraphQuestion({ queryVersion: 2, text: input.question ?? '', ...(scopeType ? { scope: { type: scopeType as QueryScope['type'], id: scopeId.trim() } } : {}), ...((input.ids ?? selectedRecordIds)?.length ? { selectedRecordIds: input.ids ?? selectedRecordIds } : {}) }, abort.signal)
        if (current !== generation.current) return; setQuestionState(value)
        if (value.status !== 'ready') { if (value.status === 'unavailable') { setResult(null); setLegacy(null); setSelected(new Set()) } setError(value.message); return }
        compiled = value.query; explain = value.explain; if (value.result) { if ('error' in value.result) throw Object.assign(new Error(value.result.error.message), { code: value.result.error.code }); found = value.result }
      }
      if (!found) found = await graphQuery(compiled, abort.signal)
      if (current !== generation.current) return
      if (!found) throw new Error('No query result was returned.')
      setResult(found); setLegacy(null); setQuery(compiled); setStructured(JSON.stringify({ ...compiled, ...(compiled.page ? { page: { size: compiled.page.size } } : {}) }, null, 2)); setInterpretation(found.interpretation ?? explain); setExecuted(input.question ?? 'Structured query'); setStale(false)
      if (!loaded.current) { setSelected(previous => new Set([...previous].filter(key => found!.rows.some(row => row.key === key)))); loaded.current = true } else setSelected(new Set())
      if (input.page === undefined) { cursors.current = [undefined]; setPage(0) } else setPage(input.page)
    } catch (cause) { if (current === generation.current && !abort.signal.aborted) fail(cause) } finally { if (current === generation.current) setBusy(false) }
  }, [scopeType, scopeId, selectedRecordIds, onQuestionRun])
  useEffect(() => { const key = JSON.stringify([initialQuestion, initialQuery]); if (lastAuto.current === key) return; lastAuto.current = key; if (initialQuestion !== undefined && initialQuestion === submitted.current) return; if (initialQuery) void execute({ query: initialQuery }); else if (initialQuestion?.trim()) void execute({ question: initialQuestion.trim() }); else if (initial.query) void execute({ query: { ...initial.query, ...(initial.query.page ? { page: { size: initial.query.page.size } } : {}) } }) }, [initialQuestion, initialQuery, execute, initial])
  const paperQuery=query?.match.nodes.some(n=>['claim','semantic-binding','paper-source','assertion'].includes(n.kind))
  useEffect(()=>{
    if(!paperQuery||!query)return
    const refresh=()=>{setResult(null);setSelected(new Set());void execute(executed&&executed!=='Structured query'?{question:executed}:{query})}
    window.addEventListener('focus',refresh)
    return ()=>window.removeEventListener('focus',refresh)
  },[paperQuery,query,executed,execute])
  function cancel() { generation.current++; controller.current?.abort(); setBusy(false); setNotice('Search cancelled.'); setStale(Boolean(result || legacy)) }
  function submit() { if (mode === 'structured') { try { submitted.current = ''; onQuestionRun?.(''); void execute({ query: JSON.parse(structured) }) } catch { setError('The structured query must be valid JSON.') } } else if (text.trim()) void execute({ question: text.trim(), legacy: mode === 'legacy' }) }
  function next(index: number) { if (!query || !result) return; const cursor = index > page ? result.nextCursor : cursors.current[index]; if (index > page) cursors.current[index] = cursor; void execute({ query: { ...query, page: { size: query.page?.size ?? capabilities?.catalog.defaults.pageSize ?? 50, ...(cursor ? { cursor } : {}) } }, page: index }) }
  const toggle = (key: string) => setSelected(previous => { const value = new Set(previous); value.has(key) ? value.delete(key) : value.add(key); return value }), selectAll = (keys: string[], select: boolean) => setSelected(previous => { const value = new Set(previous); for (const key of keys) select ? value.add(key) : value.delete(key); return value })
  const references = result?.columns.filter(c => c.type === 'reference') ?? [], chosen = result?.rows.filter(row => selected.has(row.key)) ?? [], selectedReferences = chosen.filter(row => row.values[column]?.type === 'reference')
  function deliver(ctx: SurfaceContext) { const chat = panel?.chat; if (chat && !chat.isStreaming && !chat.isAccepting) { chat.sendPrompt(surfaceAiPrompt(ctx)); setNotice('Selection sent to the current conversation.') } else setNotice(chat ? 'The conversation is busy. Your selection is retained.' : 'No conversation is ready. Your selection is retained.'); window.dispatchEvent(new CustomEvent(SURFACE_AI_REQUEST_EVENT, { detail: { ctx, handled: Boolean(chat && !chat.isStreaming && !chat.isAccepting) } })) }
  function askAi() { if (!result || !column || !selectedReferences.length) return; deliver(selectionContext(selectedReferences, column, goal.trim() || 'Explain the selected results', capabilities?.catalog)) }
  const examples = capabilities?.catalog.experience.examples as Array<{ label: string; text: string }> | undefined, scopes = capabilities?.catalog.experience.scopeTypes as string[] | undefined
  return <div ref={root} className="graph-query-workspace" onScroll={() => { lastScroll.current = root.current?.scrollTop ?? lastScroll.current; remember.current() }} data-testid="graph-search-page">
    <header>
      <h1>Find</h1><a href="/find?q=My%20knowledge">My knowledge</a>
      <p>Ask about your lab information, inspect its sources, and refine the question.</p>
    </header>
    {personalEntry && <KnowledgeDatasetPanel/>}
    <form onSubmit={event => { event.preventDefault(); submit() }}>
      <label htmlFor={`${storageKey}-question`}>Question</label>
      <div className="query-question">
        <input id={`${storageKey}-question`} value={text} onChange={event => setText(event.target.value)} placeholder={examples?.[0]?.text ?? 'Ask a question about the recorded lab information'} data-testid="graph-search-input" />
        <button type="submit" className="query-primary" disabled={mode === 'structured' ? !structured.trim() : !text.trim()} data-testid="graph-search-submit">Find</button>{busy && <button type="button" onClick={cancel}>Cancel search</button>}</div>
    </form>{!result && !legacy && examples && <div className="query-examples">{examples.map(example =>
      <button type="button" key={example.text} onClick={() => { setMode('question'); setText(example.text); void execute({ question: example.text }) }}>{example.label}</button>)}</div>}<details className="query-options">
      <summary>Scope and query options</summary>
      <label>Search mode<select value={mode} onChange={event => setMode(event.target.value as Mode)}>
        <option value="question">Question</option>
        <option value="structured">Structured query</option>
        <option value="legacy">Legacy wells and measurements</option>
      </select>
      </label>{mode === 'structured' && <label>Structured query JSON<textarea value={structured} onChange={event => setStructured(event.target.value)} rows={10} />
      </label>}<label>Scope<select value={scopeType} onChange={event => setScopeType(event.target.value)}>
        <option value="">All accessible sources</option>{scopes?.map(type =>
          <option key={type} value={type}>{type}</option>)}</select>
      </label>{scopeType && <label>Saved scope ID<input value={scopeId} onChange={event => setScopeId(event.target.value)} />
      </label>}{capabilityError && <p>{capabilityError}</p>}</details>{busy && <p role="status">Finding matching lab information…</p>}{stale && (result || legacy) && <p className="query-gap">Previous results for “{executed}”. {busy ? 'An updated question is running.' : 'These do not answer the new question.'}</p>}{error && <p className="query-error" role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}{questionState && questionState.status === 'clarification' && questionState.choices?.map(choice =>
        <button type="button" key={choice.id} onClick={() => { const amended = text.replace(JSON.stringify(choice.label), choice.id); setText(amended); void execute({ question: amended, ids: [choice.id] }) }}>{choice.label} · {choice.id}</button>)}{result && <>
          <p className="query-interpretation">Results for “{executed}”. Columns: {result.columns.map(c => c.label).join(", ")}. Connections describe recorded sources. {query?.scope ? `Scope: ${query.scope.type} ${query.scope.id}.` : 'All accessible sources.'}</p>
          {paperQuery&&questionState&&'explain' in questionState&&<p>{questionState.explain}</p>}
          <label>Filter displayed rows<input value={filter} onChange={event => { setFilter(event.target.value); setSelected(new Set()) }} />
          </label>
          <GraphQueryResults result={result} capabilities={capabilities} selected={selected} onSelect={toggle} onSelectAll={selectAll} filter={filter} disabled={busy || stale} />
          <nav aria-label="Result pages">
            <button type="button" disabled={!page || busy || stale} onClick={() => next(page - 1)}>Previous page</button>
            <span>Page {page + 1}</span>
            <button type="button" disabled={!result.nextCursor || busy || stale} onClick={() => next(page + 1)}>Next page</button>
          </nav>
          <section className="query-selection" aria-label="Use query selection">
            <p>{selected.size} selected rows on this page.</p>
            <label>Use entities from column<select value={column} onChange={event => setColumn(event.target.value)}>
              <option value="">Choose a column</option>{references.map(c =>
                <option key={c.id} value={c.id}>{c.label}</option>)}</select>
            </label>
            <label>Question for the selection<input value={goal} onChange={event => setGoal(event.target.value)} />
            </label>
            <button type="button" disabled={busy || stale || !capabilities || !column || !selectedReferences.length} onClick={askAi}>Ask AI about selection</button>
            <p>Uses {selectedReferences.length} recorded {references.find(c => c.id === column)?.label.toLowerCase() ?? 'entities'}. Missing values are skipped; evidence versions accompany the selection.</p>
          </section>
          <details>
            <summary>How these results match</summary>
            <p>{interpretation}</p>
            <pre>{JSON.stringify(query, null, 2)}</pre>
            <p>{questionState?.resolutions.map(r => r.kind === 'time' ? `${r.text}: ${r.from} through ${r.to} (${r.timeZone})` : r.id).join('; ')}</p>
          </details>
        </>}{legacy && <section aria-label="Legacy results">
          <p>{legacy.summary.count} objects · {interpretation}</p>
          <button type="button" disabled={busy || stale || !selected.size} onClick={() => { const ctx = { surface: 'find' as const, active: { objectType: 'query-selection', objectId: 'legacy-selection', label: 'Selected legacy objects' }, prompt: goal, selection: legacy.objects.filter(node => selected.has(node.id)).map(node => ({ ref: { kind: 'record' as const, id: node.id, type: node.type, label: node.label }, data: node.properties })) }; deliver(ctx) }}>Ask AI about selected objects</button>
          <GraphSearchPlateView plates={groupByPlate(legacy.objects)} selectedIds={selected} onToggle={toggle} />
          <GraphSearchTable nodes={legacy.objects} selectedIds={selected} onToggle={toggle} />
        </section>}</div>
}
