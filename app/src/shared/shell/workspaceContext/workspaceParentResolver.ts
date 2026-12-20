/**
 * workspaceParentResolver — the workspace strip's authorized-parent question,
 * answered by the SERVER (never inferred from visit history).
 *
 * The strip asks ONE question per active tab: "which project (study) owns the
 * active target, and may the CURRENT viewer see it?" The answer comes from
 * GET /workspace-context/parent — a real canAccess('read') decision on the
 * parent record (server/src/api/handlers/WorkspaceContextAccessHandlers.ts).
 * The denied/unknown paths name nothing (leak posture).
 *
 * This is the ONE resolveParent implementation shared by the strip host, the
 * chat bridge, and the harness pages — so the strip and chat can never
 * disagree about the parent. Results are memoized per target id (the same tab
 * switch asking three consumers must not fan out three identical requests);
 * an IDENTITY change clears the cache (access is identity-scoped) via
 * clearWorkspaceParentCache().
 */
import { apiClient } from '../../api/client'
import type { WorkspacePageIds, WorkspaceParent } from './WorkspaceContextResolver'
import type { WorkspaceTab } from '../../../event-editor/workspace/types'

/** The target id a parent question is about: the working asset the tab names
 *  (run / paper review / record / inner asset) — the page-owned ids first,
 *  then the settled tab's own native ids. */
export function workspaceParentTarget(tab: WorkspaceTab | null, pageOwned: WorkspacePageIds): string | null {
  const fromPage = pageOwned.runId ?? pageOwned.recordId ?? pageOwned.paperId ?? pageOwned.innerAssetId
  if (fromPage) return fromPage
  if (!tab) return null
  switch (tab.kind) {
    case 'gc-analysis':
    case 'gc-review':
    case 'protocol-workbench':
    case 'run':
    case 'execution':
      return tab.runId
    case 'paper-intake':
      return tab.reviewId ?? null
    case 'record-edit':
    case 'protocol-review':
    case 'lab-entity':
      return tab.recordId
    case 'claim':
      return tab.claimId
    default:
      return null
  }
}

const cache = new Map<string, Promise<WorkspaceParent | null>>()

/**
 * The shared resolveParent. Returns:
 *  - null SYNCHRONOUSLY when the tab names no target (no parent question —
 *    the strip never shows a loading state for it);
 *  - a Promise of the server's answer otherwise (null parent = the target
 *    names no project; { relationship:'denied' | 'unknown' } = the server
 *    could not / may not verify the relationship).
 * A transport failure answers null (no answer) — the strip resolves from
 * page/tab data alone rather than flapping to a false 'unknown'.
 */
export function workspaceParentResolver(
  tab: WorkspaceTab | null,
  pageOwned: WorkspacePageIds,
): Promise<WorkspaceParent | null> | WorkspaceParent | null {
  const targetId = workspaceParentTarget(tab, pageOwned)
  if (!targetId) return null
  // The parent question is OPTIONAL enrichment: a client that does not
  // implement the endpoint (partial test doubles, an older build) gets the
  // honest "no answer" — the strip resolves from page/tab data alone rather
  // than crashing on a missing method.
  if (typeof apiClient.getWorkspaceContextParent !== 'function') return null
  let pending = cache.get(targetId)
  if (!pending) {
    pending = apiClient
      .getWorkspaceContextParent(targetId)
      .then((response) => response.parent ?? null)
      .catch(() => null)
    cache.set(targetId, pending)
  }
  return pending
}

/** Identity change: access is identity-scoped, so cached answers for the PRIOR
 *  actor must never serve the new one. */
export function clearWorkspaceParentCache(): void {
  cache.clear()
}