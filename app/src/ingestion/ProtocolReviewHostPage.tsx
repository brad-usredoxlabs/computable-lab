/**
 * ProtocolReviewHostPage — the vendor-PDF protocol review surface AS A TAB.
 *
 * The review surface (PDF | extracted editable protocol) used to render as a
 * bare route: opening a source document replaced the whole app surface and the
 * tab strip disappeared. Hosting it in the workspace shell makes it a tab like
 * the artifact and deck hosts:
 *
 *   - `/ingestion/vendor-pdf/:recordId` registers a `protocol-review` tab, so a
 *     deep link, a refresh and a second source document all behave like tabs;
 *   - the run workspace's rail "Open" affordance opens it in a NEW tab, so a run
 *     and an extraction can be on screen together.
 *
 */
import { ReviewWorkingState, type WorkingReview } from './protocol-review/ReviewWorkingState'
import { useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { AppShell } from '../shared/shell'
import { WorkspaceTabStrip } from '../shared/shell/WorkspaceTabStrip'
import { useOptionalOpenTabs } from '../shared/shell/OpenTabsContext'
import { apiClient } from '../shared/api/client'
import { protocolReviewTabId } from '../event-editor/workspace/types'
import { VendorPdfReviewPage } from './VendorPdfReviewPage'
import { ReviewAiPanel } from './protocol-review/ReviewAiPanel'

export function ProtocolReviewHostPage() {
  const { recordId } = useParams<{ recordId: string }>()
  const [searchParams] = useSearchParams()
  const runId = searchParams.get('runId')
  const openTabs = useOptionalOpenTabs()
  const [title, setTitle] = useState<string | null>(null)
  const [working, publish] = useState<WorkingReview | null>(null)
  const [draftNonce, setDraftNonce] = useState(0)
  const onDraftApplied = () => setDraftNonce((n) => n + 1)

  // Title for the tab label + brand (falls back to the record id).
  useEffect(() => {
    if (!recordId) return
    let cancelled = false
    apiClient
      .getRecord(recordId)
      .then((env) => {
        if (cancelled) return
        const payload = env?.payload as Record<string, unknown> | undefined
        const t = typeof payload?.title === 'string' && payload.title.trim() ? payload.title : null
        if (t) setTitle(t)
      })
      .catch(() => {
        /* the title is a nicety — the id is the fallback */
      })
    return () => {
      cancelled = true
    }
  }, [recordId])

  // Register/refresh this tab (deep links, refresh, reopen). Stable callback in
  // the deps, never the context object (that identity churns every render).
  const navigateActiveTab = openTabs?.navigateActiveTab
  useEffect(() => {
    if (!recordId || !navigateActiveTab) return
    navigateActiveTab({
      id: protocolReviewTabId(recordId, runId ?? undefined),
      kind: 'protocol-review',
      recordId,
      ...(runId ? { runId } : {}),
      title: title ?? recordId,
    })
  }, [recordId, title, navigateActiveTab, runId])

  return (
    <ReviewWorkingState.Provider value={{current:working, publish}}>
    <AppShell
      brand={title ?? 'Protocol review'}
      layout="workspace"
      mainPaneDefaultSize={74}
      topbarTabs={<WorkspaceTabStrip />}
      leftPane={<>
        {runId && <div className="protocol-review-run-context" style={{ padding: '12px 24px', borderBottom: '1px solid var(--color-border, #7776)' }}>
          <Link to={`/runs/${encodeURIComponent(runId)}/protocol`}>Back to source workbench</Link>{' · '}
          <Link to={`/runs/${encodeURIComponent(runId)}`}>Return to run</Link>
          <span style={{ display: 'block', marginTop: 4 }}>Source for run {runId}. Review the extracted text here. Check the workbench for lab changes and attachment status.</span>
        </div>}
        <VendorPdfReviewPage key={`${recordId}:${draftNonce}`} embedded />
      </>}
      {...(recordId ? { rightPaneHasChat: true, rightPane: <ReviewAiPanel key={recordId} recordId={recordId} onDraftApplied={onDraftApplied} /> } : {})}
    />
    </ReviewWorkingState.Provider>
  )
}
