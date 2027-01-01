import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { apiClient } from '../../shared/api/client'
import { ApiError } from '../../shared/api/errors'
import { MaterialAcquisition } from './MaterialAcquisition'
import { ontologyMaterialId } from './materialCreation'
import { resolveMaterial } from '../../shared/taptab/slashMenu/resolvers'
import type { SlashSuggestion } from '../../shared/taptab/slashMenu/types'
import {vendorProductApi} from '../../shared/api/vendorProductClient'

const controller=vi.hoisted(()=>vi.fn())
vi.mock('../../agent/AgentTaskProvider',()=>({useAgentTask:controller}))
vi.mock('../../shared/surfaces/registry', () => ({ useSurfaceRegistry: () => [{ id: 'material-acquisition', selectableKinds: ['material', 'vendor-product'] }] }))
vi.mock('../../shared/taptab/slashMenu/resolvers', () => ({ resolveMaterial: vi.fn() }))
afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks() })
const checkpoint = { checkpointId: 'cp:original-turn', endpoint: 'event-editor', threadId: 'thread1', scope: 'run-RUN-test' }
const ontology: SlashSuggestion = { key: 'ontology:NCIT:C185409', label: "Dulbecco's Modified Eagle Medium", badge: 'NCIT', subtitle: 'NCIT:C185409', detail: { ontology: 'NCIT', definition: 'DMEM culture medium' }, mention: { type: 'material', entityKind: 'material', id: 'NCIT:C185409', label: "Dulbecco's Modified Eagle Medium" } }
function Location() { return <output data-testid="location">{useLocation().pathname}{useLocation().search}</output> }
function mount() {
  const query = new URLSearchParams({ prefillName: 'DMEM', clarificationRequest: 'material-fact', pendingCheckpoint: JSON.stringify(checkpoint), returnTo: '/runs/RUN-test' })
  return render(<MemoryRouter initialEntries={[`/ingestion/materials?${query}`]}><MaterialAcquisition /><Location /></MemoryRouter>)
}
it('returns a material concept alone when a vendor scrape has no catalog identity',async()=>{
 const resolved=vi.fn(),candidate={id:'hit',url:'https://supplier.example/ethanol',title:'Ethanol',category:'catalog' as const,source:'exa' as const};
 vi.mocked(resolveMaterial).mockResolvedValue([{key:'vendor-exa:'+candidate.url,label:'Ethanol source',badge:'Web',vendorCandidate:candidate,mention:{type:'material',entityKind:'vendor-product',id:'',label:'Ethanol'}}]);
 const result={materialId:'MAT-ethanol',label:'Ethanol',intakeKind:'material' as const};
 const policy={fields:{material_name:{label:'Material name',target:'material',path:'name',type:'string'}},source:{documentRoles:[],maxBytes:10000},ontologyRoles:[]};
 vi.spyOn(vendorProductApi,'policy').mockResolvedValue(policy);
 vi.spyOn(vendorProductApi,'extract').mockResolvedValue({extractionId:'XDR-ethanol',candidate:{facts:[{id:'name',field:'material_name',value:'Ethanol',evidence:{sourceId:'source',page:1,quote:'Ethanol'}}],warnings:[]},sources:[],warnings:[],policy,requiresReview:true,compiled:{draftId:'DRAFT',revision:1,reviewHash:'review',canAccept:true,diagnostics:[],result}});
 vi.spyOn(vendorProductApi,'accept').mockResolvedValue(result);
 vi.spyOn(apiClient,'getRecord').mockResolvedValue({recordId:'MAT-ethanol',schemaId:'material',payload:{kind:'material',name:'Ethanol'},meta:{contentSha:'material-r1'}});
 render(<MemoryRouter initialEntries={['/lab/formulations/new']}><MaterialAcquisition initialQuery="ethanol" onResolved={resolved}/><Location/></MemoryRouter>);
 fireEvent.mouseDown(await screen.findByRole('button',{name:/Ethanol source/}));
 fireEvent.click(await screen.findByRole('button',{name:'Save material'}));
 await waitFor(()=>expect(resolved).toHaveBeenCalledWith({material:{kind:'record',type:'material',id:'MAT-ethanol',label:'Ethanol'}}));
 expect(screen.getByTestId('location')).toHaveTextContent('/lab/formulations/new');
});
it('uses the /m resolver, stages the exact term without writes, and returns the committed concept on confirmation', async () => {
  vi.mocked(resolveMaterial).mockImplementation(async (_query, ctx) => { ctx.onUpdate?.([ontology]); return [] })
  const ref = { kind: 'ontology' as const, namespace: 'NCIT', id: 'NCIT:C185409', label: ontology.label }
  const saved = { recordId: ontologyMaterialId(ref), schemaId: 'material', payload: { kind: 'material', class: [ref] }, meta: { contentSha: 'mat-r1' } }
  vi.spyOn(apiClient, 'getRecord').mockRejectedValueOnce(new ApiError({ status: 404, code: 'not_found', message: 'Missing' })).mockResolvedValue(saved)
  const create = vi.spyOn(apiClient, 'createRecord').mockResolvedValue({ record: saved, validation: { valid: true, errors: [] }, lint: { passed: true, diagnostics: [] } })
  vi.spyOn(apiClient, 'updateRecord').mockResolvedValue({ record: saved, validation: { valid: true, errors: [] }, lint: { passed: true, diagnostics: [] } })
  mount()
  fireEvent.mouseDown(await screen.findByRole('button', { name: /Dulbecco/ }))
  expect(resolveMaterial).toHaveBeenCalledWith('DMEM', expect.objectContaining({ onUpdate: expect.any(Function) }))
  expect(create).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Use material and return' }))
  await waitFor(() => expect(screen.getByTestId('location').textContent).toContain('/runs/RUN-test?materialReturn='))
  expect(create).toHaveBeenCalledTimes(1)
  const url = new URL(screen.getByTestId('location').textContent!, 'http://localhost')
  expect(url.searchParams.get('materialReturnRequest')).toBe('material-fact')
  const returned = JSON.parse(url.searchParams.get('materialReturn')!)
  expect(returned).toEqual({ checkpoint, materialId: saved.recordId, materialRevision: 'mat-r1' })
})
it('uses a saved material without creating a duplicate', async () => {
  vi.mocked(resolveMaterial).mockResolvedValue([{ ...ontology, key: 'material:MAT-DMEM', mention: { type: 'material', entityKind: 'material', id: 'MAT-DMEM', label: 'DMEM' } }])
  vi.spyOn(apiClient, 'getRecord').mockResolvedValue({ recordId: 'MAT-DMEM', schemaId: 'material', payload: { kind: 'material', name: 'DMEM' }, meta: { contentSha: 'r1' } })
  const create = vi.spyOn(apiClient, 'createRecord')
  mount()
  fireEvent.mouseDown(await screen.findByRole('button', { name: /Dulbecco/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Use material and return' }))
  await waitFor(() => expect(screen.getByTestId('location').textContent).toContain('materialReturn='))
  expect(create).not.toHaveBeenCalled()
})
it('returns the saved concept and catalog product to an embedded sidequest without navigating away',async()=>{
 const resolved=vi.fn()
 vi.mocked(resolveMaterial).mockResolvedValue([{...ontology,key:'material:VPR-DMEM',mention:{type:'material',entityKind:'vendor-product',id:'VPR-DMEM',label:'Vendor DMEM'}}])
 vi.spyOn(apiClient,'getRecord').mockImplementation(async id=>id==='VPR-DMEM'?{recordId:id,schemaId:'vendor-product',payload:{kind:'vendor-product',name:'Vendor DMEM',material_ref:{kind:'record',type:'material',id:'MAT-DMEM'}},meta:{contentSha:'product-r1'}}:{recordId:id,schemaId:'material',payload:{kind:'material',name:'DMEM'},meta:{contentSha:'material-r1'}})
 const create=vi.spyOn(apiClient,'createRecord')
 render(<MemoryRouter initialEntries={['/lab/formulations/new']}><MaterialAcquisition initialQuery="DMEM" onResolved={resolved}/><Location/></MemoryRouter>)
 fireEvent.mouseDown(await screen.findByRole('button',{name:/Dulbecco/}))
 fireEvent.click(screen.getByRole('button',{name:'Use material and return'}))
 await waitFor(()=>expect(resolved).toHaveBeenCalledWith({material:{kind:'record',type:'material',id:'MAT-DMEM',label:'DMEM'},product:expect.objectContaining({id:'VPR-DMEM',type:'vendor-product'})}))
 expect(screen.getByTestId('location')).toHaveTextContent('/lab/formulations/new')
 expect(create).not.toHaveBeenCalled()
})

it('remembers the original clarification spelling after searching by the full ontology name, before returning its updated revision', async () => {
  vi.mocked(resolveMaterial).mockResolvedValue([ontology])
  let saved = { recordId: 'MAT-ncit-ncit-c185409', schemaId: 'material', payload: { kind: 'material', name: ontology.label, synonyms: ['Existing synonym'], class: [{ kind: 'ontology', namespace: 'NCIT', id: 'NCIT:C185409' }] }, meta: { contentSha: 'r1' } }
  vi.spyOn(apiClient, 'getRecord').mockImplementation(async () => saved)
  const update = vi.spyOn(apiClient, 'updateRecord').mockImplementation(async (_id, payload) => {
    saved = { ...saved, payload: payload as typeof saved.payload, meta: { contentSha: 'r2' } }
    return { record: saved, validation: { valid: true, errors: [] }, lint: { passed: true, diagnostics: [] } }
  })
  mount()
  fireEvent.change(screen.getByRole('textbox', { name: 'Search materials' }), { target: { value: ontology.label } })
  fireEvent.mouseDown(await screen.findByRole('button', { name: /Dulbecco/ }))
  expect(update).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Use material and return' }))
  await waitFor(() => expect(update).toHaveBeenCalledWith(saved.recordId, expect.objectContaining({ name: ontology.label, synonyms: ['Existing synonym', 'DMEM'] }), expect.objectContaining({ expectedSha: 'r1' })))
  await waitFor(() => expect(screen.getByTestId('location').textContent).toContain('materialReturn='))
  const returned = JSON.parse(new URL(screen.getByTestId('location').textContent!, 'http://localhost').searchParams.get('materialReturn')!)
  expect(returned.materialRevision).toBe('r2')
})
it('defers the /m local-creation callback until confirmation and keeps errors on the focused surface', async () => {
  const mint = vi.fn().mockRejectedValue(new Error('Material could not be saved'))
  vi.mocked(resolveMaterial).mockResolvedValue([{ ...ontology, key: 'mint:DMEM', label: 'Create DMEM', resolveMention: mint }])
  mount()
  fireEvent.mouseDown(await screen.findByRole('button', { name: /Create DMEM/ }))
  expect(mint).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Use material and return' }))
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Material could not be saved')
  expect(mint).toHaveBeenCalledTimes(1)
  expect(screen.getByTestId('location').textContent).toContain('/ingestion/materials')
})

it('keeps the material task open when the accepted lab name could not be saved', async () => {
  vi.mocked(resolveMaterial).mockResolvedValue([ontology])
  vi.spyOn(apiClient, 'getRecord').mockResolvedValue({ recordId: 'MAT-ncit-ncit-c185409', schemaId: 'material', payload: { kind: 'material', name: ontology.label, class: [{ kind: 'ontology', namespace: 'NCIT', id: 'NCIT:C185409' }] }, meta: { contentSha: 'r1' } })
  vi.spyOn(apiClient, 'updateRecord').mockRejectedValue(new Error('The material changed; review it again.'))
  mount()
  fireEvent.mouseDown(await screen.findByRole('button', { name: /Dulbecco/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Use material and return' }))
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'The material changed; review it again.')
  expect(screen.getByTestId('location').textContent).not.toContain('materialReturn=')
})

it('keeps confirmation present but disabled until a result is reviewed, and resets it when the query changes', async () => {
  vi.mocked(resolveMaterial).mockResolvedValue([ontology])
  const create = vi.spyOn(apiClient, 'createRecord')
  mount()
  expect(screen.getByRole('button', { name: 'Use material and return' })).toHaveProperty('disabled', true)
  fireEvent.mouseDown(await screen.findByRole('button', { name: /Dulbecco/ }))
  expect(screen.getByRole('button', { name: 'Use material and return' })).toHaveProperty('disabled', false)
  fireEvent.change(screen.getByRole('textbox', { name: 'Search materials' }), { target: { value: 'water' } })
  expect(screen.getByRole('button', { name: 'Use material and return' })).toHaveProperty('disabled', true)
  expect(create).not.toHaveBeenCalled()
})

it('returns a finished material bookmark to the projected run without another save',async()=>{
 const query='?agentConversation=CNV-1&agentTask=TASK-1'
 const view={state:{conversationId:'CNV-1',tasks:[{taskId:'TASK-1',actions:[{status:'consumed'}]}]},projection:{taskId:'TASK-1',route:'/runs/RUN-1'+query}}
 controller.mockReturnValue({view,loading:false})
 try{
  render(<MemoryRouter initialEntries={['/ingestion/materials'+query]}><MaterialAcquisition/><Location/></MemoryRouter>)
  await waitFor(()=>expect(screen.getByTestId('location')).toHaveTextContent('/runs/RUN-1'+query))
  expect(screen.queryByText(/Restoring your material task/)).toBeNull()
 }finally{controller.mockReset()}
})
