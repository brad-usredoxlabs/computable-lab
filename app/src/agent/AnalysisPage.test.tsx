import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import AnalysisPage from './AnalysisPage'

const api = vi.hoisted(() => vi.fn())
vi.mock('./analysisApi', () => ({ analysisApi: api }))
vi.mock('../shared/shell', () => ({ AppShell: ({ leftPane, rightPane }: { leftPane: React.ReactNode; rightPane: React.ReactNode }) => <>{leftPane}{rightPane}</> }))
vi.mock('../shared/shell/WorkspaceTabStrip', () => ({ WorkspaceTabStrip: () => null }))
vi.mock('./HarnessChatPane', () => ({ HarnessChatPane: () => <aside>Pi conversation</aside> }))

afterEach(() => { cleanup(); vi.restoreAllMocks(); api.mockReset() })

function mount() {
  const result = {
    id: 'v1', title:'Generated plot', code:'print(2)', created:1, digest:'digest', elapsed:1200, inputs:[],
    figures:[{type:'image',png:'one'},{type:'image',png:'two'}],
    tables:[{name:'Rows',columns:['Sample'],data:[[2],[1]]}],
  }
  api.mockImplementation(async (op, args) => {
    if (op === 'list') return {items:[result]}
    if (op === 'get') return {...result,id:args.analysisId}
    if (op === 'run' || op === 'assay') return {id:'v2'}
    if (op === 'save') return {saved:true}
    throw Error('Unexpected request')
  })
  render(<MemoryRouter initialEntries={['/pi-analysis/v1?figure=2']}>
    <Routes><Route path="/pi-analysis/:analysisId" element={<AnalysisPage />} /></Routes>
  </MemoryRouter>)
}
it('displays the chosen figure beside chat, sorts rows, and creates a child on rerun',async()=>{
  mount()
  expect(await screen.findByAltText('Figure 2')).toBeTruthy()
  expect(screen.getByText('Pi conversation')).toBeTruthy()
  fireEvent.click(screen.getByText('Data'))
  fireEvent.click(screen.getByText('Sample'))
  expect(screen.getAllByRole('cell').map(n=>n.textContent)).toEqual(['1','2'])
  fireEvent.click(screen.getByText('Code'))
  fireEvent.change(screen.getByLabelText('Python code'),{target:{value:'print(3)'}})
  expect((screen.getByText('Save analysis') as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(screen.getByText('Rerun'))
  await waitFor(()=>expect(api).toHaveBeenCalledWith('run',{code:'print(3)',parent:'v1',title:'Generated plot'}))
  expect(await screen.findByAltText('Figure 1')).toBeTruthy()
})
it('only saves the reviewed snapshot after confirmation',async()=>{
  mount()
  const save=await screen.findByText('Save analysis')
  vi.spyOn(window,'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  fireEvent.click(save)
  expect(api.mock.calls.some(([op])=>op==='save')).toBe(false)
  fireEvent.click(save)
  await screen.findByText('Saved',{exact:true})
  expect(api).toHaveBeenCalledWith('save',{analysisId:'v1',digest:'digest',confirm:true})
})
it('requires a source for real assays and keeps demos explicitly synthetic', async () => {
  mount()
  await screen.findByAltText('Figure 2')
  fireEvent.click(screen.getByText('qPCR, mass spectrometry and flow cytometry'))
  fireEvent.change(screen.getByLabelText('Analysis tool'), { target: { value: 'lab_mass_spec' } })
  expect((screen.getByText('Analyze Mass spectrometry') as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(screen.getByText('Synthetic demo'))
  await waitFor(() => expect(api).toHaveBeenCalledWith('assay', {
    name: 'lab_mass_spec', options: { example: true },
  }))
})
