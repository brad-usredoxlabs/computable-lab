import { useEffect, useRef, useState } from 'react'
import { apiClient } from '../shared/api/client'
import { ProtocolAcceptancePanel } from '../ingestion/ProtocolAcceptancePanel'
import type { ProtocolAuthoringView } from '../types/protocolWorkbench'

interface Props {
  runId: string
  title: string
  protocolId: string
  close: (attached?: string) => void
}

export function RunAttachmentDialog({ runId, title, protocolId, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [review, setReview] = useState<ProtocolAuthoringView>()
  const family = protocolId.startsWith('PRT-family-')

  useEffect(() => {
    const node = dialog.current!
    node.showModal()
    let active = true
    apiClient.getRecord(protocolId).then(({ payload }) => {
      if (!active) return
      if (!['protocol', 'local-protocol'].includes(String(payload.kind)) ||
          (payload.lifecycleId ? payload.state !== 'effective' : ['archived', 'superseded', 'deprecated'].includes(String(payload.state))))
        throw Error('This record is not available for attachment.')
      setName(String(payload.title || protocolId))
    }).catch(reason => { if (active) setError(reason.message) })
    return () => { active = false; node.close() }
  }, [protocolId])

  async function confirm() {
    setBusy(true)
    setError('')
    try {
      if (family) {
        const { workbench } = await apiClient.prepareFamilyReview(runId, protocolId)
        const view = await apiClient.getProtocolAuthoring(runId)
        if (view.stale || !view.preview || view.authoring?.edited || !workbench.authoring?.familyDraftId ||
            view.authoring?.familyDraftId !== workbench.authoring.familyDraftId ||
            view.source.id !== workbench.sourceId || view.authoring.phase !== 'review')
          throw Error('The source or draft changed. Check the saved protocol before continuing.')
        setReview(view)
      } else {
        const result = await apiClient.attachRunProtocol(runId, protocolId)
        if (!result.success || !result.protocolRefs.includes(protocolId)) throw Error('Could not verify the attachment.')
        window.dispatchEvent(new Event('cl:records-changed'))
        close(protocolId)
      }
    } catch (reason) {
      setError((reason as Error).message)
    } finally { setBusy(false) }
  }

  return <dialog className="run-attachment" ref={dialog} aria-labelledby="attach-heading"
    onCancel={event => { event.preventDefault(); if (!busy) close() }}>
    <h2 id="attach-heading">Attach protocol to {title}</h2>
    <p><strong>{name}</strong> <small>{protocolId}</small></p>
    {error && <p role="alert">{error}</p>}
    {review?.preview ? <>
      <p>Source · {review.source.title}</p>
      {[review.preview.draft, ...(review.preview.related ?? []).map(part => part.draft)].map((draft, index) =>
        <details key={index}>
          <summary>{index ? 'Sub-protocol' : 'Primary protocol'} · {draft.title}</summary>
          <ol>{draft.steps.map(step => <li key={step.stepId}>{step.label || step.stepId}</li>)}</ol>
        </details>)}
      {review.sourceContext?.map(({ page, text }, i) => <details key={i}>
        <summary>Source context · page {page}</summary><p>{text}</p>
      </details>)}
      <ProtocolAcceptancePanel runId={runId} workbenchToken={review.token} blocked={false} onBusy={setBusy} />
    </> : name && <button type="button" disabled={busy} onClick={confirm}>
      {busy ? 'Working…' : family ? 'Review linked protocols' : 'Attach to run'}
    </button>}
    <button type="button" disabled={busy} onClick={() => close()}>Close</button>
  </dialog>
}
