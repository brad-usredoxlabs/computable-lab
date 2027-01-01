import { useEffect, useState } from 'react'
import { useOptionalOpenTabs } from '../../shared/shell/OpenTabsContext'
import { runTabId } from '../../event-editor/workspace/types'
import { Link, useSearchParams } from 'react-router-dom'
import { apiClient } from '../../shared/api/client'
import { protocolRefsOf } from '../../run/runProtocolRefs'
import { journey, protocolDestination } from '../protocolJourney'

export function ReviewContinuation({ source, draft }: { source: string; draft: string }) {
  const tabs = useOptionalOpenTabs()
  const [params] = useSearchParams()
  const origin = params.get('runId')
  const [destinations, setDestinations] = useState<ReturnType<typeof protocolDestination>[]>([])
  const [notice, setNotice] = useState('Looking for a matching run…')
  useEffect(() => {
    let active = true
    setDestinations([])
    async function discover() {
      const runs = origin ? [origin] : (await apiClient.listRecordsByKind('protocol-source-workbench', 200)).records
        .flatMap(({ payload }) => {
          const p = payload as { runId?: string; sourceId?: string; authoring?: { familyDraftId?: string } }
          return p.sourceId === source && p.authoring?.familyDraftId === draft && p.runId ? [p.runId] : []
        })
      // Only the actor's native workbench can confirm the source and draft.
      const matches = await Promise.all([...new Set(runs)].map(async run => {
        try {
          const view = await apiClient.getProtocolAuthoring(run)
          const acceptance = await apiClient.getProtocolAcceptance(run).catch(() => undefined)
          const plan = acceptance?.compiled?.result
          let verifiedMethod: string | undefined
          // Binding a step can advance the attached local revision. Inspect the
          // actual attachment only when the native reader confirms its lineage.
          if (!acceptance?.attached && plan?.familyId && plan.familyRevisionRef?.id && plan.sourceId === source && plan.runId === run && !view.stale) {
            const envelope = await apiClient.getRecord(run)
            const refs = protocolRefsOf(envelope.payload as Record<string, unknown>)
            const matching = await Promise.all(refs.map(async ref => {
              const current = await apiClient.getRunProtocolView(run, ref.id).catch(() => null)
              return current?.protocolId === ref.id && current.revisionRef?.id &&
                current.sourceContext?.recordId === plan.familyId &&
                current.sourceContext?.revisionRef?.id === plan.familyRevisionRef?.id ? ref.id : null
            }))
            const ids = matching.filter(Boolean)
            if (ids.length === 1) verifiedMethod = ids[0]!
          }
          return protocolDestination(run, source, draft, view, acceptance, verifiedMethod)
        } catch { return null }
      }))
      if (active) {
        setDestinations(matches.filter(Boolean))
        setNotice(origin ? 'This run has no matching draft available to your account.' :
          'No matching run found. In Runs, open a run and choose “Import a protocol from a source”. Your edits stay with this document.')
      }
    }
    void discover().catch(() => { if (active) setNotice('Could not check run access. Reopen the document to retry.') })
    return () => { active = false }
  }, [source, draft, origin])
  if (!destinations.length) return <span role="status">{notice} <Link to="/runs">Runs</Link></span>
  return <>{destinations.map(target => target && <div className="review-continuation" key={target.href}>
    <span>{target.title}</span>
    <Link to={target.href}>{target.label}</Link>
    {target.inspect && <Link to={target.inspect} onClick={(event: React.MouseEvent<HTMLAnchorElement>) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0 || !target.method) return
      tabs?.openTab({ id: runTabId(target.runId), kind: 'run', runId: target.runId, title: target.title, activeProtocolId: target.method }, true)
    }}>{journey.handoff.action}</Link>}
  </div>)}</>
}
