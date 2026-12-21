import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, useLocation } from 'react-router-dom'
import { AiPanelProvider } from '../../src/shared/context/AiPanelContext'
import { SurfaceChatSessionProvider } from '../../src/agent/SurfaceChatSession'
import { useSurfaceChatSession } from '../../src/agent/SurfaceChatSessionContext'
import { OpenTabsProvider } from '../../src/shared/shell/OpenTabsContext'
import { ThemeProvider } from '../../src/shared/shell/useTheme'
import { AppShell } from '../../src/shared/shell/AppShell'
import { DraftLayout } from '../../src/event-editor/projects/DraftLayout'
import { useSurfaceRegistry } from '../../src/shared/surfaces/registry'

const containers = [
  {
    id: 'plate',
    label: '96-well plate',
    mentions: [
      { actionIndex: 0, action: 'transfer', role: 'target' as const, positions: ['A1'], unresolved: [] },
    ],
  },
]

function Chat() {
  const session = useSurfaceChatSession()!
  const registry = useSurfaceRegistry()
  return (
    <aside>
      <textarea
        aria-label="Message"
        value={session.prompt}
        onChange={(e) => session.setPrompt(e.target.value)}
      />
      <DraftLayout
        identity="review"
        containers={containers}
        study="STU-demo"
        onRevise={(text) => session.setPrompt((prev) => prev + '\n' + text)}
      />
      <button
        disabled={!registry?.length}
        onClick={() =>
          session.session.flow.handleAgentAction({
            action: 'open-surface',
            surface: 'project',
            target: { kind: 'record', type: 'study', id: 'STU-demo' },
          })
        }
      >
        Deliver AI action
      </button>
      <Link to="/settings">Settings</Link>
    </aside>
  )
}

function Workspace() {
  const location = useLocation()
  return (
    <AppShell
      key={location.pathname}
      brand="Fixture"
      draftStudy="STU-demo"
      leftPane={<h1>{location.pathname}</h1>}
      rightPaneHasChat
      rightPane={<Chat />}
    />
  )
}

createRoot(document.getElementById('root')!).render(
  <ThemeProvider>
    <OpenTabsProvider>
      <BrowserRouter>
        <AiPanelProvider>
          <SurfaceChatSessionProvider>
            <Workspace />
          </SurfaceChatSessionProvider>
        </AiPanelProvider>
      </BrowserRouter>
    </OpenTabsProvider>
  </ThemeProvider>,
)
