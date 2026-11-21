import {render,screen,fireEvent,waitFor,cleanup} from '@testing-library/react'
import {it,expect,vi,afterEach,beforeEach} from 'vitest'
import {GcIntegrationReview} from './GcIntegrationReview'
import {gcReviewApi} from './gcReviewClient'
import {apiClient} from '../../shared/api/client'
import {CreationFieldsProvider} from '../../collections/CreationFieldsContext'
vi.mock('./gcReviewClient',()=>({gcReviewApi:{load:vi.fn(),compile:vi.fn(),accept:vi.fn()}}))
vi.mock('../../shared/api/client',()=>({apiClient:{getAnalysisRun:vi.fn(),executeAnalysisRun:vi.fn(),getRecord:vi.fn(),getAnalysisArtifactContent:vi.fn()}}))
vi.mock('../../editor/taptab/RefCombobox',()=>({RefCombobox:({onSelect}:any)=><button onClick={()=>onSelect('CHEBI:77322','ontology',{label:'Methyl hexanoate',oboId:'CHEBI:77322',iri:'http://purl.obolibrary.org/obo/CHEBI_77322'})}>Choose methyl hexanoate</button>}))
const policy={title:'Chromatogram review',methodNotes:'Uncalibrated integration',parameterSchema:{type:'object',properties:{backend:{type:'string',enum:['stdlib'],default:'stdlib'}}},assignmentSchema:{properties:{rtWindowMin:{default:0.15}}},identitySearch:{sources:['ols'],ontologies:['chebi'],searchField:'keywords',isRef:true,isCombobox:true,valueShape:'ontology-ref'},outputs:{signal:'signal_plus_baseline',peaks:'peak_table'},peakFields:{id:'peak',rt:'rt_min',area:'area_pa_min',height:'height_pa',flags:'flags',saturated:'saturated'},peakColumns:[{field:'peak',label:'Peak'},{field:'rt_min',label:'Retention time'},{field:'area_pa_min',label:'Area'}]}
const state={entry:{recordId:'ISEN-1',payload:{sampleName:'Standard'}},method:{recordId:'GCM-1',payload:{analysis:{compound_assignments:[]}}},package:{recordId:'ACQP-1',payload:{title:'Standard source'}},runs:[{recordId:'ANR-1',status:'succeeded',title:'Prior integration'}],policy}
const peaks={recordId:'AOUT-PEAK',payload:{name:'peak_table',dataKind:'table',inlineValue:{columns:[{name:'peak'},{name:'rt_min',units:'min'},{name:'area_pa_min',units:'pA*min'}],rows:[{peak:1,rt_min:10.25,area_pa_min:12,flags:[]}]}}}
const signal={recordId:'AOUT-SIGNAL',payload:{name:'signal_plus_baseline',dataKind:'signal',inlineValue:{axis:[0,10,20],values:[0,2,0],axis_units:'min',value_units:'pA'}}}
beforeEach(()=>{
 vi.mocked(gcReviewApi.load).mockResolvedValue(state as any)
 vi.mocked(apiClient.getAnalysisRun).mockResolvedValue({record:{recordId:'ANR-1',payload:{status:'succeeded',outputManifest:{artifactRefs:{peak_table:{artifactRecordId:'AOUT-PEAK'},signal_plus_baseline:{artifactRecordId:'AOUT-SIGNAL'}}}}}} as any)
 vi.mocked(apiClient.getRecord).mockImplementation(async id=>(id==='AOUT-PEAK'?peaks:signal) as any)
 vi.mocked(gcReviewApi.compile).mockResolvedValue({draftId:'DRAFT-1',revision:1,reviewHash:'review',canAccept:true,diagnostics:[],result:{analysisRunId:'ANR-2'}})
 vi.mocked(gcReviewApi.accept).mockResolvedValue({analysisRunId:'ANR-2'})
 vi.mocked(apiClient.executeAnalysisRun).mockResolvedValue({} as any)
})
afterEach(()=>{cleanup();vi.resetAllMocks()})
it('shows a saved trace and measured peak table, then saves a selected ontology identity through the draft compiler',async()=>{
 render(<GcIntegrationReview entryId="ISEN-1" onClose={vi.fn()} onUpdated={vi.fn()}/> )
 await screen.findByTestId('chromatogram-svg')
 fireEvent.click(screen.getByRole('button',{name:'Select peak 1'}))
 fireEvent.click(screen.getByRole('button',{name:'Choose methyl hexanoate'}))
 fireEvent.click(screen.getByRole('button',{name:'Save provisional name'}))
 await waitFor(()=>expect(gcReviewApi.compile).toHaveBeenCalledWith(expect.objectContaining({operation:'assign-gc-peak',entryId:'ISEN-1',analysisRunId:'ANR-1',peak:1,compoundRef:expect.objectContaining({id:'CHEBI:77322',label:'Methyl hexanoate'})})))
 expect(gcReviewApi.accept).toHaveBeenCalledWith(expect.objectContaining({reviewHash:'review'}))
 expect(apiClient.executeAnalysisRun).not.toHaveBeenCalled()
})
it('integrates with the explicit reviewed settings and executes only the accepted analysis run',async()=>{
 vi.mocked(gcReviewApi.load).mockResolvedValue({...state,runs:[]} as any)
 render(<GcIntegrationReview entryId="ISEN-1" onClose={vi.fn()} onUpdated={vi.fn()}/> )
 fireEvent.click(await screen.findByRole('button',{name:'Integrate trace'}))
 await waitFor(()=>expect(apiClient.executeAnalysisRun).toHaveBeenCalledWith('ANR-2'))
 expect(gcReviewApi.compile).toHaveBeenCalledWith({operation:'integrate-gc',entryId:'ISEN-1',parameters:{backend:'stdlib'}})
})
it('keeps a blocked draft visible without accepting or executing it',async()=>{
 vi.mocked(gcReviewApi.load).mockResolvedValue({...state,runs:[]} as any)
 vi.mocked(gcReviewApi.compile).mockResolvedValue({draftId:'DRAFT-1',revision:1,reviewHash:'blocked',canAccept:false,diagnostics:[{message:'Source hash changed'}],result:{}})
 render(<GcIntegrationReview entryId="ISEN-1" onClose={vi.fn()} onUpdated={vi.fn()}/> )
 fireEvent.click(await screen.findByRole('button',{name:'Integrate trace'}))
 await screen.findByText('Source hash changed');expect(gcReviewApi.accept).not.toHaveBeenCalled();expect(apiClient.executeAnalysisRun).not.toHaveBeenCalled()
})
it('restores the processing settings from a saved integration',async()=>{
 vi.mocked(gcReviewApi.load).mockResolvedValue({...state,policy:{...policy,parameterSchema:{type:'object',properties:{peak_width_s:{type:'number',title:'Expected peak width (s)',default:12}}}}} as any)
 vi.mocked(apiClient.getAnalysisRun).mockResolvedValue({record:{payload:{status:'succeeded',parameters:{peak_width_s:24},outputManifest:{artifactRefs:{peak_table:{artifactRecordId:'AOUT-PEAK'},signal_plus_baseline:{artifactRecordId:'AOUT-SIGNAL'}}}}}} as any)
 render(<GcIntegrationReview entryId="ISEN-1" onClose={vi.fn()} onUpdated={vi.fn()}/> )
 await screen.findByTestId('chromatogram-svg')
 fireEvent.click(screen.getByText('Integration settings'))
 expect(screen.getByRole('spinbutton')).toHaveValue(24)
})
it('restores a controller-owned unfinished assignment without overwriting its fields or executing anything',async()=>{
 const review=vi.fn(async()=>{}),execute=vi.fn(async()=>{}),change=vi.fn(async()=>{}),compound={kind:'ontology',id:'CHEBI:77322',namespace:'CHEBI',label:'Methyl hexanoate'};
 render(<CreationFieldsProvider values={{'gc.parameters':{backend:'stdlib'},'gc.selectedRunId':'ANR-1','gc.selected':'0','gc.compound':compound,'gc.picking':false,'gc.windowMin':0.22,'gc.identityQuery':'Methyl hexanoate'}} change={change}><GcIntegrationReview measurementId="MSR-1" controller={{actionId:'gc-action',changed:'accepted-integration',review,execute}} onClose={vi.fn()} onUpdated={vi.fn()}/></CreationFieldsProvider>);
 await screen.findByRole('heading',{name:'Peak 1 · 10.25 min'});expect(screen.getByRole('spinbutton')).toHaveValue(0.22);expect(screen.getByText('Methyl hexanoate · CHEBI:77322')).toBeVisible();expect(change).not.toHaveBeenCalled();expect(execute).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'Review provisional name'}));await waitFor(()=>expect(review).toHaveBeenCalledWith(expect.objectContaining({operation:'assign-gc-peak',measurementId:'MSR-1',peak:1,compoundRef:compound,rtWindowMin:0.22})));
 expect(gcReviewApi.accept).not.toHaveBeenCalled();expect(apiClient.executeAnalysisRun).not.toHaveBeenCalled();
})
it('compiles controller integration settings for visible review without accepting or running them',async()=>{
 vi.mocked(gcReviewApi.load).mockResolvedValue({...state,runs:[]} as any);const review=vi.fn(async()=>{}),execute=vi.fn(async()=>{});
 render(<CreationFieldsProvider values={{'gc.parameters':{backend:'stdlib'},'gc.windowMin':0.15}} change={vi.fn(async()=>{})}><GcIntegrationReview measurementId="MSR-1" controller={{actionId:'gc-action',changed:'attached',review,execute}} onClose={vi.fn()} onUpdated={vi.fn()}/></CreationFieldsProvider>);
 fireEvent.click(await screen.findByRole('button',{name:'Review integration'}));await waitFor(()=>expect(review).toHaveBeenCalledWith({operation:'integrate-gc',measurementId:'MSR-1',parameters:{backend:'stdlib'}}));expect(gcReviewApi.accept).not.toHaveBeenCalled();expect(execute).not.toHaveBeenCalled();expect(apiClient.executeAnalysisRun).not.toHaveBeenCalled();
})
