/**
 * WorkspaceContextResolver — the ONE read-only description of "what work is
 * active right now", consumed by the context strip, the project navigator and
 * the chat bridge (workspace-context plan M1).
 *
 * Resolution inputs (and ONLY these):
 *   1. the SETTLED active workspace tab (OpenTabsState.activeTabId);
 *   2. page-owned identifiers (the WorkspaceContextRegistry — a page publishes
 *      the ids IT owns: studyId, runId, analysis owner, paper/revision);
 *   3. authorized parent relationships (a resolver hook answer — whether the
 *      viewer may see the parent, and what it is).
 *
 * What can NEVER establish the answer (principles 13/14 — navigation is not a
 * consent or ownership event):
 *   - the most-recently-VISITED project (activeProjectFromTabs steps 2/3 are
 *     a different question with different callers);
 *   - the breadcrumb origin (TabBreadcrumb represents the route of arrival);
 *   - the chat thread (a thread has other purposes).
 *
 * Titles are DISPLAY TEXT only: they ride along for the strip, never identity.
 * Identity is ids (studyId/runId/recordId/reviewId), and GC keeps BOTH the run
 * and the working-analysis owner (two analyses may share a run), Paper Intake
 * keeps the paper (reviewId) and the pinned revision.
 *
 * Explicit states: loading / inaccessible / unknown-relationship / unscoped /
 * resolved. A stale tab's late response must NEVER repopulate title or
 * project — the session generation guard (createResolverSession) drops any
 * commit whose generation is not current.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useOptionalOpenTabs, type OpenTabsState } from '../OpenTabsContext'
import type { WorkspaceTab } from '../../../event-editor/workspace/types'

// ---------------------------------------------------------------------------
// The resolved description
// ---------------------------------------------------------------------------

export type WorkspaceContextState =
  | 'resolved'
  | 'loading'
  | 'inaccessible'
  | 'unknown-relationship'
  | 'unscoped'

/** The working-analysis owner (GC): two analyses may share one run, so the
 *  owner conversation/task/action is preserved NEXT TO the runId. */
export interface WorkspaceAnalysisOwner {
  conversationId?: string
  taskId?: string
  actionId?: string
}

export interface ResolvedWorkspaceContext {
  state: WorkspaceContextState
  /** The active workspace tab (ids only — the tab IS the identity). */
  activeTab: WorkspaceTab | null
  /** Page-owned identifiers the active page published for this tab. */
  pageOwned: WorkspacePageIds
  /** Verified parent scope: a project (study) the viewer may see, or null. */
  parent: WorkspaceParent | null
  /** 'project' | 'library' | 'unscoped' — the strip's first segment. */
  scopeKind: 'project' | 'library' | 'unscoped'
  /** The PROJECT SCOPE's display title (never identity): the project tab's
   *  own title, or the authorized parent's title for an inner tab. Null when
   *  the scope has no verifiable title (the strip then falls back to the id). */
  scopeTitle: string | null
  /** Display title for the strip (never identity). */
  title: string | null
  /** How the resolution was reached — direct link / refresh / back-forward /
   *  tab switch. Recorded, never used for ownership. */
  arrival: 'direct-link' | 'refresh' | 'back-forward' | 'tab-switch' | 'initial'
}

export interface WorkspacePageIds {
  studyId?: string
  runId?: string
  /** GC working-analysis owner (conversation/task/action). */
  analysisOwner?: WorkspaceAnalysisOwner
  /** Paper Intake: the paper (review) + the pinned revision. */
  paperId?: string
  pinnedRevision?: string
  /** The active inner asset id when a project tab hosts its own workspace tabs. */
  innerAssetId?: string
  /** Generic record id (record-edit tabs etc.). */
  recordId?: string
}

export interface WorkspaceParent {
  /** Present ONLY on the authorized path — a denied/unknown relationship
   *  never names the parent (the server's leak posture). */
  studyId?: string
  /** Display text only (authorized path only). */
  title?: string
  /** How the parent relationship was verified: 'denied' => the viewer may NOT
   *  see the parent (inaccessible — no title leaks); 'unknown' => the
   *  relationship could not be established. */
  relationship: 'authorized' | 'denied' | 'unknown'
}

// ---------------------------------------------------------------------------
// The page-owned identifier registry (page-owned registrations, M1/M5)
// ---------------------------------------------------------------------------

type RegistryListener = () => void

/**
 * A tiny store (write + subscribe, the SurfaceSliceStore idiom) through which
 * PAGES publish the identifiers they own for the active tab. The resolver reads
 * it; the chat bridge reads the same resolved context — ONE description, no
 * per-page duplication. Render-safe writes (ref), version bumps in effects.
 */
class WorkspaceContextRegistryStore {
  private entries = new Map<string, WorkspacePageIds>()
  private listeners = new Set<RegistryListener>()
  private version = 0

