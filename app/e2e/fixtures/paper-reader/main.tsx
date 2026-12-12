import '../../../src/shared/styles/tokens.css'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import { AgentTaskProvider } from '../../../src/agent/AgentTaskProvider'
import { GraphQueryWorkspace } from '../../../src/graph-search/GraphQueryWorkspace'
import { PaperOntologySection } from '../../../src/shell/settings/PaperOntologySection'
import PaperDrafts from '../../../src/literature/paper/PaperDrafts'
import PaperIntake from '../../../src/literature/paper/PaperIntake'

createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <AgentTaskProvider>
      <Routes>
        <Route path="/find" element={<GraphQueryWorkspace initialQuestion={new URLSearchParams(location.search).get('q')??''}/>} />
        <Route path="/settings" element={<PaperOntologySection/>} />
        <Route path="/literature" element={<PaperDrafts/>} />
        <Route path="*" element={<PaperIntake/>} />
      </Routes>
    </AgentTaskProvider>
  </BrowserRouter>,
)
