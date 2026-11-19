/**
 * useSessionSync — attach the local tab store to the persisted server session.
 *
 * tmux semantics, last-writer-wins:
 *  - BOOT: localStorage already served first paint (synchronous hydration in
 *    OpenTabsProvider) + GET /api/session. Adopt the server copy when it is
 *    newer than our last push, or when we have nothing local (first load on a
 *    second device).
 *  - PUSH: debounce 500ms after any local change → PUT /api/session.
 *  - ATTACH: quietly GET on visible focus; adopt only newer, changed content.
 *    Timestamp-only changes retain the mounted workspace and local history.
 *
 * The AI-emittable session document has its own entry point (useApplySessionDocument)
 * — both funnel into OpenTabsContext.replaceState, so there is ONE writer.
 */
import { useCallback, useEffect, useRef } from 'react'
import { apiClient } from '../api/client'
import { useOpenTabs } from '../shell/OpenTabsContext'
import type { OpenTabsState } from '../shell/OpenTabsContext'
import { tabPath } from '../shell/WorkspaceTabStrip'
import { sessionDocumentFromValue, sessionDocumentToState, sessionFromYaml, sessionTabsToState, sessionToYaml, type SessionDocument } from './sessionYaml'
import { stableTabId } from './tabId'

const PUSH_DEBOUNCE_MS = 500
/** Wall clock of our last successful push — the adopt-newer comparison basis. */
const LAST_PUSH_KEY = 'cl-open-tabs:lastPushedAt'

/** Compare synchronized content, not YAML/object key ordering or local-only
 * back/forward history. Tab array order remains meaningful. */