  /** Render-safe publish: a page may publish on EVERY render, so the store
   *  only bumps the version (and notifies) when the ids actually CHANGED —
   *  an unchanged re-publish is a no-op, which is what keeps a
   *  publish-during-render page from looping the subscriber re-renders. */
  publish(tabId: string, ids: WorkspacePageIds): void {
    const before = this.entries.get(tabId)
    if (before && shallowEqualIds(before, ids)) return
    this.entries.set(tabId, ids)
    this.version += 1
    for (const l of this.listeners) l()
  }

  clear(tabId: string): void {
    if (!this.entries.delete(tabId)) return
    this.version += 1
    for (const l of this.listeners) l()
  }

  get(tabId: string | null | undefined): WorkspacePageIds | undefined {
    if (!tabId) return undefined
    return this.entries.get(tabId)
  }

  getVersion(): number {
    return this.version
  }

  subscribe(listener: RegistryListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
}

export const workspaceContextRegistry = new WorkspaceContextRegistryStore()

function shallowEqualIds(a: WorkspacePageIds, b: WorkspacePageIds): boolean {
  const aOwner = a.analysisOwner
  const bOwner = b.analysisOwner
  const ownerEqual =
    aOwner === bOwner ||
    (!!aOwner &&
      !!bOwner &&
      aOwner.conversationId === bOwner.conversationId &&
      aOwner.taskId === bOwner.taskId &&
      aOwner.actionId === bOwner.actionId)
  return (
    a.studyId === b.studyId &&
    a.runId === b.runId &&
    a.paperId === b.paperId &&
    a.pinnedRevision === b.pinnedRevision &&
    a.recordId === b.recordId &&
    a.innerAssetId === b.innerAssetId &&
    ownerEqual
  )
}

/**
 * Publish the page-owned identifiers for a tab (render-safe). Returns an
 * unsubscribe that CLEARS the entry on unmount — a departing page's ids must
 * not stay registered (the strip clears the departing asset during load).
 */
export function useRegisterWorkspaceContext(tabId: string | null | undefined, ids: WorkspacePageIds): void {
  const idsRef = useRef(ids)
  idsRef.current = ids
  if (tabId) workspaceContextRegistry.publish(tabId, ids)
  useEffect(() => {
    if (!tabId) return
    workspaceContextRegistry.publish(tabId, idsRef.current)
    return () => {
      workspaceContextRegistry.clear(tabId)
    }
  }, [tabId])
}

// ---------------------------------------------------------------------------
// The pure resolver
// ---------------------------------------------------------------------------

export interface ResolveWorkspaceContextInput {
  tabs: OpenTabsState | null | undefined
  /** Page-owned ids for the active tab (from the registry). */
  pageOwned?: WorkspacePageIds
  /** The authorized-parent answer for the active tab (null = not yet answered
   *  => loading; { relationship:'unknown' } => unknown-relationship). */
  parent?: WorkspaceParent | null
  /** Whether the parent question is still in flight. */
  parentLoading?: boolean
  arrival?: ResolvedWorkspaceContext['arrival']
}

/** Project-tab kinds whose studyId is the scope; inner kinds keep their owner. */
function scopeOfTab(tab: WorkspaceTab | null): { scopeKind: 'project' | 'library' | 'unscoped'; studyId?: string } {
  if (!tab) return { scopeKind: 'unscoped' }
  switch (tab.kind) {
    case 'project':
    case 'sequence-library':
      return { scopeKind: 'project', studyId: tab.studyId }
    case 'gc-analysis':
    case 'gc-review':
    case 'protocol-workbench':
    case 'paper-intake':
    case 'record-edit':
    case 'deck':
    case 'execution':
      // Inner assets: scope comes from the page-owned studyId when the page
      // published one, else the parent resolver answers, else unscoped.
      return { scopeKind: 'unscoped' }
    default:
      return { scopeKind: 'unscoped' }
  }
}

/**
 * The identifiers the SETTLED tab itself carries (the tab IS the identity —
 * these are settled-tab facts, not navigation guesses). Page-owned ids WIN
 * over tab-derived ones; the merge below layers pageOwned on top of this.
 */
function tabOwnedIds(tab: WorkspaceTab | null): WorkspacePageIds {
  if (!tab) return {}
  switch (tab.kind) {
    case 'project':
    case 'sequence-library':
    case 'sequence-alignment':
      return { studyId: tab.studyId }
    case 'gc-analysis':
    case 'gc-review':
    case 'protocol-workbench':
      return {
        runId: tab.runId,
        ...(tab.conversationId || tab.taskId || tab.actionId
          ? {
              analysisOwner: {
                ...(tab.conversationId ? { conversationId: tab.conversationId } : {}),
                ...(tab.taskId ? { taskId: tab.taskId } : {}),
                ...(tab.actionId ? { actionId: tab.actionId } : {}),
              },
            }
          : {}),
      }
    case 'run':
      return { runId: tab.runId }
    case 'execution':
      return { runId: tab.runId }
    case 'paper-intake':
      return {
        ...(tab.reviewId ? { paperId: tab.reviewId } : {}),
        ...(tab.pinnedRevision ? { pinnedRevision: tab.pinnedRevision } : {}),
        ...(tab.conversationId || tab.taskId || tab.actionId
          ? {
              analysisOwner: {
                ...(tab.conversationId ? { conversationId: tab.conversationId } : {}),
                ...(tab.taskId ? { taskId: tab.taskId } : {}),
                ...(tab.actionId ? { actionId: tab.actionId } : {}),
              },
            }
          : {}),
      }
    case 'record-edit':
    case 'protocol-review':
    case 'lab-entity':
      return { recordId: tab.recordId }
    case 'claim':
      return { recordId: tab.claimId }
    default:
      return {}
  }
}

/**
 * The ONE resolver. Pure: same input => same output; no fetches, no timers.
 * The stale-response guard lives in createResolverSession (below).
 */
export function resolveWorkspaceContext(input: ResolveWorkspaceContextInput): ResolvedWorkspaceContext {
  const { tabs, pageOwned, parent, parentLoading, arrival = 'initial' } = input
  const activeTab = tabs?.tabs.find((t) => t.tab.id === tabs.activeTabId)?.tab ?? null

  // Loading: the parent question is in flight and this tab's scope depends on
  // it. The strip shows the LOADING state — never the departing asset.
  if (parentLoading && !pageOwned?.studyId && scopeOfTab(activeTab).scopeKind === 'unscoped') {
    return {
      state: 'loading',
      activeTab,
      pageOwned: pageOwned ?? {},
      parent: null,
      scopeKind: 'unscoped',
      scopeTitle: null,
      title: null,
      arrival,
    }
  }

  const tabScope = scopeOfTab(activeTab)
  const studyId = pageOwned?.studyId ?? tabScope.studyId

  // Inaccessible: the parent answer says the viewer may NOT see the parent —
  // the strip shows the state, never the parent's title.
  if (parent && parent.relationship === 'denied' && !tabScope.studyId) {
    return {
      state: 'inaccessible',
      activeTab,
      pageOwned: pageOwned ?? {},
      parent: null,
      scopeKind: 'unscoped',
      scopeTitle: null,
      title: null,
      arrival,
    }
  }

  // Unknown relationship: the parent could not be established — explicit,
  // never guessed from visit history.
  if (parent && parent.relationship === 'unknown' && studyId && !tabScope.studyId) {
    return {
      state: 'unknown-relationship',
      activeTab,
      pageOwned: pageOwned ?? {},
      parent: null,
      scopeKind: 'unscoped',
      scopeTitle: null,
      title: activeTab ? activeTab.title : null,
      arrival,
    }
  }

  if (!activeTab && !studyId) {
    return {
      state: 'unscoped',
      activeTab: null,
      pageOwned: pageOwned ?? {},
      parent: parent && parent.relationship === 'authorized' ? parent : null,
      scopeKind: 'unscoped',
      scopeTitle: null,
      title: null,
      arrival,
    }
  }

  const parentResolved =
    parent && parent.relationship === 'authorized' ? parent : null

  // Scope segment: a verified project (tab-owned, page-owned, or authorized
  // parent); a personal paper with no project is MY LIBRARY; anything else is
  // unscoped. Never the last-visited project.
  let scopeKind: 'project' | 'library' | 'unscoped' = 'unscoped'
  if (studyId || tabScope.scopeKind === 'project' || parentResolved) scopeKind = 'project'
  else if (activeTab?.kind === 'paper-intake') scopeKind = 'library'

  // The tab's OWN identifiers (a project tab's studyId, a GC tab's runId +
  // working-analysis owner, a paper tab's reviewId + pinned revision, a
  // record tab's recordId) are settled-tab facts — they ride the resolved
  // identifiers so the strip, navigator, Access panel, and chat all see ONE
  // description. Page-owned ids (published by the page at runtime) win over
  // tab-derived ones.
  const mergedPageOwned: WorkspacePageIds = {
    ...tabOwnedIds(activeTab),
    ...(pageOwned ?? {}),
  }

  // The scope segment's display title: a project tab's OWN title (the tab is
  // the project scope), else the authorized parent's title (an inner tab's
  // project). Titles are DISPLAY TEXT only — identity stays the ids.
  const scopeTitle =
    scopeKind === 'project'
      ? activeTab && (activeTab.kind === 'project' || activeTab.kind === 'sequence-library')
        ? activeTab.title
        : parentResolved?.title ?? null
      : null

  return {
    state: 'resolved',
    activeTab,
    pageOwned: mergedPageOwned,
    parent: parentResolved,
    scopeKind,
    scopeTitle,
    title: activeTab ? activeTab.title : parentResolved?.title ?? null,
    arrival,
  }
}

// ---------------------------------------------------------------------------
// The stale-response guard (late-response race, M1 gate)
// ---------------------------------------------------------------------------

export interface ResolverSession<T> {
  /** Begin a new resolution generation; returns its token. */
  begin: () => number
  /** Commit a result IF its generation is still current. Returns false (and
   *  drops the result) when a newer generation has begun — a stale tab's late
   *  response can never repopulate title/project. */
  commit: (generation: number, value: T) => boolean
  /** The current generation. */
  current: () => number
}

export function createResolverSession<T>(): ResolverSession<T> {
  let generation = 0
  return {
    begin: () => {
      generation += 1
      return generation
    },
    commit: (gen, _value) => gen === generation,
    current: () => generation,
  }
}

// ---------------------------------------------------------------------------
// The React hook — resolves from the LIVE open-tabs state + registry
// ---------------------------------------------------------------------------

export interface UseWorkspaceContextOptions {
  /** Optional parent resolver: answers whether the viewer may see the parent
   *  of the active tab's scope. Absent => the resolver answers from
   *  page-owned/tab data alone (no parent question => never loading).
   *  Returning null SYNCHRONOUSLY (not a promise) declares "no parent
   *  question for this tab" — the strip never shows a loading state for a
   *  tab that names no target to ask about. */
  resolveParent?: (
    tab: WorkspaceTab | null,
    pageOwned: WorkspacePageIds,
  ) => Promise<WorkspaceParent | null> | WorkspaceParent | null
}

export interface UseWorkspaceContextResult {
  context: ResolvedWorkspaceContext
  /** Re-resolve (e.g. after an identity change) — bumps the generation, so
   *  any in-flight late response is dropped. */
  refresh: () => void
}

export function useWorkspaceContext(options: UseWorkspaceContextOptions = {}): UseWorkspaceContextResult {
  const openTabs = useOptionalOpenTabs()
  const tabs = openTabs?.state ?? null
  // The generation guard is typed on the PARENT ANSWER (the only async value
  // the hook commits): a late answer for a departed tab is dropped.
  const sessionRef = useRef(createResolverSession<WorkspaceParent | null>())
  const [parent, setParent] = useState<WorkspaceParent | null>(null)
  const [parentLoading, setParentLoading] = useState(false)
  const registryVersion = useRegistryVersion()
  const resolveParentRef = useRef(options.resolveParent)
  resolveParentRef.current = options.resolveParent

  // The SYNCHRONOUS resolution: same render as the tabs/registry change — the
  // strip never shows a stale title between a tab switch and an effect.
  const activeTabId = tabs?.activeTabId ?? null
  const pageOwned = workspaceContextRegistry.get(activeTabId)
  const synchronous = useMemo(
    () =>
      resolveWorkspaceContext({
        tabs,
        pageOwned,
        parent,
        parentLoading,
        arrival: 'tab-switch',
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tabs, pageOwned, parent, parentLoading, registryVersion],
  )

  // The parent question (when a resolver is supplied) runs behind the
  // generation guard: a late answer for a DEPARTED tab is dropped, never
  // committed (the M1 stale-response race). A SYNCHRONOUS null answer
  // ("no target to ask about") never opens the loading window.
  useEffect(() => {
    const resolveParent = resolveParentRef.current
    if (!resolveParent) return
    const tab = tabs?.tabs.find((t) => t.tab.id === tabs.activeTabId)?.tab ?? null
    const question = resolveParent(tab, workspaceContextRegistry.get(tabs?.activeTabId) ?? {})
    if (question === null) {
      setParent(null)
      setParentLoading(false)
      return
    }
    const generation = sessionRef.current.begin()
    setParentLoading(true)
    let cancelled = false
    void Promise.resolve(question).then((answer) => {
      if (cancelled) return
      if (!sessionRef.current.commit(generation, answer)) return
      setParent(answer)
      setParentLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [tabs, registryVersion])

  const refresh = useCallback(() => {
    // Identity change / navigation: bump the generation so any in-flight late
    // response is dropped, and clear the prior parent answer.
    sessionRef.current.begin()
    setParent(null)
    setParentLoading(false)
  }, [])

  return useMemo(() => ({ context: synchronous, refresh }), [synchronous, refresh])
}

function useRegistryVersion(): number {
  const [version, setVersion] = useState(() => workspaceContextRegistry.getVersion())
  useEffect(() => workspaceContextRegistry.subscribe(() => setVersion(workspaceContextRegistry.getVersion())), [])
  return version
}