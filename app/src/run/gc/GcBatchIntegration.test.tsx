import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {cleanup,fireEvent,render,screen} from '@testing-library/react'
import {GcBatchIntegration} from './GcBatchIntegration'
import type {GcCollectionView} from './GcSampleCollection'
const mock=vi.hoisted(()=>({load:vi.fn(),compile:vi.fn(),accept:vi.fn(),getAnalysisRun:vi.fn(),getRecord:vi.fn()}))
vi.mock('./gcReviewClient',()=>({gcReviewApi:{load:mock.load,compile:mock.compile,accept:mock.accept}}))
vi.mock('../../shared/api/client',()=>({apiClient:{getAnalysisRun:mock.getAnalysisRun,getRecord:mock.getRecord}}))
vi.mock('../../analysis/ParameterForm',()=>({collectDefaults:()=>({peak_width_s:9})}))
const ref={kind:'record',type:'gc-sample-collection',id:'GCCOL-TEST',revisionRef:{id:'REV-TEST'}}
const collection:GcCollectionView={recordId:'GCCOL-TEST',ref,payload:{title:'Batch test',createdAt:'2026-11-25',annotatedStandardRef:{id:'GCSTD-TEST'},samples:[{id:'sample-a',label:'Sample A',state:'ready',measurementRef:{id:'MSR-A'},integrationRef:{id:'ANR-OLD'},available:true,attempts:[{analysisRunId:'ANR-OLD',status:'succeeded'}]},{id:'sample-b',label:'Sample B',state:'awaiting-integration',measurementRef:{id:'MSR-B'},available:true,attempts:[]}]}}
const controller={actionId:'ACTION',changed:'',review:vi.fn(),execute:vi.fn().mockResolvedValue(undefined),commit:vi.fn()}
function setup(overrides:Record<string,unknown>={}){
 const props={collection,draft:[],disabled:false,controller,onUpdated:vi.fn(),onDraft:vi.fn(),onPrepareSample:vi.fn(),...overrides}
 render(<GcBatchIntegration {...props}/>);return props
}
beforeEach(()=>{vi.clearAllMocks();mock.load.mockResolvedValue({policy:{parameterSchema:{}}});mock.compile.mockResolvedValue({canAccept:true,diagnostics:[],draftId:'DRAFT',revision:1,reviewHash:'hash',result:{analysisRunId:'ANR-NEW'}});mock.accept.mockResolvedValue({analysisRunId:'ANR-NEW'});mock.getAnalysisRun.mockResolvedValue({record:{recordId:'ANR-NEW',payload:{status:'succeeded',outputManifest:{artifactRefs:{peaks:{artifactRecordId:'ART-PEAKS'}}}}}});mock.getRecord.mockResolvedValue({recordId:'ART-PEAKS',payload:{inlineValue:{rows:[{peak:1,rt_min:1.5,area_pa_min:20,area_percent:100,saturated:false}]}}})})
afterEach(cleanup)
it('shows sample status and integrates a pending sample with one click',async()=>{
 const p=setup();expect(screen.getByText('Ready')).toBeInTheDocument();expect(screen.getAllByText('Needs integration').length).toBe(1);expect(screen.getByRole('button',{name:'Integrate'})).toBeInTheDocument()
 fireEvent.click(screen.getByRole('button',{name:'Integrate'}));await screen.findByText('Integrating…');await screen.findByRole('button',{name:'Integrate'})
 expect(mock.load).toHaveBeenCalledWith('','MSR-B');expect(mock.compile).toHaveBeenCalledWith(expect.objectContaining({operation:'integrate-gc',measurementId:'MSR-B'}));expect(mock.accept).toHaveBeenCalled();expect(controller.execute).toHaveBeenCalledWith('ANR-NEW');expect(p.onUpdated).toHaveBeenCalled()
})
it('renders the 3-dot options button for each sample',()=>{
 setup();expect(screen.getByRole('button',{name:/Options for Sample A/})).toBeInTheDocument();expect(screen.getByRole('button',{name:/Options for Sample B/})).toBeInTheDocument()
})
it('selects all samples and bulk-integrates pending ones',async()=>{
 setup();fireEvent.click(screen.getByRole('checkbox',{name:'Select all samples'}));await screen.findByRole('button',{name:'Integrate selected'});fireEvent.click(screen.getByRole('button',{name:'Integrate selected'}));await screen.findByText('Integrating…');await screen.findByRole('button',{name:'Integrate selected'})
 expect(controller.execute).toHaveBeenCalled()
})

