/**
 * WorkspaceContextStrip — the persistent "active work" strip (plan M2).
 *
 * Renders, in one compact fit-to-width row:
 *   project-or-library › surface/analysis › identity
 *
 * - The PROJECT segment is a button: it opens the workspace panel's Project
 *   tab. Its label comes from the RESOLVED context (settled active tab +
 *   page-owned ids + authorized parents) — never the last-visited project,
 *   breadcrumb origin, or chat thread.
 * - The IDENTITY segment is a button: it opens the panel's Access tab.
 * - Truncated names are exposed to keyboard AND pointer users (title attr +
 *   aria-label carry the full text; the segments are real buttons).
 * - Opening either segment NEVER rebinds the analysis, scroll, or chat
 *   (principles 13/14: navigation is not a consent or ownership event) — the
 *   strip only toggles the panel.
 */
import { useMemo } from 'react'
import { useOptionalCurrentUser } from '../../identity/CurrentUserProvider'
import type { ResolvedWorkspaceContext } from './WorkspaceContextResolver'
import './WorkspaceContextStrip.css'

export interface WorkspaceContextStripProps {
  context: ResolvedWorkspaceContext
  /** Surface label for the middle segment (registry label when available). */
  surfaceLabel?: string
  /** The active asset title (display text) for the middle segment. */
  assetTitle?: string | null
  onOpenProject: () => void
  onOpenAccess: () => void
  /** The strip's panel is open (aria-expanded on the segment buttons). */
  panelOpen?: boolean
  panelTab?: 'project' | 'access'
}

export function WorkspaceContextStrip({
  context,
  surfaceLabel,
  assetTitle,
  onOpenProject,
  onOpenAccess,
  panelOpen = false,
  panelTab = 'project',
}: WorkspaceContextStripProps) {
  const me = useOptionalCurrentUser()

  const scopeLabel = useMemo(() => {
    switch (context.state) {
      case 'loading':
        return 'Loading…'
      case 'inaccessible':
        return 'Inaccessible'
      case 'unknown-relationship':
        return 'Unknown project'
      case 'unscoped':
        return 'No project'
      default:
        break
    }
    if (context.scopeKind === 'library') return 'My Library'
    // The scope's verifiable title (a project tab's own title, or the
    // authorized parent's title) — the id fallback is for scopes whose title
    // could not be verified, never a preference over the title.
    if (context.scopeTitle) return context.scopeTitle
    if (context.parent?.title) return context.parent.title
    if (context.pageOwned.studyId) return `Project ${context.pageOwned.studyId}`
    return context.title ?? 'Project'
  }, [context])

  const identityLabel = me?.currentUser?.displayName ?? me?.currentUser?.username ?? (me ? 'Signed in' : 'Identity')
  const identityContext = me?.isSystem ? 'system' : 'user'

  return (
    <span className="workspace-context-strip" data-testid="workspace-context-strip" data-state={context.state}>
      <button
        type="button"
        className="workspace-context-strip__segment workspace-context-strip__project"
        data-testid="workspace-context-project"
        onClick={onOpenProject}
        aria-expanded={panelOpen && panelTab === 'project'}
        aria-label={`Project scope: ${scopeLabel}. Opens the project panel.`}
        title={scopeLabel}
      >
        {scopeLabel}
      </button>
      <span className="workspace-context-strip__sep" aria-hidden>
        ›
      </span>
      <span
        className="workspace-context-strip__segment workspace-context-strip__surface"
        data-testid="workspace-context-surface"
        title={assetTitle ?? surfaceLabel ?? undefined}
      >
        {surfaceLabel ?? context.state}
        {assetTitle ? (
          <span className="workspace-context-strip__asset" title={assetTitle}>
            {' '}
            {assetTitle}
          </span>
        ) : null}
      </span>
      <span className="workspace-context-strip__sep" aria-hidden>
        ›
      </span>
      <button
        type="button"
        className="workspace-context-strip__segment workspace-context-strip__identity"
        data-testid="workspace-context-identity"
        onClick={onOpenAccess}
        aria-expanded={panelOpen && panelTab === 'access'}
        aria-label={`Identity: ${identityLabel} (${identityContext}). Opens access details.`}
        title={`${identityLabel} · ${identityContext}`}
      >
        {identityLabel}
      </button>
    </span>
  )
}