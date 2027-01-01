import { useEffect, useState, type FormEvent } from 'react'
import type { DesignBasis } from './design'
import { Citation, ProtocolDesign, type OpenDesign } from './ProtocolDesign'
import { deriveSchemaNode } from '../../browser/SchemaTree'
import { generateSpineRecordId, slugify } from '../../event-editor/create/spineIdentity'
import { apiClient } from '../../shared/api/client'
import { describeApiError } from '../../shared/api/errors'
import type { Entry, HistoryView } from './history'
import type { Scope } from './InquiryEvidence'

interface InquiryIntent {
  studySha: string
  questionId: string
  gapId: string
  intentId: string
  decisionImpact: string
}

export type OpenExperiment = (recordId: string, title: string) => void

export function linkedGaps(intent: Entry, view: HistoryView) {
  return view.visible.filter(e => e.type === 'gap' && intent.basis?.includes(e.id))
}

/** Resolve project wording through its own ACL. Later appends preserve these IDs. */
export function ExperimentPurpose({ payload, experiment, open }: {
  payload: Record<string, unknown>; experiment?: { id: string; sha: string }; open?: OpenDesign
}) {
  const link = payload.inquiryIntent as InquiryIntent
  const studyId = String(payload.studyId)
  const [projectSha, setProjectSha] = useState('')
  const [entries, setEntries] = useState<Entry[]>()
  useEffect(() => {
    let live = true
    void apiClient.getRecord(studyId).then(record => {
      if (live) setProjectSha(record.meta?.contentSha ?? record.meta?.commitSha ?? '')
      if (live) setEntries((record.payload.inquiry as Entry[]) ?? [])
    }).catch(() => { if (live) setEntries([]) })
    return () => { live = false }
  }, [studyId])
  const question = entries?.find(e => e.id === link.questionId && e.type === 'question')
  const gap = entries?.find(e => e.id === link.gapId && e.type === 'gap' && e.questionId === link.questionId)
  const intent = entries?.find(e => e.id === link.intentId && e.type === 'intent' && e.questionId === link.questionId)
  return <><section className="inq" aria-label="Scientific purpose">
    <h3>Why this experiment?</h3>
    {!entries ? <small>Reading project history…</small> : question && gap && intent?.basis?.includes(gap.id) ? <>
      <h4>{question.text}</h4>
      <p><strong>Uncertainty</strong> · {gap.text}</p>
      <p><strong>Purpose</strong> · {intent.text}</p>
      <small>Recorded by {intent.recordedBy} · {new Date(intent.recordedAt).toLocaleDateString()}</small>
    </> : <small>Project reasoning unavailable with current access.</small>}
    <p><strong>Decision this could inform</strong> · {link.decisionImpact}</p>
    <small>Project {studyId} · revision {link.studySha.slice(0, 12)}</small>
  </section>
    {experiment && projectSha && question && gap && intent?.basis?.includes(gap.id) &&
      <ProtocolDesign key={experiment.sha} scope={{ studyId, expectedSha: projectSha, experimentId: experiment.id, experimentSha: experiment.sha }} open={open} />}
  </>
}

export function ExperimentLinks({ scope, entry, open }: { scope: Scope; entry: Entry; open?: OpenExperiment }) {
  const [rows, setRows] = useState<Awaited<ReturnType<typeof apiClient.inquiryExperiments>>>([])
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    void apiClient.inquiryExperiments(scope.studyId, scope.sha, entry.id).then(records => {
      if (live) setRows(records)
    }).catch(err => { if (live) setError(describeApiError(err)) })
    return () => { live = false }
  }, [scope.studyId, scope.sha, entry.id])
  return <>
    {!!rows.length && <h4>Linked experiments</h4>}
    {rows.map(r => <div key={r.id}>
      {open ? <button type="button" className="inq-link" onClick={() => open(r.id, r.title)}>
        {r.title}</button> : r.title}
      <small>{r.id} · {r.state ?? 'State unknown'}</small>
    </div>)}
    {error && <small>{error}</small>}
  </>
}