function contentKey(payload: string | SessionDocument): string {
  return JSON.stringify(typeof payload === 'string' ? sessionFromYaml(payload) : payload, (_key, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
      : value)
}

export interface SessionSyncOptions {
  /**
   * Called after the store adopts a REMOTE session, with the route of its active
   * tab. Attaching to a session should put you where that session is — the
   * caller (inside the router) navigates. Kept as a callback so this hook stays
   * router-free and unit-testable.
   */
  onAdopt?: (activeTabPath: string | null) => void
  /**
   * UCX-2: skip the BOOT pull entirely when the URL carries an explicit
   * workspace strip (?ws=) — a deep link must not be yanked away by a newer
   * server session. ATTACH-on-focus (the focus/visibilitychange pull) is
   * unchanged. Absent means undefined via conditional spread (never explicit
   * undefined).
   */
  skipBootPull?: boolean
}

/** Route of a session's active tab (null when it has none / no route). */
function activeTabPath(state: OpenTabsState): string | null {
  const active = state.tabs.find((t) => t.tab.id === state.activeTabId)
  return active ? tabPath(active.tab) : null
}

/**
 * Apply an AI-emitted (or shared) session document to the live store.
 *
 * PB-CH-3 overload: a string keeps the existing sessionFromYaml path
 * byte-unchanged; a SessionDocument object goes through the shared
 * sessionDocumentFromValue validator (throws on malformed, same errors) —
 * the drafts accept body is a JSON object, so no stringify→re-parse hop.
 * Still ONE writer: OpenTabsContext.replaceState.
 */
export function useApplySessionDocument(): (doc: string | SessionDocument) => void {
  const { replaceState } = useOpenTabs()
  return useCallback(
    (doc: string | SessionDocument) => {
      const parsed = typeof doc === 'string' ? sessionFromYaml(doc) : sessionDocumentFromValue(doc)
      replaceState(sessionDocumentToState(parsed, stableTabId))
    },
    [replaceState],
  )
}

export function useSessionSync(options: SessionSyncOptions = {}): void {
  const { state, replaceState } = useOpenTabs()
  const pushTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const activePushes = useRef(0)
  const tabsRef = useRef(state)

  tabsRef.current = state
  const lastPushedPayload = useRef<string | null>(null)
  const baselinePayload = useRef<string | null>(null)
  if (baselinePayload.current === null) baselinePayload.current = contentKey(sessionToYaml(state))
  const onAdopt = options.onAdopt
  const onAdoptRef = useRef(onAdopt)
  onAdoptRef.current = onAdopt
  const skipBootPull = options.skipBootPull === true

  const adopt = useCallback(
    (tabs: unknown[], activeTabId: string | null, updatedAt: string) => {
      const localKey = contentKey(sessionToYaml(tabsRef.current))
      const document = sessionDocumentFromValue({ version: 1, tabs, activeTabId })
      // Check the actual wire document before rebuilding: restoration mints
      // fresh slot ids for some tab kinds and would itself create a change.
      const next = contentKey(document) === localKey ? tabsRef.current : sessionTabsToState(tabs, activeTabId)
      const key = contentKey(sessionToYaml(next))
      const unchanged = key === localKey
      // A remote read is already saved. Set the comparison basis BEFORE the
      // React update so its following effect cannot echo a new PUT/timestamp.
      lastPushedPayload.current = key
      baselinePayload.current = key
      if (pushTimer.current) { clearTimeout(pushTimer.current); pushTimer.current = null }
      try {
        window.localStorage.setItem(LAST_PUSH_KEY, updatedAt)
      } catch {
        // storage unavailable — the in-memory comparison below still applies
      }
      if (unchanged) return
      replaceState(next)
      // Attaching to a session should land you where that session is.
      onAdoptRef.current?.(activeTabPath(next))
    },
    [replaceState],
  )

  // BOOT + ATTACH
  useEffect(() => {
    let cancelled = false
    let pulling = false
    const pull = async (boot: boolean) => {
      // UCX-2: an explicit ?ws= deep link wins at boot — skip the GET.
      if (boot && skipBootPull) return
      if (pulling) return
      const start = tabsRef.current
      // Local edits still waiting for their ordinary save own the workspace.
      if (!boot && (activePushes.current > 0 || contentKey(sessionToYaml(start)) !== baselinePayload.current)) return
      pulling = true
      try {
        const { session } = await apiClient.getSession()
        if (cancelled || tabsRef.current !== start) return
        if (session.tabs.length === 0) return
        let lastPush: string | null = null
        try {
          lastPush = window.localStorage.getItem(LAST_PUSH_KEY)
        } catch {
          lastPush = null
        }
        const serverAhead = !lastPush || Date.parse(session.updatedAt) > Date.parse(lastPush)
        const localEmpty = tabsRef.current.tabs.length === 0
        if (boot ? serverAhead || localEmpty : serverAhead) {
          adopt(session.tabs, session.activeTabId, session.updatedAt)
        }
      } catch {
        // Offline / backend down: localStorage already served first paint.
      } finally {
        pulling = false
      }
    }
    void pull(true)
    const onFocus = () => {
      if (document.visibilityState !== 'hidden') void pull(false)
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onFocus)
    return () => {
      cancelled = true
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onFocus)
    }
  }, [adopt, skipBootPull])

  // PUSH (debounced) — skipped for state adopted from the server.
  useEffect(() => {
    const payload = sessionToYaml(state)
    const key = contentKey(payload)
    if (key === lastPushedPayload.current) return
    if (pushTimer.current) clearTimeout(pushTimer.current)
    pushTimer.current = setTimeout(() => {
      pushTimer.current = null
      lastPushedPayload.current = key
      const doc = sessionFromYaml(payload)
      activePushes.current++
      void apiClient
        .putSession({ tabs: doc.tabs, activeTabId: doc.activeTabId ?? null })
        .then(({ session }) => {
          if (lastPushedPayload.current === key) baselinePayload.current = key
          try {
            window.localStorage.setItem(LAST_PUSH_KEY, session.updatedAt)
          } catch {
            // ignore
          }
        })
        .catch(() => {
          // Offline: localStorage still holds the session; the next change retries.
          if (lastPushedPayload.current === key) lastPushedPayload.current = null
        })
        .finally(() => { activePushes.current-- })
    }, PUSH_DEBOUNCE_MS)
    return () => {
      if (pushTimer.current) { clearTimeout(pushTimer.current); pushTimer.current = null }
    }
  }, [state])
}
