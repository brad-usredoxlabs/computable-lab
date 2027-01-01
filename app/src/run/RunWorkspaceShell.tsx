/**
 * RunWorkspaceShell - Unified shell for run workspace with mode toggle.
 * Provides a header with mode toggle and passes through children.
 */

import { type ReactNode } from 'react'
import { AppShell } from '../shared/shell'
import { WorkspaceTabStrip } from '../shared/shell/WorkspaceTabStrip'
import { WorkspaceControlsMenu } from '../shared/shell/WorkspaceControlsMenu'
import './RunWorkspaceShell.css'

export interface RunWorkspaceShellProps {
  plateWorkspaceId?: string
  children: ReactNode
  navPane?: ReactNode
  rightPane?: ReactNode
  rightPaneHasChat?: boolean
  controls?: ReactNode
  /** Principle 14: the run workspace's PRIMARY actions (mode switch, deck
   *  editor door) stay visible by default. They render beside — never inside
   *  — the contextual "Run controls" menu, which holds secondary controls. */
  primaryControls?: ReactNode
}

export function RunWorkspaceShell({ plateWorkspaceId, children, navPane, rightPane, rightPaneHasChat, controls, primaryControls }: RunWorkspaceShellProps) {
  const workspaceControls = primaryControls || controls ? (
    <>
      {primaryControls ? <div className="run-workspace-primary-controls">{primaryControls}</div> : null}
      {controls ? <WorkspaceControlsMenu label="Run controls">{controls}</WorkspaceControlsMenu> : null}
    </>
  ) : undefined
  return (
    <AppShell
      brand="Run Workspace"
      layout="workspace"
      topbarTabs={<WorkspaceTabStrip />}
      leftPane={children}
      {...(plateWorkspaceId ? {plateWorkspaceId} : {})}
      {...(rightPaneHasChat ? { rightPaneHasChat } : {})}
      {...(navPane ? { navPane } : {})}
      {...(rightPane ? { rightPane } : {})}
      {...(workspaceControls ? { workspaceControls } : {})}
    />
  )
}
