import { useMemo, useLayoutEffect, useEffect, useState, useRef, type FormEvent } from 'react'
import { apiClient } from '../../shared/api/client'
import { describeApiError } from '../../shared/api/errors'
import type { RecordEnvelope } from '../../types/kernel'
import { bearings, labels, projectHistory, type Entry, type EntryType, type HistoryView, type Statement, type Proposal } from './history'
import { RecordOutcome, OutcomeTrail, InterpretOutcome } from './OutcomeReview'
import { ExperimentDraft, ExperimentLinks, linkedGaps, type OpenExperiment } from './ExperimentalIntent'
import { twoSites } from './example'
import { useInquiryConversation } from './InquiryConversationContext'
import { AskInquiry, ProjectLinks, type Scope } from './InquiryEvidence'
import './inquiry.css'

const revision = (r: RecordEnvelope) => r.meta?.contentSha ?? r.meta?.commitSha
const stamp = (e: Entry) => new Date(e.recordedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
const short = (s: string) => s.length > 84 ? s.slice(0, 81) + '…' : s

function Source({ source }: { source: NonNullable<Entry['source']> }) {
  const [status, setStatus] = useState('')
  async function inspect() {
    setStatus('Checking source…')
    try {
      const record = await apiClient.getRecord(source.recordId)
      setStatus(revision(record) === source.sha
        ? String(record.payload.title ?? record.payload.statement ?? record.payload.kind) + ' · revision verified'
        : 'The source has changed. This citation still refers to the earlier revision.')
    } catch {
      setStatus('Source unavailable with current access.')
    }
  }
  return <div><button type="button" onClick={inspect}>Check source · {source.recordId}</button>
    <small role="status">{status}</small></div>
}

function Story({ save, view, scope, openChat, review, reviewing, initialEntry, plan, openExperiment }: {
  review: (p: Proposal) => void; reviewing: boolean; view: HistoryView; scope?: Scope; openChat?: () => void
  save: (draft: Statement) => Promise<void>
  initialEntry: string; plan: (entry: Entry, target?: string) => void; openExperiment?: OpenExperiment
}) {
  const [selected, setSelected] = useState(initialEntry)
  const conversation = useInquiryConversation()
  const publish = conversation?.publish
  useLayoutEffect(() => {
    if (!publish || !scope) return
    publish({ ...scope, view, select: setSelected, review, reviewing })
    return () => publish(null)
  }, [publish, scope, view, review, reviewing])
  const [expanded, setExpanded] = useState(false)
  const entry = view.byId.get(selected)
  const detail = useRef<HTMLElement>(null)
  useEffect(() => {
    if (selected) detail.current?.focus()
  }, [selected])
  function link(e: Entry, caption?: string) {
    return <button type="button" className="inq-link" key={e.id}
      onClick={() => setSelected(e.id)}>{caption ?? e.text}</button>
  }
  return <>
    {view.hypotheses.length > 0 && <div className="inq-block"><h4>Working hypotheses</h4>
      {view.hypotheses.map(e => <div key={e.id} className="inq-hypothesis">{link(e)}
        {e.revises && <small>Revised · {stamp(e)}</small>}</div>)}</div>}
    {view.visible.filter(e => e.assessment?.bearing === 'challenges' &&
      view.hypotheses.some(h => h.id === e.assessment?.hypothesisId)).map(e =>
      <div className="inq-block" key={e.id}><h4>Contrary evidence</h4>{link(e)}</div>)}
    {([view.decision, view.gap, view.intent] as const).map(e => e &&
      <div key={e.id} className="inq-block"><h4>{e.type === 'gap' ? 'Last gap recorded' : labels[e.type]}</h4>{link(e)}</div>)}
    {scope && (conversation && openChat
      ? <button type="button" onClick={() => { conversation.attach(true); openChat() }}>Discuss in project chat</button>
      : <AskInquiry scope={scope} view={view} select={setSelected} />)}
    {entry && <aside ref={detail} tabIndex={-1} aria-label="Reasoning detail" className="inq-detail">
      <div className="inq-row"><strong>{labels[entry.type]}</strong><button type="button" onClick={() => setSelected('')}>Close detail</button></div>
      <p>{entry.text}</p>
      <small>Recorded by {entry.recordedBy} · {stamp(entry)}{entry.occurredOn && ' · Occurred ' + entry.occurredOn}</small>
      {entry.aiReview && <small>AI suggestion · {entry.aiReview.model} · {entry.aiReview.edited ? 'Edited before acceptance' : 'Accepted as drafted'}</small>}
      {entry.limitations?.length ? <><h4>Limitations</h4><ul>{entry.limitations.map((text,i) => <li key={i}>{text}</li>)}</ul></> : null}
      {entry.uncertainty && <><h4>Remaining uncertainty</h4><p>{entry.uncertainty}</p></>}
      {entry.rationale && <p>{entry.rationale}</p>}
      {entry.revises && <div><h4>Revises</h4>{link(view.byId.get(entry.revises)!)}</div>}
      {entry.assessment && <div><h4>{entry.assessment.bearing === 'inconclusive' ? 'Inconclusive for' : entry.assessment.bearing}</h4>
        {link(view.byId.get(entry.assessment.hypothesisId)!)}</div>}
      {scope && !scope.through && !reviewing && (entry.type === 'gap' || entry.type === 'intent') && <>
        <ExperimentLinks key={entry.id} scope={scope} entry={entry} open={openExperiment} />
        {entry.type === 'gap'
          ? <button type="button" onClick={() => plan(entry)}>Define next investigation</button>
          : linkedGaps(entry, view).length
            ? <button type="button" onClick={() => plan(entry)}>Propose experiment</button>
            : <small>Open a gap and define a linked investigation to propose an experiment.</small>}
      </>}
      {scope && !scope.through && !reviewing && entry.type === 'intent' &&
        <RecordOutcome key={entry.id} scope={scope} intent={entry} save={save} />}
      {entry.outcome && <OutcomeTrail entry={entry} />}
      {scope && !scope.through && !reviewing && entry.outcome &&
        <InterpretOutcome key={entry.id} entry={entry} scope={scope} view={view} review={review} plan={plan} />}
      {scope && !scope.through && !reviewing && entry.type === 'interpretation' && entry.assessment &&
        view.hypotheses.some(h => h.id === entry.assessment?.hypothesisId) &&
        <button type="button" onClick={() => plan(entry)}>Revise assessed hypothesis</button>}
      {entry.source && !entry.outcome && <Source key={entry.id} source={entry.source} />}
      {!!entry.basis?.length && <div><h4>Based on</h4>{entry.basis.map(id => link(view.byId.get(id)!))}</div>}
      {view.dependents.has(entry.id) && <div><h4>Informed</h4>{view.dependents.get(entry.id)?.map(e => link(e))}</div>}
    </aside>}
    <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? 'Hide history' : 'Show history'} · {view.visible.length}</button>
    {expanded && <ol className="inq-list">{view.visible.map(e =>
      <li key={e.id}><small>{stamp(e)} · {labels[e.type]} · {e.recordedBy}</small>{link(e)}</li>)}</ol>}
  </>
}

