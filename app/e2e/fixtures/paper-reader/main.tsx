import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { AgentTaskProvider } from '../../../src/agent/AgentTaskProvider'
import { GraphQueryWorkspace } from '../../../src/graph-search/GraphQueryWorkspace'
import PaperIntake from '../../../src/literature/paper/PaperIntake'

createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <AgentTaskProvider>
      {location.pathname==='/find'?<GraphQueryWorkspace initialQuestion={new URLSearchParams(location.search).get('q')??''}/>:<PaperIntake />}
    </AgentTaskProvider>
  </BrowserRouter>,
)
