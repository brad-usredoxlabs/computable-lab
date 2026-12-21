import {ProductJobNotice} from './ProductJobNotice'
import { DraftStage } from '../../event-editor/projects/DraftLayout'
import { useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { type ImperativePanelHandle, Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'
import { useTheme } from './useTheme'
import { useViewport } from './useViewport'
import { BrandMenu } from './BrandMenu'
import { GlobalNavbar } from './GlobalNavbar'
import { WorkspaceTabStrip } from './WorkspaceTabStrip'
import { WorkspaceContextHost } from './workspaceContext/WorkspaceContextHost'
import { HarnessChatPane } from '../../agent/HarnessChatPane'
import { useSurfaceChatSession } from '../../agent/SurfaceChatSessionContext'
import { useAgentTask } from '../../agent/AgentTaskProvider'
import { TaskJourneyMap } from '../../journeys/TaskJourneyMap'
import './AppShell.css'

/**
 * AppShell — shared chrome with an anchored conversation on every routed page.
 * When the app session is present, tools share space with chat and legacy
 * stacked pages receive the same workspace split.
 *
 * Phase 0 lifted this out of `EventEditorShell` so the four endpoints
 * (/browser, /event-editor, /protocols, /literature) all compose under
 * one shell with the same top-bar layout, dock slot, and theme handling.
 *
 * The slot props define what an endpoint can fill in:
 * - `brand`         — leftmost top-bar label (and the entry point for a
 *                     future brand menu where Settings will live).
 * - `topbarMiddle`  — endpoint-specific chips (vocab, tool, mode, etc.).
 * - `topbarRight`   — right-hand chrome (theme toggle, endpoint nav links).
 * - `topbarTabs`    — second row beneath the chrome row, for project tabs
 *                     (browser-tab style). In the workspace layout this
 *                     defaults to <WorkspaceTabStrip /> when not provided,
 *                     so the appliance always shows the user's tab set.
 * - `viewerToolbar` — context-sensitive toolbar above the workspace viewer
 *                     (deck chips, rich-text toolbar, PDF nav). Only used
 *                     in workspace layout.
 * - `dock`          — the foot dock, scoped to the endpoint's AI layer.
 *                     Replaced by `rightPane` in workspace layout.
 * - `fixItLauncher` — optional Fix-It overlay (compilable-artifact endpoints).
 *
 * `layout` switches between two structural shapes:
 * - `'stacked'` (default) — the original 3-row grid (topbar / children / dock).
 *                            Every existing endpoint stays on this and is
 *                            unaffected by the new props.
 * - `'workspace'`         — the project-workspace shape: project tabs in the
 *                            topbar, a polymorphic viewer in the left pane,
 *                            and an AI/Search/Browse panel on the right.
 *                            The middle row hosts a `PanelGroup` so both
 *                            panes resize / collapse via drag.
 *
 * On mobile, the middle and right slots collapse into a slide-down menu
 * triggered by a hamburger so the bar fits a phone-width without scroll.
 *
 * `rootClassName` lets an endpoint add an extra class to the outer div
 * for endpoint-specific CSS scoping (e.g. `event-editor` to keep the
 * existing deck/dock/lawn styles matching their current selectors).
 *
 * `bare` skips the chrome grid and renders just `children` — used by
 * standalone routes like `/event-editor/fixit` that fill the viewport.
 */
export interface AppShellProps {
  journeyMap?:ReactNode|false
  brand: ReactNode
  topbarMiddle?: ReactNode
  topbarRight?: ReactNode
  topbarTabs?: ReactNode
  viewerToolbar?: ReactNode
  /** Optional manual controls inside the existing global navigation menu. */
  workspaceControls?: ReactNode
  leftPane?: ReactNode
  rightPane?: ReactNode
  /** The supplied pane already contains the anchored conversation. */
  rightPaneHasChat?: boolean
  /**
   * Optional third column in the workspace layout: a left navigation rail
   * (concepts/steps, provenance, cohorts). When supplied alongside leftPane +
   * rightPane, the shell renders a THREE-pane split (nav | action | chat)
   * instead of the default two-pane (left | right). Absent/missing keeps the
   * two-pane path byte-identical for existing endpoints.
   */
  navPane?: ReactNode
  dock?: ReactNode
  fixItLauncher?: ReactNode
  rootClassName?: string
  bare?: boolean
  /** Keep the task return action visible alongside global navigation. */
  focusMode?: boolean
  layout?: 'stacked' | 'workspace'
  /**
   * When set, react-resizable-panels persists the pane sizes to localStorage
   * under this key. Workspace pages should pass a per-study id so different
   * studies remember their own pane widths.
   */
  panelAutoSaveId?: string
  /**
   * Default width (percent) of the MAIN pane in the two-pane workspace split.
   * Absent keeps the historical 60/40. Form-heavy surfaces (the registry) pass
   * a wider default: their records are wide diagnostic tables, not prose.
   */
  mainPaneDefaultSize?: number
  children?: ReactNode
}

export function AppShell({
  brand,
  topbarMiddle,
  topbarRight,
  topbarTabs,
  viewerToolbar,
  workspaceControls,
  navPane,
  leftPane,
  journeyMap,
  rightPane,
  rightPaneHasChat,
  dock,
  fixItLauncher,
  rootClassName,
  bare,
  focusMode,
  layout = 'stacked',
  panelAutoSaveId,
  mainPaneDefaultSize,
  children,
}: AppShellProps) {
  const { resolvedTheme } = useTheme()
  const session = useSurfaceChatSession()
  const parentStage = useContext(DraftStage)
  const [stage, setStage] = useState<HTMLDivElement | null>(null)
  const study = !session?.hasSurface && session?.binding?.scope?.startsWith('STU-') ? session.binding.scope : undefined
  const content = <>{journeyMap === false ? null : journeyMap ?? <TaskJourneyMap />}{leftPane ?? children}</>
  const isWorkspace = (layout === 'workspace' || !!session) && !bare
  const chatPane = session && rightPane && !rightPaneHasChat
    ? <div className="cl-tools-and-chat"><div className="cl-tools-and-chat__tools">{rightPane}</div><HarnessChatPane /></div>
    : rightPane ?? (session ? <HarnessChatPane /> : undefined)
  const cls = [
    'cl-app',
    bare ? 'cl-app--bare' : '',
    isWorkspace ? 'cl-app--workspace' : '',
    rootClassName,
  ]
    .filter(Boolean)
    .join(' ')

  if (bare) {
    return (
      <div className={cls} data-theme={resolvedTheme}>
        {children}
      </div>
    )
  }

  return (
    <div className={cls} data-theme={resolvedTheme}>
      {isWorkspace ? (
        // Phase 1: the workspace header is two rows:
        //   1. GlobalNavbar — persistent 4-destination nav + search + create
        //   2. Tab strip — open workspace tabs (passed via topbarTabs prop)
        // The legacy stacked layout below keeps its multi-slot topbar
        // untouched for /protocols, /browser, /literature, /settings.
        <header className="topbar topbar--workspace">
          <GlobalNavbar {...(workspaceControls ? { controls: workspaceControls } : {})} />
          <div className="topbar__tabs">{topbarTabs ?? <WorkspaceTabStrip />}</div>
          {/* Persistent "where am I" strip (project/library › surface/analysis ›
              identity) with the collapsible Project/Access panel, visible on
              every workspace route. The strip REPLACES the legacy
              SurfaceIndicator chip here: the chip derived its project from the
              most-recently-VISITED tab fallback (activeProjectFromTabs), which
              must never establish workspace context; the strip resolves from
              the settled active tab + page-owned ids + the server's
              authorized-parent answer. SurfaceIndicator remains available for
              hosts that mount it directly outside the workspace header. */}
          <div className="topbar__surface">
            <WorkspaceContextHost />
          </div>
          {focusMode && <div className="cl-task-header">
            <strong>{brand}</strong>
            <a href="/settings" target="_blank" rel="noopener noreferrer">Settings (new tab)</a>
            {topbarRight}
          </div>}
          <ProductJobNotice />
        </header>
      ) : (
        <AppShellTopBar
          brand={brand}
          middle={topbarMiddle}
          right={topbarRight}
          tabs={topbarTabs}
        />
      )}
      {isWorkspace ? (
        <WorkspaceMain
          {...(mainPaneDefaultSize !== undefined ? { mainPaneDefaultSize } : {})}
          viewerToolbar={viewerToolbar}
          navPane={navPane}
          leftPane={session && !rightPaneHasChat ? <div className="draft-stage">
            {content}
            <div className="draft-stage__host" data-study={study} data-workspace="true" ref={setStage} />
          </div> : content}
          rightPane={chatPane && <DraftStage.Provider value={parentStage ?? (study ? stage : null)}>{chatPane}</DraftStage.Provider>}
          panelAutoSaveId={panelAutoSaveId}
        />
      ) : (
        children
      )}
      {dock}
      {fixItLauncher}
    </div>
  )
}

interface WorkspaceMainProps {
  /** Default width (percent) of the main pane; defaults to 60. */
  mainPaneDefaultSize?: number
  viewerToolbar?: ReactNode
  navPane?: ReactNode
  leftPane?: ReactNode
  rightPane?: ReactNode
  panelAutoSaveId?: string
}

/**
 * Workspace middle row — two stacked sub-rows:
 *   1. viewer toolbar (auto, only if provided)
 *   2. PanelGroup with viewer on the left and tools on the right
 *
 * Both panels are `collapsible` so the user can drag either side to zero
 * and snap it shut. Default split favors the viewer (60/40); per-study
 * sizes persist via `panelAutoSaveId` once the workspace context wires it
 * up in Phase 2.
 */
function WorkspaceMain({
  viewerToolbar,
  navPane,
  leftPane,
  rightPane,
  panelAutoSaveId,
  mainPaneDefaultSize = 60,
}: WorkspaceMainProps) {
  const hasRight = rightPane !== undefined && rightPane !== null
  const chatPanel = useRef<ImperativePanelHandle>(null)
  const [chatClosed, setChatClosed] = useState(false)
  const hasNav = navPane !== undefined && navPane !== null
  const { isMobile } = useViewport()
  const location = useLocation()
  const runDesign = /^\/runs\/[^/]+\/?$/.test(location.pathname) && !isMobile && hasNav
  const entryParams = new URLSearchParams(location.search)
  const materialReturn = entryParams.get('materialReturn')
  const task = useAgentTask()?.view
  const currentTask = task?.state.tasks.find(item => item.taskId === task.projection.taskId)
  const delivery = task?.projection.delivery?.payload ?? currentTask?.actions.at(-1)?.continuation ?? currentTask?.chatTurn?.delivery
  const onOrigin = task && !currentTask?.currentActionId && location.pathname === new URL(task.projection.originRoute, window.location.origin).pathname
  const reply = materialReturn ?? (onOrigin||task?.projection.delivery?.mode==='dialogue' ? delivery?.deliveryId : undefined)
  const entryAction = !materialReturn && currentTask?.currentActionId === entryParams.get('agentAction')
    ? currentTask?.currentActionId : undefined
  const seenEntry = useRef<{ action: string; reply?: string } | null>(null)
  const [drawerOpen, setDrawerOpen] = useState(() => isMobile && !entryAction && Boolean(reply))
  useEffect(() => {
    if (entryAction) {
      const previous = seenEntry.current
      seenEntry.current = { action: entryAction, reply }
      // Opening a saved action should show its controls. The dialogue loaded
      // with that action is history; a subsequent delivery can open chat.
      if (previous?.action !== entryAction) { setDrawerOpen(false); return }
      if (previous.reply === reply) return
    } else {
      seenEntry.current = null
    }
    if (isMobile && reply) setDrawerOpen(true)
  }, [isMobile, reply, entryAction])

  useEffect(() => {
    if (runDesign && reply) chatPanel.current?.expand()
  }, [reply, runDesign])

  const topBar = viewerToolbar ? (
    <div className="cl-workspace__toolbar">{viewerToolbar}</div>
  ) : null

  // No right pane: there's nothing to split against, so render the left pane
  // filling the whole surface. Skips react-resizable-panels entirely here —
  // a lone `collapsible` Panel flipped to vertical on portrait collapses to 0
  // height, which blanked /splash and other single-pane workspace routes.
  if (!hasRight) {
    return (
      <div className="cl-workspace">
        {topBar}
        <div className="cl-workspace__panels cl-workspace__panels--single">
          <div className="cl-workspace__pane cl-workspace__pane--left">
            {leftPane}
          </div>
        </div>
      </div>
    )
  }

  // Mobile (portrait): the right pane becomes a right-side slide-in drawer,
  // docked ~90% out of the way. Tap its revealed edge to slide it into place;
  // tap the main pane to slide it back to the docked configuration.
  if (isMobile) {
    return (
      <div className="cl-workspace">
        {topBar}
        <div className="cl-workspace__drawer-stage">
          <div
            className="cl-workspace__pane cl-workspace__pane--main"
            onClick={() => setDrawerOpen(false)}
          >
            {leftPane}
          </div>
          <div
            className={
              drawerOpen
                ? 'cl-workspace__drawer cl-workspace__drawer--open'
                : 'cl-workspace__drawer'
            }
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="cl-workspace__drawer-peek"
              aria-label={drawerOpen ? 'Hide panel' : 'Show panel'}
              aria-expanded={drawerOpen}
              onClick={() => setDrawerOpen((o) => !o)}
            />
            <div className="cl-workspace__drawer-body">{rightPane}</div>
          </div>
        </div>
      </div>
    )
  }

  // Desktop (wide): the nav rail (three-pane) OR the viewer + tabbed nav in a
  // horizontal resizable split (two-pane). The three-pane shape is
  // nav | action | chat — the agent harness; the two-pane path stays
  // byte-identical to the pre-harness layout.
  if (hasNav) {
    return (
      <div className="cl-workspace">
        {topBar}
        <PanelGroup
          direction="horizontal"
          className="cl-workspace__panels cl-workspace__panels--three"
          {...(panelAutoSaveId ? { autoSaveId: panelAutoSaveId } : {})}
        >
          <Panel
            defaultSize={runDesign ? 22 : 18}
            minSize={12}
            collapsible
            collapsedSize={0}
            className="cl-workspace__pane cl-workspace__pane--nav"
          >
            {navPane}
          </Panel>
          <PanelResizeHandle className="cl-workspace__handle" />
          <Panel
            defaultSize={runDesign ? (reply ? 48 : 78) : 52}
            minSize={24}
            collapsible
            collapsedSize={0}
            className="cl-workspace__pane cl-workspace__pane--action"
          >
            {runDesign && <button type="button" className="run-chat-toggle"
              aria-expanded={!chatClosed}
              onClick={() => chatPanel.current?.isCollapsed() ? chatPanel.current.expand() : chatPanel.current?.collapse()}>
              {chatClosed ? 'Ask AI' : 'Hide chat'}
            </button>}
            {leftPane}
          </Panel>
          <PanelResizeHandle className="cl-workspace__handle" />
          <Panel
            ref={chatPanel}
            onCollapse={() => setChatClosed(true)}
            onExpand={() => setChatClosed(false)}
            defaultSize={runDesign && !reply ? 0 : 30}
            minSize={16}
            collapsible
            collapsedSize={0}
            className="cl-workspace__pane cl-workspace__pane--chat"
          >
            {rightPane}
          </Panel>
        </PanelGroup>
      </div>
    )
  }

  return (
    <div className="cl-workspace">
      {topBar}
      <PanelGroup
        direction="horizontal"
        className="cl-workspace__panels"
        {...(panelAutoSaveId ? { autoSaveId: panelAutoSaveId } : {})}
      >
        <Panel
          defaultSize={mainPaneDefaultSize}
          minSize={20}
          collapsible
          collapsedSize={0}
          className="cl-workspace__pane cl-workspace__pane--left"
        >
          {leftPane}
        </Panel>
        <PanelResizeHandle className="cl-workspace__handle" />
        <Panel
          defaultSize={100 - mainPaneDefaultSize}
          minSize={20}
          collapsible
          collapsedSize={0}
          className="cl-workspace__pane cl-workspace__pane--right"
        >
          {rightPane}
        </Panel>
      </PanelGroup>
    </div>
  )
}

interface TopBarProps {
  brand: ReactNode
  middle?: ReactNode
  right?: ReactNode
  tabs?: ReactNode
}

function AppShellTopBar({ brand, middle, right, tabs }: TopBarProps) {
  const { isMobile } = useViewport()
  if (isMobile)
    return <MobileTopBar brand={brand} middle={middle} right={right} tabs={tabs} />
  return <DesktopTopBar brand={brand} middle={middle} right={right} tabs={tabs} />
}

function DesktopTopBar({ brand, middle, right, tabs }: TopBarProps) {
  // The single-row case (no project tabs) keeps the original `.topbar` flex
  // layout untouched — brand + middle + spacer + right line up horizontally
  // exactly like every existing endpoint expects. The two-row case wraps
  // the chrome in `.topbar__chrome` AND flips the outer header to
  // `flex-direction: column`, then drops the tabs row below. Wrapping
  // unconditionally would inject an unstyled div in the middle of the
  // single-row flex line, breaking ProtocolsPage / LiteraturePage / etc.
  const chromeRow = (
    <>
      <BrandMenu brand={brand} />
      {middle ? (
        <>
          <span className="topbar__divider" />
          <div className="topbar__group">{middle}</div>
        </>
      ) : null}
      <span className="topbar__spacer" />
      {right}
    </>
  )
  return (
    <header className={tabs ? 'topbar topbar--with-tabs' : 'topbar'}>
      {tabs ? <div className="topbar__chrome">{chromeRow}</div> : chromeRow}
      {tabs ? <div className="topbar__tabs">{tabs}</div> : null}
    </header>
  )
}

/**
 * Mobile top bar: brand + hamburger only. The middle and right slots
 * collapse into a slide-down menu below the bar so it fits a phone width
 * without horizontal scrolling.
 */
function MobileTopBar({ brand, middle, right, tabs }: TopBarProps) {
  const [open, setOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  // Tap-outside to close. Document-level listener; ignore clicks that
  // started inside the menu or on the hamburger toggle.
  useEffect(() => {
    if (!open) return
    const onDocClick = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null
      if (target && menuRef.current?.contains(target)) return
      if (target instanceof Element && target.closest('[data-topbar-hamburger]'))
        return
      setOpen(false)
    }
    document.addEventListener('mousedown', onDocClick)
    document.addEventListener('touchstart', onDocClick, { passive: true })
    return () => {
      document.removeEventListener('mousedown', onDocClick)
      document.removeEventListener('touchstart', onDocClick)
    }
  }, [open])

  // Close the menu on link navigation. The menu itself catches the
  // bubbled click since each link is rendered inside.
  function handleMenuClick(event: React.MouseEvent) {
    const target = event.target as Element | null
    if (target?.closest('a')) setOpen(false)
  }

  return (
    <>
      <header className="topbar topbar--mobile">
        <BrandMenu brand={brand} />
        <span className="topbar__spacer" />
        <button
          type="button"
          className="topbar__hamburger"
          data-topbar-hamburger="true"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-label={open ? 'Close menu' : 'Open menu'}
        >
          {open ? '✕' : '☰'}
        </button>
      </header>
      {tabs ? <div className="topbar__tabs topbar__tabs--mobile">{tabs}</div> : null}
      {open ? (
        <div
          className="topbar__menu"
          ref={menuRef}
          role="menu"
          onClick={handleMenuClick}
        >
          {middle ? (
            <div className="topbar__menu-group">{middle}</div>
          ) : null}
          {middle && right ? (
            <div className="topbar__menu-divider" aria-hidden />
          ) : null}
          {right ? <div className="topbar__menu-group">{right}</div> : null}
        </div>
      ) : null}
    </>
  )
}