function Composer({ view, save, cancel, reload, scope, proposal, linked, initialTarget }: {
  initialTarget?: string
  linked?: Entry
  proposal?: Proposal
  scope?: Scope
  view: HistoryView; save: (draft: Statement) => Promise<void>; cancel: () => void; reload: () => Promise<void>
}) {
  const gap = linked?.type === 'gap' ? linked : undefined
  const assessment = linked?.type === 'interpretation' ? linked.assessment : undefined
  const initial = proposal?.draft
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { if (proposal) heading.current?.focus() }, [proposal])
  const [type, setType] = useState<EntryType>(initial?.type ?? (gap ? 'intent' : assessment ? 'hypothesis' : linked ? 'interpretation' : view.question ? 'observation' : 'question'))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sourceId, setSourceId] = useState('')
  const [source, setSource] = useState<RecordEnvelope>()
  const [revises, setRevises] = useState(initial?.revises ?? assessment?.hypothesisId ?? '')
  const [target, setTarget] = useState(initial?.assessment?.hypothesisId ?? initialTarget ?? '')
  const [id] = useState(() => initial?.id ?? Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join(''))
  const basis = view.visible.filter(e => e.type !== 'question')
  async function attempt(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try { await action() } catch (err) { setError(describeApiError(err)) } finally { setBusy(false) }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const field = (name: string) => String(data.get(name) ?? '').trim()
    if (busy) return
    if (!field('statement')) return setError('Enter a statement.')
    const draft: Statement = { id, type, text: field('statement') }
    if (view.question && type !== 'question') draft.questionId = view.question.id
    if (revises) draft.revises = revises
    if (field('why')) draft.rationale = field('why')
    if (field('day')) draft.occurredOn = field('day')
    if (data.has('basis')) draft.basis = data.getAll('basis').map(String)
    if (linked) draft.basis = [linked.id, ...(draft.basis ?? [])]
    if (proposal && !draft.basis?.length) return setError('Select at least one earlier entry as a basis.')
    if (target) draft.assessment = { hypothesisId: target, bearing: field('bearing') as typeof bearings[number] }
    if (source) draft.source = { recordId: source.recordId, sha: revision(source)! }
    void attempt(() => save(draft))
  }
  return <form onSubmit={submit}><fieldset disabled={busy}>
    {proposal && <div className="inq-review">
      <h3 ref={heading} tabIndex={-1}>Review suggested {labels[type].toLowerCase()}</h3>
      <small>Drafted by {proposal.model}. Check the wording and links before accepting. This suggestion expires in one hour.</small>
      {(revises || target) && <><h4>Current hypothesis</h4><p>{view.byId.get(revises || target)?.text}</p></>}
      {basis.filter(e => e.assessment && (!(revises || target) || e.assessment.hypothesisId === (revises || target))).map(e =>
        <p key={e.id}><strong>{e.assessment!.bearing} · {e.recordedBy}</strong> {e.text}</p>)}
      {view.gap && <><h4>Last recorded gap</h4><p>{view.gap.text}</p></>}
      <details><summary>Original AI wording</summary><p>{initial?.text}</p>{initial?.rationale && <p>{initial.rationale}</p>}</details>
    </div>}
    {gap && <><h4>Uncertainty to resolve</h4><p>{gap.text}</p>
      <small>Describe what the investigation should distinguish. After saving, you can propose a draft experiment.</small></>}
    {linked && !gap && <><h4>Based on this {labels[linked.type].toLowerCase()}</h4><p>{linked.text}</p></>}
    {!linked && !proposal && view.question && <label>Entry type<select value={type} onChange={e => {
      setType(e.target.value as EntryType); setRevises(''); setTarget('')
    }}>{Object.entries(labels).map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select></label>}
    {type === 'hypothesis' && !!view.hypotheses.length &&
      <label>Relationship<select value={revises} disabled={!!assessment} onChange={e => setRevises(e.target.value)}>
        <option value="">Add a competing explanation</option>
        {view.hypotheses.map(e => <option key={e.id} value={e.id}>Revise · {short(e.text)}</option>)}
      </select></label>}
    <label>{labels[type]}<textarea name="statement" autoFocus={!!linked} defaultValue={initial?.text} required maxLength={4000} rows={3} /></label>
    {type === 'interpretation' && !!view.hypotheses.length && <>
      <label>Assess a hypothesis<select disabled={!!proposal?.observationId} value={target} onChange={e => setTarget(e.target.value)}>
        <option value="">No assessment</option>{view.hypotheses.map(e => <option key={e.id} value={e.id}>{short(e.text)}</option>)}
      </select></label>
      {target && <label>How does the evidence bear on it?<select name="bearing" required defaultValue={initial?.assessment?.bearing ?? ''}>
        <option value="">Choose a judgment</option>{bearings.map(b => <option key={b}>{b}</option>)}</select></label>}
    </>}
    {revises && <label>Why did the explanation change?<textarea rows={2} required name="why" defaultValue={initial?.rationale} maxLength={2000} /></label>}
    {type !== 'question' && !!basis.length && <details open={!!proposal || !!target || !!revises}>
      <summary>Link earlier entries</summary>
      {basis.filter(e => e.id !== linked?.id).map(e => <label className="inq-choice" key={e.id}>{proposal?.observationId === e.id && <input type="hidden" name="basis" value={e.id} />}
        <input type="checkbox" disabled={proposal?.observationId === e.id} name="basis" defaultChecked={initial?.basis?.includes(e.id)} value={e.id} />
        {labels[e.type]} · {e.text}</label>)}</details>}
    <details><summary>Add a source or occurrence date</summary>
      <label>When did this happen?<input type="date" name="day" /></label>
      {scope && <ProjectLinks key={scope.sha} scope={scope} choose={id => { setSourceId(id); setSource(undefined) }} />}
      <label>Source record ID<input value={sourceId} maxLength={256} onChange={e => { setSourceId(e.target.value); setSource(undefined) }} /></label>
      <button type="button" disabled={!sourceId.trim()} onClick={() => void attempt(async () => {
        setSource(undefined)
        const record = await apiClient.getRecord(sourceId.trim())
        if (!revision(record) || revision(record) === 'seed') throw Error('Choose a versioned record.')
        setSource(record)
      })}>Check source</button>
    </details>
    {sourceId.trim() && !source && <small>Check the source or clear its ID to save.</small>}
    {source && <small>Linking {source.recordId} · {String(source.payload.title ?? source.payload.statement ?? source.payload.kind)} · {revision(source)?.slice(0, 10)}</small>}
    <small>This statement and any source ID will be visible to readers of this project.</small>
    {error && <div role="alert">{error} {!proposal && <button type="button" onClick={() => void attempt(reload)}>Refresh project and keep draft</button>}</div>}
    <div className="inq-row"><button type="submit" className="inq-primary" disabled={!!sourceId.trim() && !source}>
      {busy ? 'Working…' : proposal ? 'Accept and save entry' : 'Save entry'}</button>
      <button type="button" onClick={cancel}>{proposal ? 'Reject suggestion' : 'Cancel'}</button></div>
  </fieldset></form>
}

