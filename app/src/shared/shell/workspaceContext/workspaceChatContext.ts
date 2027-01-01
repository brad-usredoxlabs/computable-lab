/**
 * workspaceChatContext — the chat-side view of the resolved workspace context
 * (plan M5).
 *
 * The chat payload mirrors the strip: identifiers + scope ONLY (titles are
 * display text; the tree and permission details are fetched on demand). The
 * mapping is a PURE function of the resolved context, so the captured chat
 * request and the strip can never disagree — they read the same description.
 *
 * NOTE on the slice vocabulary: the `workspace` slice id is contractually
 * declared NOT PUBLISHED (chat-hosts.yaml slices:, pinned by
 * chatDoorRegistry.contract.test.ts pin 3). This module therefore grounds chat
 * through the bridge's PAGE-OWNED `base` registration (the CollectorBase the
 * door already passes) — not through a new slice publication.
 */
import type { AiContext } from '../../../types/aiContext'
import type { CollectorBase } from '../../lib/collectSurfaceContext'
import type { ResolvedWorkspaceContext } from './WorkspaceContextResolver'

/** The compact workspace identifiers that ride the chat context. */
export interface WorkspaceChatIdentifiers {
  studyId?: string
  runId?: string
  analysisOwner?: { conversationId?: string; taskId?: string; actionId?: string }
  paperId?: string
  pinnedRevision?: string
  recordId?: string
  innerAssetId?: string
  scopeKind: ResolvedWorkspaceContext['scopeKind']
  state: ResolvedWorkspaceContext['state']
}

export function workspaceChatIdentifiers(context: ResolvedWorkspaceContext): WorkspaceChatIdentifiers {
  const ids: WorkspaceChatIdentifiers = {
    scopeKind: context.scopeKind,
    state: context.state,
  }
  const p = context.pageOwned
  if (p.studyId) ids.studyId = p.studyId
  else if (context.state === 'resolved' && context.parent?.relationship === 'authorized' && context.parent.studyId)
    ids.studyId = context.parent.studyId
  if (p.runId) ids.runId = p.runId
  if (p.analysisOwner) ids.analysisOwner = p.analysisOwner
  if (p.paperId) ids.paperId = p.paperId
  if (p.pinnedRevision) ids.pinnedRevision = p.pinnedRevision
  if (p.recordId) ids.recordId = p.recordId
  if (p.innerAssetId) ids.innerAssetId = p.innerAssetId
  return ids
}

/**
 * The thread scope for the resolved context: the working asset's canonical id
 * (GC run, paper review, record, inner asset) or the project. ABSENT (never
 * undefined) when unscoped — the server's reserved "_" bucket then holds the
 * thread, exactly like the existing scope-settle contract.
 */
export function workspaceChatScope(context: ResolvedWorkspaceContext): string | undefined {
  const p = context.pageOwned
  const scope =
    p.runId ??
    p.paperId ??
    p.recordId ??
    p.innerAssetId ??
    p.studyId ??
    context.parent?.studyId
  return scope
}

/**
 * The page-owned CollectorBase the door passes to SurfaceChatBridge: the
 * resolved identifiers + scope, compact. The departing asset is cleared while
 * loading (state !== 'resolved' carries no identifiers beyond the state
 * marker), and the existing scope-settle behavior owns the provisional window.
 */
export function workspaceChatBase(context: ResolvedWorkspaceContext, surfaceLabel?: string): CollectorBase {
  const identifiers = workspaceChatIdentifiers(context)
  const scope = workspaceChatScope(context)
  const aiContext: AiContext = {
    surface: 'analysis',
    summary: surfaceLabel ?? context.title ?? '',
    surfaceContext: { workspace: identifiers },
  }
  return {
    context: aiContext,
    ...(scope !== undefined ? { scope } : {}),
  }
}