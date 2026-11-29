import {beforeEach,expect,it,vi} from 'vitest'
import {fireEvent,render,screen} from '@testing-library/react'
import {GcSampleCollection,type GcCollectionView} from './GcSampleCollection'
import {CreationFieldsProvider} from '../../collections/CreationFieldsContext'
const api=vi.hoisted(()=>({listStorageDevices:vi.fn(),browseStorage:vi.fn()}))
vi.mock('../../shared/api/client',()=>({apiClient:api}))
beforeEach(()=>{vi.clearAllMocks();api.listStorageDevices.mockResolvedValue({devices:[{id:'source',label:'GC folders'}]});api.browseStorage.mockResolvedValue({path:'machine',entries:[{name:'A.D',path:'machine/A.D',isDirectory:true},{name:'B.D',path:'machine/B.D',isDirectory:true}]})})
const ref={kind:'record',type:'gc-sample-collection',id:'GCCOL-TEST',revisionRef:{id:'REV-TEST'}}
const collection:GcCollectionView={recordId:'GCCOL-TEST',ref,payload:{title:'Test collection',createdAt:'2026-11-25',annotatedStandardRef:{id:'GCSTD-TEST'},samples:[{id:'sample-a',label:'Sample A',state:'ready',measurementRef:{id:'MSR-A'},integrationRef:{id:'ANR-OLD'},available:true,attempts:[{analysisRunId:'ANR-OLD',status:'succeeded'},{analysisRunId:'ANR-QUEUED',status:'queued'},{analysisRunId:'ANR-FAILED',status:'failed',error:'Synthetic integration failure'},{analysisRunId:'ANR-NEW',status:'succeeded'}]}]}}
function setup(overrides:Record<string,unknown>={}){
 const props={runId:'RUN-TEST',standardRef:{id:'GCSTD-TEST'},collections:[collection],sources:[{measurementId:'MSR-A',label:'Sample A',runs:[{analysisRunId:'ANR-OLD',status:'succeeded'},{analysisRunId:'ANR-FAILED',status:'failed'}]}],collectionRef:ref,draft:[{measurementId:'MSR-A',analysisRunId:'ANR-OLD',label:'Sample A'}],title:'Test collection',selectedSampleId:'',disabled:false,runnableRunIds:['ANR-QUEUED'],onSelect:vi.fn(),onDraft:vi.fn(),onTitle:vi.fn(),onPrepare:vi.fn(),onReview:vi.fn().mockResolvedValue(undefined),onRun:vi.fn().mockResolvedValue(undefined),...overrides}
 render(<CreationFieldsProvider values={{'analysis.collectionDeviceId':'source','analysis.collectionBrowsePath':'machine'}} change={vi.fn()}><GcSampleCollection {...props}/></CreationFieldsProvider>);return props
}
it('renders selected results, queued work and failed attempts without executing or saving on mount',async()=>{
 const p=setup();expect(p.onRun).not.toHaveBeenCalled();expect(p.onReview).not.toHaveBeenCalled();expect(api.listStorageDevices).not.toHaveBeenCalled();expect(api.browseStorage).not.toHaveBeenCalled();expect(screen.getByText('Ready: selected successful integration')).toBeInTheDocument();expect(screen.getByText('Synthetic integration failure')).toBeInTheDocument();expect(screen.getByText(/ANR-NEW: succeeded \(not selected\)/)).toBeInTheDocument()
})
it('runs only from the explicit queued-attempt action and stages result selection separately',async()=>{
 const p=setup();fireEvent.click(screen.getByRole('button',{name:'Run reviewed integration for Sample A'}));expect(p.onRun).toHaveBeenCalledWith('ANR-QUEUED');fireEvent.click(screen.getByRole('button',{name:'Select result for Sample A'}));expect(p.onDraft).toHaveBeenCalledWith([{measurementId:'MSR-A',analysisRunId:'ANR-NEW',label:'Sample A'}]);expect(p.onReview).not.toHaveBeenCalled()
})
it('selects multiple original folders using metadata reads and stages them for native review',async()=>{
 const p=setup({draft:[]});fireEvent.click(screen.getByRole('button',{name:'Choose GC folders…'}));await screen.findByText('A.D');fireEvent.click(screen.getByLabelText('A.D'));fireEvent.click(screen.getByLabelText('B.D'));fireEvent.click(screen.getByRole('button',{name:'Add selected folders'}));expect(p.onDraft).toHaveBeenCalledWith([{label:'A.D',folder:{deviceId:'source',directoryKey:'machine/A.D'}},{label:'B.D',folder:{deviceId:'source',directoryKey:'machine/B.D'}}]);expect(p.onRun).not.toHaveBeenCalled();expect(p.onReview).not.toHaveBeenCalled();expect(screen.queryByRole('dialog')).toBeNull()
})
it('offers only successful saved integrations and does not reintegrate a selected result',async()=>{
 const p=setup({draft:[]});fireEvent.click(screen.getByText('Reuse saved samples (optional)'));fireEvent.change(screen.getByLabelText('Saved acquisition to add'),{target:{value:'MSR-A'}});const input=screen.getByLabelText('Saved integration to add');expect(input).not.toHaveTextContent('ANR-FAILED');fireEvent.change(input,{target:{value:'ANR-OLD'}});fireEvent.click(screen.getByRole('button',{name:'Add saved sample'}));expect(p.onDraft).toHaveBeenCalledWith([{measurementId:'MSR-A',analysisRunId:'ANR-OLD',label:'Sample A'}]);expect(p.onRun).not.toHaveBeenCalled()
})
it('submits membership through native review and shows folder-read failures',async()=>{
 const p=setup();fireEvent.click(screen.getByRole('button',{name:'Review sample collection'}));expect(p.onReview).toHaveBeenCalledWith(expect.objectContaining({operation:'save-gc-sample-collection',previousRef:ref,samples:p.draft}));api.browseStorage.mockRejectedValueOnce(new Error('Storage is unavailable'));fireEvent.click(screen.getByRole('button',{name:'Choose GC folders…'}));expect(await screen.findByRole('alert')).toHaveTextContent('Storage is unavailable');expect(p.onRun).not.toHaveBeenCalled()
})
it('puts original folders first and keeps saved acquisition reuse optional for a new collection',()=>{
 setup({collectionRef:null,draft:[]});const choose=screen.getByRole('button',{name:'Choose GC folders…'}),reuse=screen.getByText('Reuse saved samples (optional)')
 expect(choose.compareDocumentPosition(reuse)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();expect(reuse.closest('details')).not.toHaveAttribute('open');expect(screen.getByLabelText('GC collection name')).toBeVisible();expect(screen.getByText('No samples added yet. Choose GC folders to get started.')).toBeVisible()
})