export function ProjectInquiry({ studyId, openChat, openExperiment }: { studyId: string; openChat?: () => void; openExperiment?: OpenExperiment }) {
  const [record, setRecord] = useState<RecordEnvelope>()
  const [error, setError] = useState('')
  const [question, setQuestion] = useState('')
  const [through, setThrough] = useState('')
  const [editing, setEditing] = useState(false)
  const [proposal, setProposal] = useState<Proposal>()
  const [initialTarget, setInitialTarget] = useState('')
  const [planning, setPlanning] = useState<Entry>()
  const [focus, setFocus] = useState('')
  const [created, setCreated] = useState('')
  const composing = editing || !!proposal || !!planning
  const [example, setExample] = useState(false)
  async function load() {
    const study = await apiClient.getRecord(studyId)
    if (study.recordId !== studyId || study.payload.kind !== 'study') throw Error('Project unavailable.')
    setRecord(study)
    setError('')
  }
  useEffect(() => { void load().catch(err => setError(describeApiError(err))) }, [studyId])
  useEffect(() => {
    function accepted(event: Event) {
      const { updated, draft } = (event as CustomEvent<{ updated: RecordEnvelope; draft: Statement }>).detail
      if (updated.recordId !== studyId) return
      setRecord(updated)
      if (!composing && !through && !example) {
        setQuestion(draft.questionId ?? draft.id)
        setFocus(draft.id)
      }
    }
    window.addEventListener('cl:reasoning-accepted', accepted)
    return () => window.removeEventListener('cl:reasoning-accepted', accepted)
  }, [studyId, composing, through, example])
  const entries = useMemo(() => (record?.payload.inquiry ?? []) as Entry[], [record])
  const view = useMemo(() => projectHistory(example ? twoSites : entries, question, through), [example, entries, question, through])
  const sha = record && revision(record)
  const scope = useMemo(() => !example && sha ? { studyId, sha, through } : undefined, [example, sha, studyId, through])
  if (error) return <div className="inq" role="alert">{error} <button onClick={() => void load().catch(err => setError(describeApiError(err)))}>Retry</button></div>
  if (!record) return null
  const historical = !!through
  function plan(entry: Entry, target = '') {
    setInitialTarget(target)
    setCreated('')
    setFocus(entry.id)
    setPlanning(entry)
  }
  function reset() { setFocus(''); setCreated(''); setQuestion(''); setThrough(''); setEditing(false) }
  async function save(draft: Statement) {
    const sha = record && revision(record)
    if (proposal && proposal.sha !== sha) throw Error('The project changed. Request a fresh suggestion.')
    if (!record || !sha) throw Error('No project revision available. Refresh the project.')
    const result = await apiClient.updateRecord(studyId, { ...record.payload, inquiry: [...entries, draft] },
      { expectedSha: sha, ...(proposal ? { inquiryProposalId: proposal.draft.id } : {}), message: 'Record project reasoning · ' + labels[draft.type] })
    if (!result.record || !(result.record.payload.inquiry as Entry[] | undefined)?.some(entry => entry.id === draft.id)) {
      throw Error('Save could not be confirmed. Refresh the project before trying again.')
    }
    setFocus(draft.outcome || ['intent', 'gap', 'interpretation'].includes(draft.type) ? draft.id : '')
    setPlanning(undefined)
    setRecord(result.record)
    window.dispatchEvent(new CustomEvent('cl:records-changed'))
    setEditing(false)
    setProposal(undefined)
    setQuestion(draft.questionId ?? draft.id)
  }
  return <section className="inq" aria-label="Scientific reasoning">
    <div className="inq-row"><h3>{example ? 'Two sites · read-only example' : 'Project reasoning'}</h3>
      {!composing && !example && !historical && <button className="inq-primary" onClick={() => {
        setQuestion(view.question?.id ?? ''); setEditing(true)
      }}>{view.question ? 'Add entry' : 'Start a question'}</button>}
      {!composing && (example || !entries.length) && <button onClick={() => { reset(); setExample(!example) }}>
        {example ? 'Return to project' : 'Explore example'}</button>}
    </div>
    {view.question && <>
      {view.questions.length > 1 && <label>Inquiry<select disabled={composing} value={view.question.id} onChange={e => {
        setFocus(''); setCreated(''); setQuestion(e.target.value); setThrough('')
      }}>{view.questions.map(e => <option key={e.id} value={e.id}>{short(e.text)}</option>)}</select></label>}
      <h2>{view.question.text}</h2>
      {!example && !historical && !composing && <a href={'/ingestion/vendor-pdf?' + new URLSearchParams({studyId,questionId:view.question.id})}>Find documents for this question</a>}
      {!composing && view.line.length > 1 && <label>As understood<select value={through} onChange={e => { setCreated(''); setFocus(''); setThrough(e.target.value) }}>
        <option value="">Now</option>{view.line.map((e, i) =>
          <option key={e.id} value={e.id}>{i + 1} · {stamp(e)} · {labels[e.type]}</option>)}</select></label>}
      {historical && <button onClick={() => setThrough('')}>Return to current understanding</button>}
      {created && <p role="status">Draft experiment created · {created}</p>}
      <Story save={save} initialEntry={focus} plan={plan} openExperiment={openExperiment} review={setProposal} reviewing={!!proposal}
        openChat={openChat} scope={editing || planning ? undefined : scope} key={[example, view.question.id, through, sha, entries.length].join('/')} view={view} />
    </>}
    {scope && !historical && !composing && <ProjectLinks key={scope.sha} scope={scope} />}
    {planning?.type === 'intent' && scope && <ExperimentDraft scope={scope} view={view} intent={planning}
      cancel={() => setPlanning(undefined)} saved={(id, title) => {
        setPlanning(undefined)
        setCreated(title)
        openExperiment?.(id, title)
      }} />}
    {(editing || proposal || (planning && planning.type !== 'intent')) && <Composer initialTarget={planning?.outcome ? initialTarget : undefined} linked={planning} proposal={proposal} scope={scope} view={view} save={save} cancel={() => { setEditing(false); setProposal(undefined); setPlanning(undefined) }} reload={load} />}
  </section>
}
