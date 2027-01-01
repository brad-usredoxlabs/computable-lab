/**
 * WorkspaceContextPanel — the ONE collapsible left panel (plan M2/M3/M4).
 *
 * Two tabs: Project and Access.
 *  - PROJECT: the project switcher + the current asset highlighted in its
 *    project + related assets grouped by type (the project inventory). Loading
 *    is on demand with SERVER-SIDE viewer filtering (the /records endpoint
 *    already filters per user — no fetch-all). Switching projects opens or
 *    focuses the project's workspace tab; choosing an asset opens or focuses
 *    its canonical destination. Re-clicking an asset is idempotent (no
 *    duplicate tabs). Reparenting/sharing/integration/PDF/analysis creation
 *    stay OUT of this panel — separate explicit operations.
 *  - ACCESS: the current identity + effective access on the active target,
 *    from the narrow self-only server read (GET /workspace-context/access).
 *    A denied/forbidden/unavailable lookup reveals NO private title or
 *    membership. Identity change clears stale detail (the generation guard).
 *
 * The panel is navigation UI: opening it or inspecting Access must not rebind
 * the analysis, scroll, or chat thread.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { apiClient, type WorkspaceContextAccessResponse } from '../../api/client'
import { useOptionalOpenTabs } from '../OpenTabsContext'
import { useOptionalCurrentUser } from '../../identity/CurrentUserProvider'
import { useProjectInventory, type InventorySection } from '../../../event-editor/right-pane/useProjectInventory'
import { recordEditTabId, projectTabId } from '../../../event-editor/workspace/types'
import type { ResolvedWorkspaceContext } from './WorkspaceContextResolver'
import './WorkspaceContextPanel.css'

export interface WorkspaceContextPanelProps {
  open: boolean
  tab: 'project' | 'access'
  onTabChange: (tab: 'project' | 'access') => void
  onClose: () => void
  context: ResolvedWorkspaceContext
  /** Returns the surface label for a project (registry label when available). */
  surfaceLabel?: string
}

interface ProjectSummary {
  studyId: string
  title: string
}

