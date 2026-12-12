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
import { useCallback, useEffect, useRef, useState } from 'react'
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
  /** Active same-origin route; ws/wsa are synchronized separately. */
  route?: string
  canAdopt?: boolean
  canPush?: boolean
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

export function useSessionSync(options: SessionSyncOptions = {}): boolean {
  const { state, replaceState } = useOpenTabs()
  const pushTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const activePushes = useRef(0)
  const tabsRef = useRef(state)

  tabsRef.current = state
  const lastPushedPayload = useRef<string | null>(null)
  const baselinePayload = useRef<string | null>(null)
  if (baselinePayload.current === null) baselinePayload.current = contentKey({...sessionFromYaml(sessionToYaml(state)),...(options.route ? {route:options.route} : {})})
  const onAdopt = options.onAdopt
  const onAdoptRef = useRef(onAdopt)
  const canAdoptRef = useRef(options.canAdopt)
  canAdoptRef.current = options.canAdopt
  onAdoptRef.current = onAdopt
  // Freeze the entry intent. A URL written by TabUrlSync after mount is not a
  // new deep link and must never cancel an in-flight startup read.
  const skipBootPull = useRef(options.skipBootPull === true).current
  const [ready, setReady] = useState(skipBootPull)
  const canPushRef = useRef(options.canPush)
  canPushRef.current = options.canPush
  const routeRef = useRef(options.route)
  routeRef.current = options.route
  const documentFor = (tabs: OpenTabsState): SessionDocument => ({
    ...sessionFromYaml(sessionToYaml(tabs)),
    ...(routeRef.current ? {route: routeRef.current} : {}),
  })
  const documentRef = useRef(documentFor)
  documentRef.current = documentFor
  const flushRef = useRef<((keepalive?: boolean) => void) | null>(null)

  const adopt = useCallback(
    (tabs: unknown[], activeTabId: string | null, updatedAt: string, route?: string) => {
      const localKey = contentKey(documentRef.current(tabsRef.current))
      const document = sessionDocumentFromValue({ version: 1, tabs, activeTabId })
      // Check the actual wire document before rebuilding: restoration mints
      // fresh slot ids for some tab kinds and would itself create a change.
      const sameTabs = contentKey(document) === contentKey(sessionToYaml(tabsRef.current))
      const next = sameTabs ? tabsRef.current : sessionTabsToState(tabs, activeTabId)
      const destination = route ?? activeTabPath(next)
      const key = contentKey({...sessionFromYaml(sessionToYaml(next)), ...(routeRef.current && destination ? {route:destination} : {})})
      const unchanged = key === localKey
      // A remote read is already saved. Set the comparison basis BEFORE the
      // React update so its following effect cannot echo a new PUT/timestamp.
      lastPushedPayload.current = key
      baselinePayload.current = key
      if (pushTimer.current) { clearTimeout(pushTimer.current); pushTimer.current = null }
      try {
        const prior=window.localStorage.getItem(LAST_PUSH_KEY)
        if(!prior||Date.parse(updatedAt)>Date.parse(prior))window.localStorage.setItem(LAST_PUSH_KEY, updatedAt)
      } catch {
        // storage unavailable — the in-memory comparison below still applies
      }
      if (unchanged) return
      if (!sameTabs) replaceState(next)
      // Attaching to a session should land you where that session is.
      onAdoptRef.current?.(destination)
    },
    [replaceState],
  )

  // BOOT + ATTACH
  useEffect(() => {
    let cancelled = false
    let pulling = false
    const pull = async (boot: boolean) => {
      if (!boot && canAdoptRef.current === false) return
      // UCX-2: an explicit ?ws= deep link wins at boot — skip the GET.
      if (boot && skipBootPull) return
      if (pulling) return
      const start = tabsRef.current
      // Local edits still waiting for their ordinary save own the workspace.
      if (!boot && (activePushes.current > 0 || contentKey(documentRef.current(start)) !== baselinePayload.current)) return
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
        const remoteDoc=sessionDocumentFromValue({version:1,tabs:session.tabs,activeTabId:session.activeTabId,...(session.route ? {route:session.route} : {})})
        const identical=contentKey(remoteDoc)===contentKey(documentRef.current(tabsRef.current))
        if (identical || (boot ? serverAhead || localEmpty : serverAhead)) {
          adopt(session.tabs, session.activeTabId, session.updatedAt, session.route)
        }
      } catch {
        // Offline / backend down: localStorage already served first paint.
      } finally {
        pulling = false
        if (boot && !cancelled) setReady(true)
      }
    }
    void pull(true)
    const onFocus = () => {
      if (document.visibilityState === 'hidden') { flushRef.current?.(true); return }
      void pull(false)
    }
    const onHide = () => flushRef.current?.(true)
    window.addEventListener('pagehide', onHide)
    window.addEventListener('pageshow', onFocus)
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onFocus)
    return () => {
      cancelled = true
      window.removeEventListener('pagehide', onHide)
      window.removeEventListener('pageshow', onFocus)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onFocus)
    }
  }, [adopt, skipBootPull])

  // A stale cache cannot write until the startup read has settled. Remote
  // adoption sets the baseline first, so unchanged focus reads stay quiet.
  useEffect(() => {
    if (!ready || options.canPush === false) return
    const save = (keepalive = false) => {
      if (canPushRef.current === false) return
      const doc = documentRef.current(tabsRef.current)
      const key = contentKey(doc)
      if (key === lastPushedPayload.current) return
      if (pushTimer.current) { clearTimeout(pushTimer.current); pushTimer.current = null }
      lastPushedPayload.current = key
      activePushes.current++
      void apiClient.putSession({tabs:doc.tabs, activeTabId:doc.activeTabId ?? null, ...(doc.route ? {route:doc.route} : {})}, ...(keepalive ? [{keepalive:true}] as const : []))
        .then(({session}) => {
          if (lastPushedPayload.current === key) baselinePayload.current = key
          try {
            const prior = window.localStorage.getItem(LAST_PUSH_KEY)
            if (!prior || Date.parse(session.updatedAt) > Date.parse(prior)) window.localStorage.setItem(LAST_PUSH_KEY,session.updatedAt)
          } catch { /* Local cache is optional. */ }
        })
        .catch(() => { if (lastPushedPayload.current === key) lastPushedPayload.current = null })
        .finally(() => { activePushes.current-- })
    }
    flushRef.current = save
    if (contentKey(documentRef.current(state)) !== lastPushedPayload.current) pushTimer.current = setTimeout(() => save(), PUSH_DEBOUNCE_MS)
    return () => {
      flushRef.current = null
      if (pushTimer.current) { clearTimeout(pushTimer.current); pushTimer.current = null }
    }
  }, [state, options.route, options.canPush, ready])
  return ready
}
