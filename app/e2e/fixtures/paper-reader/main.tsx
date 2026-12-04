import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import PaperReader from '../../../src/literature/paper/PaperReader'

createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <PaperReader />
  </BrowserRouter>,
)
