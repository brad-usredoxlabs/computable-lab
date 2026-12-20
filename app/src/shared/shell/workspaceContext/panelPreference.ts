/**
 * Workspace panel preference — the user's panel open/closed + selected tab,
 * stored SEPARATELY from project, tab and identity data (plan M2: "Panel
 * preference stored separately from project/tab/identity data"). A dedicated
 * storage key: never mixed into the open-tabs session or the identity store.
 */

export const WORKSPACE_PANEL_PREFS_KEY = 'cl:workspace-panel-prefs'

export interface WorkspacePanelPrefs {
  open: boolean
  tab: 'project' | 'access'
}

export const DEFAULT_PANEL_PREFS: WorkspacePanelPrefs = { open: false, tab: 'project' }

export function loadPanelPrefs(): WorkspacePanelPrefs {
  try {
    const raw = window.localStorage.getItem(WORKSPACE_PANEL_PREFS_KEY)
    if (!raw) return DEFAULT_PANEL_PREFS
    const parsed = JSON.parse(raw) as Partial<WorkspacePanelPrefs>
    return {
      open: parsed.open === true,
      tab: parsed.tab === 'access' ? 'access' : 'project',
    }
  } catch {
    return DEFAULT_PANEL_PREFS
  }
}

export function savePanelPrefs(prefs: WorkspacePanelPrefs): void {
  try {
    window.localStorage.setItem(WORKSPACE_PANEL_PREFS_KEY, JSON.stringify(prefs))
  } catch {
    /* storage unavailable — the preference degrades to session-only */
  }
}