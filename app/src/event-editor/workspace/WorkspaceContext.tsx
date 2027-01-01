/**
 * WorkspaceContext — per-study UI workspace state for the event-editor.
 *
 * Holds the open viewer tabs, the active tab id, the right-pane mode
 * (AI/Search/Browse), the right-pane collapse state, and the pane widths.
 *
 * On mount: loads `records/studies/<studyId>/workspace.yaml` from the
 * server (returns a default state when absent).
 *
 * On change: persists the state back to the server via a 500ms debounced
 * save. Last-writer-wins by design — pane widths and the active mode are
 * low-stakes values where strict ordering doesn't matter, and the debounce
 * caps concurrent writes from drag-resize sequences.
 *
 * The *open-studies list* — which studies have a tab in the topbar — is
 * NOT in this context. It's a per-user browser-session concept and lives
 * in `openStudiesStorage` (localStorage). This context is per-active-study.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { designTabId, useConversationDeck } from '../projects/DraftLayout'
import { apiClient, type WorkspaceStateApi } from '../../shared/api/client'
import {
  defaultWorkspaceState,
  type WorkspaceRightPaneMode,
  type WorkspaceState,
  type WorkspaceTab,
} from './types'
import { workspaceReducer, type WorkspaceAction } from './reducer'

export interface WorkspaceContextValue {
  /** The current state for the active study. */
  state: WorkspaceState
  /** Whether the initial load from the server has resolved. */
  ready: boolean
  /** Surface the last error from load/save, if any. UI may display or ignore. */
  error: string | null
  /** Tab management. */
  openTab: (tab: WorkspaceTab, activate?: boolean) => void
  closeTab: (tabId: string) => void
  activateTab: (tabId: string) => void
  renameTab: (tabId: string, title: string) => void
  /** Bind a fresh deck canvas tab to its first persisted event graph. */
  bindDeckTab: (tabId: string, eventGraphId: string) => void
  /** Right pane controls. */
  setRightPaneMode: (mode: WorkspaceRightPaneMode) => void
  setRightPaneCollapsed: (collapsed: boolean) => void
  /** Pane widths from the resizer drag handler. */
  setPaneWidths: (left: number, right: number) => void
  /** Force a re-read from the server (used after an external write). */
  reload: () => Promise<void>
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null)

export interface WorkspaceProviderProps {
  studyId: string
  /**
   * Debounce window for server-side persistence (ms). Defaults to 500ms
   * which matches the plan's recommendation; pull this down to 0 in tests
   * to make saves synchronous.
   */
  saveDebounceMs?: number
  /**
   * Optional override for the load function (test seam). Falls back to
   * `apiClient.loadWorkspace`.
   */
  loadFn?: (studyId: string) => Promise<{ state: WorkspaceState }>
  /**
   * Optional override for the save function (test seam). Falls back to
   * `apiClient.saveWorkspace`.
   */
  saveFn?: (
    studyId: string,
    state: WorkspaceState,
  ) => Promise<{ state: WorkspaceState }>
  /**
   * Route-named activation: applies the route's intended tab BEFORE the
   * first `ready` frame. This outranks the persisted `activeTabId` so
   * the cold-load first paint always honors the route, not stale sidecar
   * state. Optional — when absent, behaviour is unchanged.
   */
  routeActivation?: { tab: WorkspaceTab; activate: true }
  children: ReactNode
}

