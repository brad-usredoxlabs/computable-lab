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
  children: ReactNode
  navPane?: ReactNode
  rightPane?: ReactNode
  rightPaneHasChat?: boolean
  controls?: ReactNode
}

export function RunWorkspaceShell({ children, navPane, rightPane, rightPaneHasChat, controls }: RunWorkspaceShellProps) {
  return (
    <AppShell
      brand="Run Workspace"
      layout="workspace"
      topbarTabs={<WorkspaceTabStrip />}
      leftPane={children}
      {...(rightPaneHasChat ? { rightPaneHasChat } : {})}
      {...(navPane ? { navPane } : {})}
      {...(rightPane ? { rightPane } : {})}
      {...(controls ? { workspaceControls: <WorkspaceControlsMenu label="Run controls">{controls}</WorkspaceControlsMenu> } : {})}
    />
  )
}
