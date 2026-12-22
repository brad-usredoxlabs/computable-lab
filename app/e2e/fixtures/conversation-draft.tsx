import { TabUrlSync } from '../../src/shared/shell/TabUrlSync'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes, useLocation } from 'react-router-dom'
import { AiPanelProvider } from '../../src/shared/context/AiPanelContext'
import { SurfaceChatSessionProvider } from '../../src/agent/SurfaceChatSession'
import { OpenTabsProvider } from '../../src/shared/shell/OpenTabsContext'
import { ThemeProvider } from '../../src/shared/shell/useTheme'
import { AppShell } from '../../src/shared/shell/AppShell'

import { ProjectWorkspacePage } from '../../src/event-editor/projects/ProjectWorkspacePage'
import { HarnessChatPane } from './design-chat'
import '../../src/shared/styles/tokens.css'
import '../../src/index.css'

function Workspace() {
  const location = useLocation()
  return (
    <Routes>
      <Route path="/project/:studyId" element={<ProjectWorkspacePage />} />
      <Route
        path="*"
        element={
          <AppShell
            brand="Fixture"
            leftPane={<h1>{location.pathname}</h1>}
            rightPaneHasChat
            rightPane={<HarnessChatPane />}
          />
        }
      />
    </Routes>
  )
}

createRoot(document.getElementById('root')!).render(
  <ThemeProvider>
    <OpenTabsProvider>
      <BrowserRouter>
        <TabUrlSync />
        <AiPanelProvider>
          <SurfaceChatSessionProvider>
            <Workspace />
          </SurfaceChatSessionProvider>
        </AiPanelProvider>
      </BrowserRouter>
    </OpenTabsProvider>
  </ThemeProvider>,
)