export function WorkspaceProvider({
  studyId,
  saveDebounceMs = 500,
  loadFn,
  saveFn,
  routeActivation,
  children,
}: WorkspaceProviderProps) {
  const [state, dispatch] = useReducer(
    workspaceReducer,
    defaultWorkspaceState(studyId),
  )
  const [ready, setReady] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Refs so the save effect can read the latest functions without
  // re-subscribing every render.
  const loadFnRef = useRef(loadFn)
  const saveFnRef = useRef(saveFn)
  const routeActivationRef = useRef(routeActivation)
  loadFnRef.current = loadFn
  saveFnRef.current = saveFn
  routeActivationRef.current = routeActivation

  // Track whether the current state was just loaded from the server. We
  // suppress the save effect immediately after a load so we don't echo
  // identical content back to the server on mount.
  const justLoadedRef = useRef(false)
  // Track an in-flight save timer so we can clear/reschedule it on rapid
  // state changes (drag-resize).
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // StrictMode can start two loads for the same study. Only the newest
  // request may publish state once the workspace is open for interaction.
  const loadGeneration = useRef(0)
  const load = useCallback(async () => {
    const generation = ++loadGeneration.current
    setError(null)
    try {
      const fn = loadFnRef.current ?? apiClient.loadWorkspace
      const result = await fn(studyId)
      if (generation !== loadGeneration.current) return
      // The server may return WorkspaceStateApi (looser tab shape) — narrow
      // here. parseWorkspaceState on the server already validated, so we
      // trust the runtime shape.
      const next = result.state as WorkspaceState
      // Apply route-named activation before the first ready frame so it
      // outranks the persisted activeTabId. The reducer's open-tab is
      // idempotent on id (replaces existing entry), and activate=true
      // sets activeTabId to the route tab's id.
      const activation = routeActivationRef.current
      const activated = activation
        ? workspaceReducer(next, { type: 'open-tab', tab: activation.tab, activate: true })
        : next
      justLoadedRef.current = true
      dispatch({ type: 'replace', state: activated })
      setReady(true)
    } catch (err) {
      if (generation !== loadGeneration.current) return
      const message = err instanceof Error ? err.message : String(err)
      setError(`Failed to load workspace: ${message}`)
      // Even on error, mark ready so the UI renders with the default state
      // rather than spinning forever.
      setReady(true)
    }
  }, [studyId])

  // Reset and reload when studyId changes (switching tabs in the topbar).
  useEffect(() => {
    setReady(false)
    dispatch({ type: 'replace', state: defaultWorkspaceState(studyId) })
    void load()
    return () => { loadGeneration.current++ }
  }, [studyId, load])

  // Persist on every state change (after initial load), debounced.
  useEffect(() => {
    if (!ready) return
    if (justLoadedRef.current) {
      justLoadedRef.current = false
      return
    }
    if (saveTimerRef.current !== null) {
      clearTimeout(saveTimerRef.current)
    }
    const fn = saveFnRef.current ?? apiClient.saveWorkspace
    if (saveDebounceMs <= 0) {
      void fn(studyId, state as WorkspaceStateApi & WorkspaceState).catch((err) => {
        const message = err instanceof Error ? err.message : String(err)
        setError(`Failed to save workspace: ${message}`)
      })
      return
    }
    saveTimerRef.current = setTimeout(() => {
    saveTimerRef.current = null
    void fn(studyId, state as WorkspaceStateApi & WorkspaceState).catch((err) => {
        const message = err instanceof Error ? err.message : String(err)
        setError(`Failed to save workspace: ${message}`)
      })
    }, saveDebounceMs)

    return () => {
      if (saveTimerRef.current !== null) {
        clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
      }
    }
  }, [state, ready, studyId, saveDebounceMs])

  // Stable callback identities — important because they end up as deps in
  // child components (tabs row, splitter handler).
  const value = useMemo<WorkspaceContextValue>(
    () => ({
      state,
      ready,
      error,
      openTab: (tab, activate) =>
        dispatch({ type: 'open-tab', tab, ...(activate !== undefined ? { activate } : {}) }),
      closeTab: (tabId) => dispatch({ type: 'close-tab', tabId }),
      activateTab: (tabId) => dispatch({ type: 'activate-tab', tabId }),
      renameTab: (tabId, title) =>
        dispatch({ type: 'rename-tab', tabId, title }),
      bindDeckTab: (tabId, eventGraphId) =>
        dispatch({ type: 'bind-deck-tab', tabId, eventGraphId }),
      setRightPaneMode: (mode) =>
        dispatch({ type: 'set-right-pane-mode', mode }),
      setRightPaneCollapsed: (collapsed) =>
        dispatch({ type: 'set-right-pane-collapsed', collapsed }),
      setPaneWidths: (left, right) =>
        dispatch({ type: 'set-pane-widths', left, right }),
      reload: load,
    }),
    [state, ready, error, load],
  )

  // A conversation plan is a transient deck tab. Only the underlying workspace
  // goes to the reducer and server, even when another tab is being saved.
  const design = useConversationDeck(studyId)
  const [tool, setTool] = useState<{identity:string; mode:WorkspaceRightPaneMode}>()
  const identity = design?.identity
  const dismiss = design?.dismiss
  const visible = useMemo<WorkspaceContextValue>(() => {
    if (!ready || !dismiss || !identity) return value
    const tab: WorkspaceTab = {kind:'deck', id:designTabId, title:'Design · Draft', eventGraphId:'', derived:true}
    return {
      ...value,
      state: {...state, tabs:[...state.tabs,tab], activeTabId:tab.id, rightPaneMode:tool?.identity === identity ? tool.mode : 'ai', rightPaneCollapsed:false},
      openTab: (next, activate) => {
        if (activate !== false) dismiss()
        value.openTab(next, activate)
      },
      activateTab: id => {
        if(id !== tab.id) { dismiss(); value.activateTab(id) }
      },
      closeTab: id => id===tab.id ? dismiss() : value.closeTab(id),
      setRightPaneMode: mode => setTool({identity, mode}),
    }
  }, [dismiss, ready, value, state, identity, tool])
  return (
    <WorkspaceContext.Provider value={visible}>
      {children}
    </WorkspaceContext.Provider>
  )
}

/**
 * Read the workspace context. Throws if used outside a Provider — the
 * loud-fail is intentional; silent default state would mask plumbing bugs.
 */
export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext)
  if (!ctx) throw new Error('useWorkspace must be used inside <WorkspaceProvider>')
  return ctx
}

/**
 * Like useWorkspace, but returns null outside a Provider. For components
 * shared between the workspace shell and the legacy standalone event-editor
 * routes (e.g. PreviewActionBar), which must behave differently in each.
 */
export function useOptionalWorkspace(): WorkspaceContextValue | null {
  return useContext(WorkspaceContext)
}

/** Convenience: dispatch raw actions (for advanced consumers and tests). */
export function workspaceActionFor(
  ctx: WorkspaceContextValue,
  action: WorkspaceAction,
): void {
  switch (action.type) {
    case 'open-tab':
      ctx.openTab(action.tab, action.activate)
      return
    case 'close-tab':
      ctx.closeTab(action.tabId)
      return
    case 'activate-tab':
      ctx.activateTab(action.tabId)
      return
    case 'rename-tab':
      ctx.renameTab(action.tabId, action.title)
      return
    case 'set-right-pane-mode':
      ctx.setRightPaneMode(action.mode)
      return
    case 'set-right-pane-collapsed':
      ctx.setRightPaneCollapsed(action.collapsed)
      return
    case 'bind-deck-tab':
      ctx.bindDeckTab(action.tabId, action.eventGraphId)
      return
    case 'set-pane-widths':
      ctx.setPaneWidths(action.left, action.right)
      return
    case 'replace':
      // External replace bypasses the context API by design — use reload().
      void ctx.reload()
      return
    default: {
      const _exhaustive: never = action
      return _exhaustive
    }
  }
}
