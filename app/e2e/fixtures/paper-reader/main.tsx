import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { AgentTaskProvider } from '../../../src/agent/AgentTaskProvider'
import PaperIntake from '../../../src/literature/paper/PaperIntake'

createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <AgentTaskProvider>
      <PaperIntake />
    </AgentTaskProvider>
  </BrowserRouter>,
)
