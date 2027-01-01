import { useEffect, useState } from 'react'
import { apiClient } from '../../shared/api/client'
import { describeApiError } from '../../shared/api/errors'
import type { Entry, HistoryView, Proposal, Statement } from './history'
import type { Scope } from './InquiryEvidence'

type Results = Awaited<ReturnType<typeof apiClient.inquiryOutcomes>>['results']

export function RecordOutcome({ intent, scope, save }: {
  intent: Entry; scope: Scope; save: (entry: Statement) => Promise<void>
}) {
  const [results, setResults] = useState<Results>()
  const [artifact, setArtifact] = useState('')
  const [index, setIndex] = useState(0)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const selected = results?.[index]
  async function load(output = '') {
    setBusy(true)
    setError('')
    setIndex(0)
    setText('')
    setResults([])
    try {
      setResults((await apiClient.inquiryOutcomes(scope.studyId, scope.sha, intent.id, output.trim())).results)
    } catch (err) { setError(describeApiError(err)) }
    finally { setBusy(false) }
  }
  async function record() {
    if (!selected || !text.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      const id = Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('')
      await save({ id, type: 'observation', questionId: intent.questionId, basis: [intent.id],
        text: text.trim(), outcome: selected.pins })
    } catch (err) { setError(describeApiError(err)) }
    finally { setBusy(false) }
  }
  if (!results) return <button type="button" onClick={() => void load()}>Record outcome</button>
  return <fieldset disabled={busy}>
    <h4>Review completed work</h4>
    <details><summary>Use an analysis output</summary>
      <label>Output artifact ID<input value={artifact} onChange={e => setArtifact(e.target.value)} /></label>
      <button type="button" disabled={!artifact.trim()} onClick={() => void load(artifact)}>Find linked analysis</button>
      <button type="button" onClick={() => void load()}>Show executed graphs</button>
    </details>
    {results.length > 1 && <label>Completed run<select value={index} onChange={e => {
      setIndex(Number(e.target.value)); setText('')
    }}>{results.map((r,i) => <option key={r.pins[0].recordId} value={i}>{r.titles[0]} · {r.pins[0].recordId}</option>)}</select></label>}
    {selected ? <>
      <ol>{selected.pins.map((p,i) => <li key={p.recordId}>{p.kind} · {selected.titles[i]}
        <small>{p.recordId} · {p.sha.slice(0,12)}</small></li>)}</ol>
      <label>What did you observe?<textarea rows={3} maxLength={4000} value={text} onChange={e => setText(e.target.value)} /></label>
      <small>Record the observation in your own words. Project readers will see this text and the linked record IDs. Interpret it separately.</small>
      <button type="button" className="inq-primary" disabled={!text.trim()} onClick={() => void record()}>Save observation</button>
    </> : !error && <p>{busy ? 'Checking records…' : 'No matching completed run with a readable result and reviewed design. Check the run links or look up an analysis output.'}</p>}
    {error && <p role="alert">{error}</p>}
    <button type="button" onClick={() => setResults(undefined)}>Cancel</button>
  </fieldset>
}

function TrailItem({ pin }: { pin: NonNullable<Entry['outcome']>[number] }) {
  const [label, setLabel] = useState('Checking revision…')
  useEffect(() => {
    let live = true
    if (!pin.revisionId) return
    void Promise.all([apiClient.getRecord(pin.recordId), apiClient.getRecord(pin.revisionId)]).then(([head, revision]) => {
      const snapshot = revision.payload.snapshot as Record<string, unknown>
      if (revision.payload.sourceRecordId !== pin.recordId || snapshot?.kind !== pin.kind) throw Error()
      const state = (head.meta?.contentSha ?? head.meta?.commitSha) === pin.sha ? 'Reviewed revision' : 'Changed since review'
      if (live) setLabel(state + ' · ' + String(snapshot.title ?? snapshot.kind))
    }).catch(() => { if (live) setLabel('Unavailable with current access') })
    return () => { live = false }
  }, [pin])
  return <li>{pin.kind} · {pin.recordId}<small>{label} · {pin.sha.slice(0,12)}</small></li>
}

export function OutcomeTrail({ entry }: { entry: Entry }) {
  const [opened, setOpened] = useState(false)
  return <details onToggle={event => setOpened(event.currentTarget.open)}><summary>Outcome provenance</summary>
    <small>Revisions at observation review. The run identifies the design by ID.</small>
    {opened && <ol>{entry.outcome?.map(pin => <TrailItem key={pin.recordId} pin={pin} />)}</ol>}
  </details>
}

export function InterpretOutcome({ entry, view, scope, review, plan }: {
  entry: Entry; view: HistoryView; scope: Scope; review: (p: Proposal) => void; plan: (e: Entry, target: string) => void
}) {
  const [target, setTarget] = useState(view.hypotheses[0]?.id ?? '')
  const [error, setError] = useState('')
  const [pending, setPending] = useState<AbortController>()
  useEffect(() => () => pending?.abort(), [pending])
  async function suggest() {
    const controller = new AbortController()
    setPending(controller)
    setError('')
    try {
      const proposal = await apiClient.proposeInquiry(scope.studyId, scope.sha, entry.questionId!,
        { observationId: entry.id, hypothesisId: target }, 'Assess this recorded observation and explain limitations.', [], controller.signal)
      if (!controller.signal.aborted) review({ ...proposal, observationId: entry.id })
    } catch (err) { if (!controller.signal.aborted) setError(describeApiError(err)) }
    finally { setPending(undefined) }
  }
  return <fieldset disabled={!!pending}>
    {target && <>
      <label>Hypothesis to assess<select value={target} onChange={e => setTarget(e.target.value)}>
        {view.hypotheses.map(h => <option key={h.id} value={h.id}>{h.text}</option>)}</select></label>
      <button type="button" onClick={() => void suggest()}>{pending ? 'Drafting…' : 'Suggest interpretation'}</button>
    </>}
    <button type="button" onClick={() => plan(entry, target)}>Write interpretation</button>
    {error && <p role="alert">{error}</p>}
  </fieldset>
}