export function ExperimentDraft({ scope, view, intent, cancel, saved }: {
  scope: Scope; view: HistoryView; intent: Entry; cancel: () => void; saved: OpenExperiment
}) {
  const gaps = linkedGaps(intent, view)
  const [gapId, setGapId] = useState(gaps.length === 1 ? gaps[0]!.id : '')
  const [title, setTitle] = useState('')
  const [impact, setImpact] = useState('')
  const [suffix] = useState(() => crypto.getRandomValues(new Uint32Array(1))[0]!.toString(36))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function create(event: FormEvent) {
    event.preventDefault()
    if (busy || !title.trim() || !impact.trim() || !gapId || !view.question || scope.through) return
    setBusy(true)
    setError('')
    try {
      const schema = (await apiClient.getSchemas()).map(deriveSchemaNode).find(node => node?.kind === 'experiment')
      if (!schema) throw Error('Experiment schema unavailable.')
      const recordId = generateSpineRecordId('experiment', title, suffix)
      const inquiryIntent: InquiryIntent = { studySha: scope.sha, questionId: view.question.id, gapId,
        intentId: intent.id, decisionImpact: impact.trim() }
      const result = await apiClient.createRecord(schema.schemaId, {
        kind: 'experiment', recordId, studyId: scope.studyId, title: title.trim(),
        shortSlug: slugify(title, 30) || 'experiment', state: 'draft', inquiryIntent,
      })
      if (result.record?.recordId !== recordId) throw Error('Could not confirm creation. Check the experiment list.')
      window.dispatchEvent(new CustomEvent('cl:records-changed'))
      saved(recordId, title.trim())
    } catch (err) { setError(describeApiError(err)) }
    finally { setBusy(false) }
  }
  return <form onSubmit={create}><fieldset disabled={busy}>
    <h3>Propose an experiment</h3>
    {gaps.length > 1 && <label>Which gap does this address?<select required value={gapId} onChange={e => setGapId(e.target.value)}>
      <option value="">Choose a gap</option>{gaps.map(e => <option key={e.id} value={e.id}>{e.text}</option>)}
    </select></label>}
    {gapId && <p><strong>Uncertainty</strong> · {view.byId.get(gapId)?.text}</p>}
    <p><strong>Purpose</strong> · {intent.text}</p>
    <label>Experiment title<input required autoFocus maxLength={240} value={title} onChange={e => setTitle(e.target.value)} /></label>
    <label>What decision could this inform?<textarea required maxLength={2000} rows={3} value={impact} onChange={e => setImpact(e.target.value)} /></label>
    <small>Creates one draft experiment. The gap stays open. No runs are scheduled.</small>
    {error && <div role="alert">{error}</div>}
    <div className="inq-row">
      <button className="inq-primary" type="submit" disabled={!gapId || !title.trim() || !impact.trim()}>Create draft experiment</button>
      <button type="button" onClick={cancel}>Cancel</button>
    </div>
  </fieldset></form>
}

function ReviewedPurpose({ revisionId }: { revisionId: string }) {
  const [payload, setPayload] = useState<Record<string, unknown> | null>()
  useEffect(() => {
    let live = true
    void apiClient.getRecord(revisionId).then(record => {
      const snapshot = record.payload.snapshot as Record<string, unknown>
      if (live) setPayload(snapshot?.kind === 'experiment' && snapshot.inquiryIntent ? snapshot : null)
    }).catch(() => { if (live) setPayload(null) })
    return () => { live = false }
  }, [revisionId])
  return payload ? <ExperimentPurpose payload={payload} /> :
    <small>{payload === null ? 'Experiment unavailable with current access.' : 'Checking experiment…'}</small>
}

export function DesignProvenance({ basis }: { basis: DesignBasis }) {
  return <section className="inq" aria-label="Design provenance">
    <h3>Design sources</h3>
    <small>{basis.model ? basis.model + (basis.edited ? ' · Edited during review' : ' · Accepted as drafted') : 'Manually composed'}</small>
    <ol>{basis.sources.map(source => <Citation key={source.id} source={source} />)}</ol>
    <details>
      <summary>Original scientific purpose</summary>
      <ReviewedPurpose key={basis.experimentRevisionId} revisionId={basis.experimentRevisionId} />
      <small>Experiment revision · {basis.experimentRevisionId}</small>
    </details>
  </section>
}
