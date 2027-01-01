/**
 * WorkspaceContextHost — mounts the context strip + the collapsible panel in
 * the shell header (plan M2).
 *
 * Owns ONLY panel presentation state (open + selected tab), persisted in the
 * DEDICATED preference store (panelPreference.ts) — never in project, tab, or
 * identity data. Opening a panel tab or inspecting Access does NOT rebind the
 * analysis, scroll, or chat thread: the host renders no viewer content and
 * touches no navigation state beyond the panel itself.
 *
 * The strip's resolution comes from useWorkspaceContext (settled active tab +
 * page-owned ids + authorized parents) — never the last-visited project,
 * breadcrumb origin, or chat thread.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useOptionalCurrentUser } from '../../identity/CurrentUserProvider'
import { useSurfaceRegistry } from '../../surfaces/registry'
import { resolveSurfaceFromPath } from '../../surfaces/resolveSurface'
import {
  useWorkspaceContext,
  type ResolvedWorkspaceContext,
} from './WorkspaceContextResolver'
import { workspaceParentResolver, clearWorkspaceParentCache } from './workspaceParentResolver'
import { WorkspaceContextStrip } from './WorkspaceContextStrip'
import { WorkspaceContextPanel } from './WorkspaceContextPanel'
import { loadPanelPrefs, savePanelPrefs, type WorkspacePanelPrefs } from './panelPreference'

export interface WorkspaceContextHostProps {
  /** Optional surface label for the strip's middle segment (registry label). */
  surfaceLabel?: string
  /** Optional asset title (display text) for the middle segment. */
  assetTitle?: string | null
  /** Exposed for tests/monitoring: the resolved context. */
  onContext?: (context: ResolvedWorkspaceContext) => void
}

export function WorkspaceContextHost({ surfaceLabel: surfaceLabelProp, assetTitle: assetTitleProp, onContext }: WorkspaceContextHostProps) {
  const me = useOptionalCurrentUser()
  const location = useLocation()
  const registry = useSurfaceRegistry()
  // The authorized-parent question is answered by the SERVER (the shared
  // resolver — the same implementation the chat bridge and harness pages
  // use), never inferred from visit history.
  const { context, refresh } = useWorkspaceContext({ resolveParent: workspaceParentResolver })

  // Surface label + active asset title from the ROUTE + the declarative
  // registry (DATA, never hardcoded) — the same resolution the old surface
  // chip used, so the strip keeps the surface/selection indication.
  const resolved = resolveSurfaceFromPath(location.pathname)
  const routeLabel=location.pathname==='/gather'?'Gather':location.pathname==='/library'?'Library':undefined
  const surfaceLabel =
    surfaceLabelProp ?? routeLabel ?? registry?.find((s) => s.id === resolved.surface)?.label ?? resolved.label
  const assetTitle =
    assetTitleProp !== undefined ? assetTitleProp : resolved.active.objectType !== 'root' ? resolved.active.label : null
  const [prefs, setPrefs] = useState<WorkspacePanelPrefs>(() => loadPanelPrefs())

  // Identity change: clear stale actor detail — refresh bumps the resolver
  // generation (a late parent answer for the PRIOR identity is dropped) and
  // the Access tab's own generation guard clears its in-flight response.
  const lastUserId = useRef<string | null | undefined>(undefined)
  useEffect(() => {
    const id = me?.currentUserId ?? null
    if (lastUserId.current !== undefined && lastUserId.current !== id) {
      // Access is identity-scoped: drop the PRIOR actor's cached parent
      // answers, then bump the resolver generation (a late answer for the
      // prior identity is dropped).
      clearWorkspaceParentCache()
      refresh()
    }
    lastUserId.current = id
  }, [me?.currentUserId, refresh])

  useEffect(() => {
    onContext?.(context)
  }, [context, onContext])

  const update = useCallback((next: WorkspacePanelPrefs) => {
    setPrefs(next)
    savePanelPrefs(next)
  }, [])

  const openProject = useCallback(() => {
    update({ open: true, tab: 'project' })
  }, [update])
  const openAccess = useCallback(() => {
    update({ open: true, tab: 'access' })
  }, [update])
  const close = useCallback(() => {
    update({ ...prefs, open: false })
  }, [update, prefs])

  return (
    <>
      <WorkspaceContextStrip
        context={context}
        surfaceLabel={surfaceLabel}
        assetTitle={assetTitle}
        onOpenProject={openProject}
        onOpenAccess={openAccess}
        panelOpen={prefs.open}
        panelTab={prefs.tab}
      />
      <WorkspaceContextPanel
        open={prefs.open}
        tab={prefs.tab}
        onTabChange={(tab) => update({ ...prefs, tab })}
        onClose={close}
        context={context}
        surfaceLabel={surfaceLabel}
      />
    </>
  )
}