export function WorkspaceContextPanel({
  open,
  tab,
  onTabChange,
  onClose,
  context,
  surfaceLabel,
}: WorkspaceContextPanelProps) {
  const panelRef = useRef<HTMLDivElement>(null)
  const previousFocus = useRef<HTMLElement | null>(null)

  // Escape dismisses the drawer and returns focus to the opener (M2 gate).
  useEffect(() => {
    if (!open) return
    previousFocus.current = document.activeElement as HTMLElement | null
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
      }
    }
    document.addEventListener('keydown', onKey)
    // Focus the panel for keyboard users.
    panelRef.current?.focus()
    return () => {
      document.removeEventListener('keydown', onKey)
      previousFocus.current?.focus?.()
    }
  }, [open, onClose])

  if (!open) return null

  return (
    <div
      className="workspace-context-panel"
      data-testid="workspace-context-panel"
      ref={panelRef}
      tabIndex={-1}
      role={tab === 'project' ? 'region' : 'region'}
      aria-label={tab === 'project' ? 'Project navigator' : 'Access details'}
    >
      <div className="workspace-context-panel__header">
        <div className="workspace-context-panel__tabs" role="tablist" aria-label="Workspace panel">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'project'}
            data-testid="workspace-panel-tab-project"
            className={tab === 'project' ? 'workspace-context-panel__tab workspace-context-panel__tab--active' : 'workspace-context-panel__tab'}
            onClick={() => onTabChange('project')}
          >
            Project
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'access'}
            data-testid="workspace-panel-tab-access"
            className={tab === 'access' ? 'workspace-context-panel__tab workspace-context-panel__tab--active' : 'workspace-context-panel__tab'}
            onClick={() => onTabChange('access')}
          >
            Access
          </button>
        </div>
        <button
          type="button"
          className="workspace-context-panel__close"
          aria-label="Close workspace panel"
          data-testid="workspace-panel-close"
          onClick={onClose}
        >
          ✕
        </button>
      </div>
      <div className="workspace-context-panel__body">
        {tab === 'project' ? (
          <ProjectTab context={context} surfaceLabel={surfaceLabel} />
        ) : (
          <AccessTab context={context} />
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Project tab
// ---------------------------------------------------------------------------

function ProjectTab({ context, surfaceLabel }: { context: ResolvedWorkspaceContext; surfaceLabel?: string }) {
  const openTabs = useOptionalOpenTabs()
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null)
  const [projectsError, setProjectsError] = useState<string | null>(null)

  // On-demand load of the viewer's projects (server-side filtered — the
  // /records endpoint answers per-user; no fetch-all of every record).
  useEffect(() => {
    let cancelled = false
    apiClient
      .listRecordsByKind('study', 100)
      .then(({ records }) => {
        if (cancelled) return
        setProjects(
          records.map((record) => ({
            studyId: record.recordId,
            title:
              (record.payload as { name?: string; title?: string })?.name ??
              (record.payload as { title?: string })?.title ??
              record.recordId,
          })),
        )
        setProjectsError(null)
      })
      .catch(() => {
        if (!cancelled) setProjectsError('Projects unavailable')
      })
    return () => {
      cancelled = true
    }
  }, [])

  const activeStudyId = context.pageOwned.studyId ?? context.parent?.studyId ?? null

  // Idempotent project switch: focus the existing tab when open, else open.
  // The CANONICAL projectTabId is the same id every other opener uses, so a
  // project already open from anywhere focuses instead of duplicating.
  const switchProject = useCallback(
    (studyId: string, title: string) => {
      if (!openTabs) return
      const canonicalId = projectTabId(studyId)
      const existing = openTabs.state.tabs.find(
        (t) => t.tab.id === canonicalId || (t.tab.kind === 'project' && t.tab.studyId === studyId),
      )
      if (existing) {
        openTabs.activateTab(existing.tab.id)
        return
      }
      openTabs.openTab({ id: canonicalId, kind: 'project', studyId, title })
    },
    [openTabs],
  )

  const sections = useProjectInventory(activeStudyId ?? '')

  return (
    <div className="workspace-context-panel__projects" data-testid="workspace-panel-projects">
      <div className="workspace-context-panel__section-label">Projects</div>
      {projectsError ? (
        <div className="workspace-context-panel__error" data-testid="workspace-panel-projects-error">
          {projectsError}
        </div>
      ) : null}
      {projects === null && !projectsError ? (
        <div className="workspace-context-panel__loading" data-testid="workspace-panel-projects-loading">
          Loading projects…
        </div>
      ) : null}
      {projects?.length === 0 ? (
        <div className="workspace-context-panel__empty" data-testid="workspace-panel-projects-empty">
          No accessible projects
        </div>
      ) : null}
      <ul className="workspace-context-panel__project-list" role="listbox" aria-label="Projects">
        {(projects ?? []).map((project) => (
          <li key={project.studyId}>
            <button
              type="button"
              role="option"
              aria-selected={project.studyId === activeStudyId}
              data-testid={`workspace-panel-project-${project.studyId}`}
              className={
                project.studyId === activeStudyId
                  ? 'workspace-context-panel__project workspace-context-panel__project--active'
                  : 'workspace-context-panel__project'
              }
              title={project.title}
              onClick={() => switchProject(project.studyId, project.title)}
            >
              {project.title}
              {project.studyId === activeStudyId ? ' ✓' : ''}
            </button>
          </li>
        ))}
      </ul>

      {activeStudyId ? (
        <>
          <div className="workspace-context-panel__section-label">
            In {projects?.find((p) => p.studyId === activeStudyId)?.title ?? activeStudyId}
            {surfaceLabel ? ` · ${surfaceLabel}` : ''}
          </div>
          <InventorySections sections={sections.sections} loading={sections.loading} />
        </>
      ) : null}
    </div>
  )
}

function InventorySections({ sections, loading }: { sections: InventorySection[]; loading: boolean }) {
  if (loading && sections.length === 0) {
    return (
      <div className="workspace-context-panel__loading" data-testid="workspace-panel-inventory-loading">
        Loading assets…
      </div>
    )
  }
  if (sections.length === 0) {
    return (
      <div className="workspace-context-panel__empty" data-testid="workspace-panel-inventory-empty">
        This project has no listed assets
      </div>
    )
  }
  return (
    <div data-testid="workspace-panel-inventory">
      {sections.map((section) => (
        <div key={section.key} className="workspace-context-panel__group">
          <div className="workspace-context-panel__group-label">{section.label}</div>
          <ul role="list">
            {section.records.map((record) => (
              <li key={`${section.key}:${record.recordId}`}>
                <InventoryRow record={record} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}

function InventoryRow({ record }: { record: { recordId: string; kind: string; title: string; editable?: boolean } }) {
  const openTabs = useOptionalOpenTabs()
  // Idempotent asset open: focus the existing record-edit tab when one is
  // open, else open the canonical destination. The CANONICAL recordEditTabId
  // (`record:${id}`) is the SAME id FindTabPanel/RecordHostPage use, so a
  // record already open from the Find tree focuses instead of stacking a
  // duplicate tab (M3 no-duplicate-tabs gate). Re-click never duplicates.
  const openAsset = useCallback(() => {
    if (!openTabs || record.editable === false) return
    const canonicalId = recordEditTabId(record.recordId)
    const existing = openTabs.state.tabs.find(
      (t) =>
        t.tab.id === canonicalId ||
        (t.tab.kind === 'record-edit' && (t.tab as { recordId?: string }).recordId === record.recordId),
    )
    if (existing) {
      openTabs.activateTab(existing.tab.id)
      return
    }
    openTabs.openTab({
      id: canonicalId,
      kind: 'record-edit',
      recordId: record.recordId,
      recordKind: record.kind,
      title: record.title,
    })
  }, [openTabs, record])

  return (
    <button
      type="button"
      data-testid={`workspace-panel-asset-${record.recordId}`}
      className="workspace-context-panel__asset"
      disabled={record.editable === false}
      title={record.title}
      onClick={openAsset}
    >
      {record.title}
    </button>
  )
}

// ---------------------------------------------------------------------------
// Access tab
// ---------------------------------------------------------------------------

function AccessTab({ context }: { context: ResolvedWorkspaceContext }) {
  const me = useOptionalCurrentUser()
  const [access, setAccess] = useState<WorkspaceContextAccessResponse | null>(null)
  const [accessError, setAccessError] = useState<string | null>(null)
  // Generation guard: a late response for a DEPARTED target/identity is
  // dropped, never committed (the M4 stale-actor rule).
  const generation = useRef(0)

  const targetId =
    context.pageOwned.recordId ??
    context.pageOwned.innerAssetId ??
    context.pageOwned.paperId ??
    context.pageOwned.runId ??
    null

  useEffect(() => {
    const gen = ++generation.current
    setAccess(null)
    setAccessError(null)
    if (!targetId) return
    let cancelled = false
    apiClient
      .getWorkspaceContextAccess(targetId)
      .then((response) => {
        if (cancelled || gen !== generation.current) return
        setAccess(response)
      })
      .catch(() => {
        if (cancelled || gen !== generation.current) return
        // Denied/forbidden/unavailable: NO private title or membership.
        setAccessError('Access details unavailable')
      })
    return () => {
      cancelled = true
    }
  }, [targetId, me?.currentUserId])

  const identityLabel = me?.currentUser?.displayName ?? me?.currentUser?.username ?? null
  const contextLabel = me?.isSystem ? 'System context' : me?.currentUserId ? 'Authenticated session' : 'No local user'

  return (
    <div className="workspace-context-panel__access" data-testid="workspace-panel-access">
      <div className="workspace-context-panel__section-label">Who am I</div>
      <div data-testid="workspace-panel-identity">
        {identityLabel ?? 'Unknown'} · {contextLabel}
        {me?.currentUserId ? ` (${me.currentUserId})` : ''}
      </div>

      <div className="workspace-context-panel__section-label">What can I do here</div>
      {!targetId ? (
        <div data-testid="workspace-panel-access-unscoped">No active asset to inspect</div>
      ) : accessError ? (
        <div data-testid="workspace-panel-access-error">{accessError}</div>
      ) : !access ? (
        <div data-testid="workspace-panel-access-loading">Checking access…</div>
      ) : (
        <div data-testid="workspace-panel-access-detail">
          <ul className="workspace-context-panel__capabilities">
            {(Object.keys(access.capabilities) as Array<keyof typeof access.capabilities>).map((capability) => (
              <li key={capability} data-testid={`workspace-panel-capability-${capability}`}>
                {capability}: {access.capabilities[capability] ? 'yes' : 'no'}
              </li>
            ))}
          </ul>
          {access.inherited ? <div className="workspace-context-panel__note">Access inherited from a parent</div> : null}
          {access.grants.length > 0 ? (
            <div className="workspace-context-panel__grants" data-testid="workspace-panel-grants">
              {access.grants.map((grant) => (
                <div key={`${grant.principalType}:${grant.principalId}`}>
                  {grant.principalType} {grant.principalId} · {grant.role}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      )}
    </div>
  )
}