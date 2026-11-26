import {FormProposalProvider} from '../../shared/ai/FormProposal'
import {render,screen,fireEvent,waitFor,cleanup} from '@testing-library/react'
import {it,expect,vi,afterEach,beforeEach} from 'vitest'
import {GcIntegrationReview} from './GcIntegrationReview'
import {gcReviewApi} from './gcReviewClient'
import {apiClient,request} from '../../shared/api/client'
import {CreationFieldsProvider} from '../../collections/CreationFieldsContext'
vi.mock('./gcReviewClient',()=>({gcReviewApi:{load:vi.fn(),compile:vi.fn(),accept:vi.fn()}}))
vi.mock('../../shared/api/client',()=>({request:vi.fn().mockResolvedValue({id:'gc:test',definitionId:'gc-review',definitionVersion:1,title:'GC',status:'active',currentStepId:'identify',lanes:[{id:'main',label:'GC',steps:[{id:'identify',label:'Identify peaks',description:'Review measured identities',status:'current',sources:[],canOpen:true,board:'gc-identify'}]}]}),apiClient:{getAnalysisRun:vi.fn(),executeAnalysisRun:vi.fn(),getRecord:vi.fn(),getAnalysisArtifactContent:vi.fn()}}))
vi.mock('../../editor/taptab/RefCombobox',()=>({RefCombobox:({onSelect}:any)=><button onClick={()=>onSelect('CHEBI:77322','ontology',{label:'Methyl hexanoate',oboId:'CHEBI:77322',iri:'http://purl.obolibrary.org/obo/CHEBI_77322'})}>Choose methyl hexanoate</button>}))
const policy={title:'Chromatogram review',methodNotes:'Uncalibrated integration',parameterSchema:{type:'object',properties:{backend:{type:'string',enum:['stdlib'],default:'stdlib'}}},assignmentSchema:{properties:{rtWindowMin:{default:0.15}}},identitySearch:{sources:['ols'],ontologies:['chebi'],searchField:'keywords',isRef:true,isCombobox:true,valueShape:'ontology-ref'},outputs:{signal:'signal_plus_baseline',peaks:'peak_table'},peakFields:{id:'peak',rt:'rt_min',area:'area_pa_min',height:'height_pa',flags:'flags',saturated:'saturated'},peakColumns:[{field:'peak',label:'Peak'},{field:'rt_min',label:'Retention time'},{field:'area_pa_min',label:'Area'}]}
const state={entry:{recordId:'ISEN-1',payload:{sampleName:'Standard'}},method:{recordId:'GCM-1',payload:{analysis:{compound_assignments:[]}}},package:{recordId:'ACQP-1',payload:{title:'Standard source'}},runs:[{recordId:'ANR-1',status:'succeeded',title:'Prior integration'}],policy}
const peaks={recordId:'AOUT-PEAK',payload:{name:'peak_table',dataKind:'table',inlineValue:{columns:[{name:'peak'},{name:'rt_min',units:'min'},{name:'area_pa_min',units:'pA*min'}],rows:[{peak:1,rt_min:10.25,area_pa_min:12,flags:[]}]}}}
const signal={recordId:'AOUT-SIGNAL',payload:{name:'signal_plus_baseline',dataKind:'signal',inlineValue:{axis:[0,10,20],values:[0,2,0],axis_units:'min',value_units:'pA'}}}
beforeEach(()=>{
 vi.mocked(request).mockResolvedValue({id:'gc:test',definitionId:'gc-review',definitionVersion:1,title:'GC',status:'active',currentStepId:'identify',lanes:[{id:'main',label:'GC',steps:[{id:'identify',label:'Identify peaks',description:'Review measured identities',status:'current',sources:[],canOpen:true,board:'gc-identify'}]}]})
 vi.mocked(gcReviewApi.load).mockResolvedValue(state as any)
 vi.mocked(apiClient.getAnalysisRun).mockResolvedValue({record:{recordId:'ANR-1',payload:{status:'succeeded',outputManifest:{artifactRefs:{peak_table:{artifactRecordId:'AOUT-PEAK'},signal_plus_baseline:{artifactRecordId:'AOUT-SIGNAL'}}}}}} as any)
 vi.mocked(apiClient.getRecord).mockImplementation(async id=>(id==='AOUT-PEAK'?peaks:signal) as any)
 vi.mocked(gcReviewApi.compile).mockResolvedValue({draftId:'DRAFT-1',revision:1,reviewHash:'review',canAccept:true,diagnostics:[],result:{analysisRunId:'ANR-2'}})
 vi.mocked(gcReviewApi.accept).mockResolvedValue({analysisRunId:'ANR-2'})
 vi.mocked(apiClient.executeAnalysisRun).mockResolvedValue({} as any)
})
afterEach(()=>{cleanup();vi.resetAllMocks()})
it('prepares a collection sample without a second standard journey, sample naming requirement or standard publication controls',async()=>{
 render(<GcIntegrationReview samplePreparation measurementId="MSR-1" onClose={vi.fn()} onUpdated={vi.fn()}/>)
 await screen.findByTestId('chromatogram-svg')
 expect(screen.getByText(/Sample peak names are optional/)).toBeVisible();expect(screen.queryByTestId('journey-map')).toBeNull();expect(screen.queryByTestId('gc-assignment-panel')).toBeNull();expect(screen.queryByRole('button',{name:/finish standard/})).toBeNull();expect(gcReviewApi.compile).not.toHaveBeenCalled();expect(apiClient.executeAnalysisRun).not.toHaveBeenCalled()
})
it('keeps an AI integration proposal readable beside the chromatogram without opening the full settings or offering a competing run action',async()=>{
 const prior={backend:'stdlib',timed_events:[{at_min:40,integration:'on',area_reject_pa_min:2}]},parameters={...prior,timed_events:[{at_min:40,integration:'on',area_reject_pa_min:0.5}]}
 const accept=vi.fn(),review=vi.fn(),execute=vi.fn()
 const {container}=render(<CreationFieldsProvider values={{'gc.parameters':parameters,'gc.selectedRunId':'ANR-1'}} change={vi.fn().mockResolvedValue(undefined)}><FormProposalProvider baseline={{'gc.parameters':prior}} active operation="integrate-gc" review={{label:'Accept',canAccept:true,busy:false,onAccept:accept,onReject:vi.fn()}}><GcIntegrationReview measurementId="MSR-1" controller={{actionId:'ACTION',changed:'proposal',review,execute}} onClose={vi.fn()} onUpdated={vi.fn()}/></FormProposalProvider></CreationFieldsProvider>)
 await screen.findByTestId('chromatogram-svg')
 const settings=container.querySelector<HTMLDetailsElement>('[data-journey-board="gc-integrate"]')!
 expect(settings.open).toBe(false)
 expect(screen.getByText('2 → 0.5')).toBeVisible()
 expect(screen.queryByRole('button',{name:/Re-integrate this standard/})).toBeNull()
 expect(execute).not.toHaveBeenCalled();expect(accept).not.toHaveBeenCalled()
 fireEvent.click(screen.getByRole('button',{name:'Edit settings'}));expect(settings.open).toBe(true);expect(execute).not.toHaveBeenCalled()
 fireEvent.click(screen.getByRole('button',{name:'Accept and re-integrate'}));expect(accept).toHaveBeenCalledOnce()
})
it('collects peak names and saves them all with the completion in ONE accepted draft',async()=>{
 render(<GcIntegrationReview entryId="ISEN-1" onClose={vi.fn()} onUpdated={vi.fn()}/> )
 await screen.findByTestId('chromatogram-svg')
 fireEvent.click(screen.getByRole('button',{name:'Select peak 1'}))
 fireEvent.click(screen.getByRole('button',{name:'Choose methyl hexanoate'}))
 // Collecting a name writes NOTHING: no draft, no accept.
 fireEvent.click(screen.getByRole('button',{name:'Add this name to the review'}))
 expect(gcReviewApi.compile).not.toHaveBeenCalled()
 expect(screen.getByText('Methyl hexanoate (not saved)')).toBeTruthy()
 fireEvent.change(screen.getByLabelText('Unassigned peaks explanation'),{target:{value:'Peak 2 is below the reporting threshold'}})
 fireEvent.click(screen.getByRole('button',{name:/Save names & finish standard/}))
 await waitFor(()=>expect(gcReviewApi.compile).toHaveBeenCalledTimes(1))
 const intent=vi.mocked(gcReviewApi.compile).mock.calls[0]![0] as Record<string,any>
 // ONE batch draft carries every name plus the completion — not one draft per peak.
 expect(intent).toMatchObject({operation:'identify-gc-standard',entryId:'ISEN-1',methodId:'GCM-1',analysisRunId:'ANR-1'})
 expect(intent.assignments).toHaveLength(1)
 expect(intent.assignments[0]).toMatchObject({peak:1,compoundRef:expect.objectContaining({id:'CHEBI:77322',label:'Methyl hexanoate'}),assignmentState:'provisional',rtWindowMin:0.15})
 expect(intent.complete).toEqual({unassignedReason:'Peak 2 is below the reporting threshold'})
 expect(gcReviewApi.accept).toHaveBeenCalledWith(expect.objectContaining({reviewHash:'review'}))
 expect(apiClient.executeAnalysisRun).not.toHaveBeenCalled()
})
it('keeps the manual peak-to-compound matching table, and its choices ride the one save',async()=>{
 const library={id:'restek-35077',name:'Restek 35077 Food Industry FAME Mix',gcLibrary:true,candidates:[{compoundId:'FAME-LOCAL:methyl-hexanoate-n6',name:'Methyl hexanoate',chain:'C6:0',fractionPercent:4},{compoundId:'FAME-LOCAL:methyl-octanoate-n8',name:'Methyl octanoate',chain:'C8:0',fractionPercent:4}],elutionOrderAssumption:'certificate-line-order',suggestedElutionOrder:['FAME-LOCAL:methyl-hexanoate-n6','FAME-LOCAL:methyl-octanoate-n8'],unavailable:[{label:'C4:0 Methyl butyrate',chain:'C4:0',reason:'solvent-interference'}]}
 render(<GcIntegrationReview entryId="ISEN-1" onClose={vi.fn()} onUpdated={vi.fn()} libraries={[library] as any} library={library as any} libraryId="restek-35077" unavailable={[{label:'C4:0 Methyl butyrate',reason:'solvent-interference'}]}/> )
 await screen.findByTestId('gc-assignment-panel')
 // The declared components are selectable per measured peak, in the review.
 expect(screen.getByText(/37 declared components|2 declared components/)).toBeTruthy()
 const identitySelects=screen.getAllByRole('combobox').filter(select=>Array.from((select as HTMLSelectElement).options).some(option=>option.value==='FAME-LOCAL:methyl-hexanoate-n6'))
 expect(identitySelects.length).toBeGreaterThan(0)
 fireEvent.change(identitySelects[0]!,{target:{value:'FAME-LOCAL:methyl-hexanoate-n6'}})
 const stateSelect=screen.getAllByRole('combobox').find(select=>Array.from((select as HTMLSelectElement).options).some(option=>option.value==='ambiguous'))!
 fireEvent.change(stateSelect,{target:{value:'ambiguous'}})
 expect(stateSelect).toHaveValue('ambiguous')
 // Matching writes only the in-memory draft…
 expect(gcReviewApi.compile).not.toHaveBeenCalled()
 // …and the single save carries every matched row.
 fireEvent.click(screen.getByRole('button',{name:/Save names & finish standard/}))
 await waitFor(()=>expect(gcReviewApi.compile).toHaveBeenCalledTimes(1))
 const intent=vi.mocked(gcReviewApi.compile).mock.calls[0]![0] as Record<string,any>
 expect(intent.assignments).toHaveLength(1)
 expect(intent.assignments[0].compoundRef).toMatchObject({id:'FAME-LOCAL:methyl-hexanoate-n6',label:'Methyl hexanoate'})
 expect(intent.assignments[0].assignmentState).toBe('provisional')
})

it('does not mix a previous integration’s names into the selected measured result',async()=>{
 vi.mocked(gcReviewApi.load).mockResolvedValue({...state,method:{...state.method,payload:{analysis:{compound_assignments:[{label:'Earlier assignment',compound_ref:{kind:'ontology',id:'CHEBI:77322',namespace:'CHEBI',label:'Earlier assignment'},expected_rt_min:10.25,rt_window_min:0.15,assignment_state:'provisional',provenance:{source_run_ref:{id:'ANR-other'},source_peak_label:'1'}}]}}},package:{...state.package,payload:{...state.package.payload,storageDeviceId:'source'}}} as never)
 render(<GcIntegrationReview entryId="ISEN-1" onClose={vi.fn()} onUpdated={vi.fn()}/>)
 await screen.findByTestId('chromatogram-svg')
 expect(screen.queryByTestId('gc-sample-comparison')).toBeNull()
 expect(await screen.findByRole('button',{name:'Identify peaks You are here'})).toHaveAttribute('aria-current','step')
 expect(gcReviewApi.compile).not.toHaveBeenCalled();expect(apiClient.executeAnalysisRun).not.toHaveBeenCalled()
})

it('carries the declared solvent exclusion and area reject into the integration',async()=>{
 vi.mocked(gcReviewApi.load).mockResolvedValue({...state,runs:[]} as any)
 const liveTrace={timeMin:[0,10,20],signalPa:[0,2,0],peaks:[],t0Min:0,tEndMin:20,solventExclusions:[{startMin:1.79,endMin:6.8}],areaRejectPaS:100}
 render(<GcIntegrationReview entryId="ISEN-1" onClose={vi.fn()} onUpdated={vi.fn()} liveTrace={liveTrace as any}/> )
 await screen.findByText(/Solvent exclusions carried into this integration/)
 fireEvent.click(screen.getByRole('button',{name:/Integrate trace — runs/}))
 await waitFor(()=>expect(gcReviewApi.compile).toHaveBeenCalledTimes(1))
 const intent=vi.mocked(gcReviewApi.compile).mock.calls[0]![0] as Record<string,any>
 // The board the scientist declared the solvent region on is the SAME board
 // that integrates: the exclusion must reach the engine, not just the preview.
 expect(intent.parameters.timed_events).toEqual([{at_min:1.79,integration:'off'},{at_min:6.8,integration:'on'}])
})

it('warns when no solvent region would reach the engine',async()=>{
 vi.mocked(gcReviewApi.load).mockResolvedValue({...state,runs:[]} as any)
 render(<GcIntegrationReview entryId="ISEN-1" onClose={vi.fn()} onUpdated={vi.fn()}/> )
 await screen.findByTestId('gc-no-solvent-carried')
})

it('integrates with the explicit reviewed settings and executes only the accepted analysis run',async()=>{
 vi.mocked(gcReviewApi.load).mockResolvedValue({...state,runs:[]} as any)
 render(<GcIntegrationReview entryId="ISEN-1" onClose={vi.fn()} onUpdated={vi.fn()}/> )
 fireEvent.click(await screen.findByRole('button',{name:/Integrate trace — runs/}))
 await waitFor(()=>expect(apiClient.executeAnalysisRun).toHaveBeenCalledWith('ANR-2'))
 expect(gcReviewApi.compile).toHaveBeenCalledWith({operation:'integrate-gc',entryId:'ISEN-1',parameters:{backend:'stdlib'}})
})
it('keeps a blocked draft visible without accepting or executing it',async()=>{
 vi.mocked(gcReviewApi.load).mockResolvedValue({...state,runs:[]} as any)
 vi.mocked(gcReviewApi.compile).mockResolvedValue({draftId:'DRAFT-1',revision:1,reviewHash:'blocked',canAccept:false,diagnostics:[{message:'Source hash changed'}],result:{}})
 render(<GcIntegrationReview entryId="ISEN-1" onClose={vi.fn()} onUpdated={vi.fn()}/> )
 fireEvent.click(await screen.findByRole('button',{name:/Integrate trace — runs/}))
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
 const commit=vi.fn(async()=>({methodRevisionId:'REV-new'})),review=vi.fn(async()=>{}),execute=vi.fn(async()=>{}),change=vi.fn(async()=>{}),compound={kind:'ontology',id:'CHEBI:77322',namespace:'CHEBI',label:'Methyl hexanoate'};
 render(<CreationFieldsProvider values={{'gc.parameters':{backend:'stdlib'},'gc.selectedRunId':'ANR-1','gc.selected':'0','gc.compound':compound,'gc.picking':false,'gc.windowMin':0.22,'gc.identityQuery':'Methyl hexanoate'}} change={change}><GcIntegrationReview measurementId="MSR-1" controller={{actionId:'gc-action',changed:'accepted-integration',review,execute,commit}} onClose={vi.fn()} onUpdated={vi.fn()}/></CreationFieldsProvider>);
 await screen.findByRole('heading',{name:'Peak 1 · 10.25 min'});expect(screen.getByRole('spinbutton')).toHaveValue(0.22);expect(screen.getByText('Methyl hexanoate · CHEBI:77322')).toBeVisible();expect(change).not.toHaveBeenCalled();expect(execute).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'Add this name to the review'}));
 // Collecting writes nothing and does not open a chat card.
 expect(review).not.toHaveBeenCalled();expect(gcReviewApi.compile).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:/Save names & finish standard/}));
 // The scientist's own save goes through the deterministic compiler directly —
 // not through a second review card in the chat.
 await waitFor(()=>expect(commit).toHaveBeenCalledWith(expect.objectContaining({operation:'identify-gc-standard',measurementId:'MSR-1',analysisRunId:'ANR-1',methodId:'GCM-1',assignments:[expect.objectContaining({peak:1,compoundRef:compound,rtWindowMin:0.22})]})));
 expect(review).not.toHaveBeenCalled();
 // The naming save IS accepted (that is the one save), but it never executes
 // an engine: naming is not integration.
 expect(gcReviewApi.accept).not.toHaveBeenCalled();
 expect(apiClient.executeAnalysisRun).not.toHaveBeenCalled();
})
it('compiles AND accepts the scientist-initiated integration in one gesture, without a chat card',async()=>{
 vi.mocked(gcReviewApi.load).mockResolvedValue({...state,runs:[]} as any);const commit=vi.fn(async()=>({analysisRunId:'ANR-2'})),review=vi.fn(async()=>{}),execute=vi.fn(async()=>{});
 render(<CreationFieldsProvider values={{'gc.parameters':{backend:'stdlib'},'gc.windowMin':0.15}} change={vi.fn(async()=>{})}><GcIntegrationReview measurementId="MSR-1" controller={{actionId:'gc-action',changed:'attached',review,execute,commit}} onClose={vi.fn()} onUpdated={vi.fn()}/></CreationFieldsProvider>);
 fireEvent.click(await screen.findByRole('button',{name:/Integrate this standard/}));
 await waitFor(()=>expect(commit).toHaveBeenCalledWith({operation:'integrate-gc',measurementId:'MSR-1',parameters:{backend:'stdlib'}}));
 // One gesture: compile → accept → run. No chat card, no second Run button.
 await waitFor(()=>expect(execute).toHaveBeenCalledWith('ANR-2'));
 expect(review).not.toHaveBeenCalled();expect(gcReviewApi.compile).not.toHaveBeenCalled();expect(apiClient.executeAnalysisRun).not.toHaveBeenCalled();
})

it('projects proposed names into the native table, keeps edits possible and prevents a parallel save or integration',async()=>{
 const change=vi.fn().mockResolvedValue(undefined),fields={'gc.selectedRunId':'ANR-1','gc.parameters':{backend:'stdlib'},'gc.draftNames':{'1':{peak:1,compoundRef:{kind:'ontology',id:'CHEBI:77322',namespace:'CHEBI',label:'Methyl hexanoate'},state:'suggested',rtWindowMin:0.15}}};
 const library={id:'fixture',name:'Reference table',gcLibrary:true,candidates:[{compoundId:'CHEBI:77322',name:'Methyl hexanoate'},{compoundId:'CHEBI:2',name:'Another identity'}]};
 const controller={actionId:'ACTION',changed:'proposal',review:vi.fn(),execute:vi.fn(),commit:vi.fn()};
 render(<CreationFieldsProvider values={fields} change={change}><FormProposalProvider baseline={{'gc.draftNames':{}}} active operation="identify-gc-standard"><GcIntegrationReview entryId="ISEN-1" onClose={vi.fn()} onUpdated={vi.fn()} controller={controller} library={library as any} libraries={[library] as any}/></FormProposalProvider></CreationFieldsProvider>);
 await screen.findByTestId('gc-assignment-panel');expect(screen.getAllByText('Proposed · not saved').length).toBeGreaterThan(0);
 const select=screen.getAllByRole('combobox').find(element=>(element as HTMLSelectElement).value==='CHEBI:77322')!;
 expect(select).not.toBeDisabled();fireEvent.change(select,{target:{value:'CHEBI:2'}});
 await waitFor(()=>expect(change).toHaveBeenCalledWith('gc.draftNames',expect.objectContaining({'1':expect.objectContaining({compoundRef:expect.objectContaining({id:'CHEBI:2'})})})));
 expect(screen.getByRole('button',{name:/Save names & finish standard/})).toBeDisabled();
 expect(screen.queryByRole('button',{name:/Re-integrate this standard/})).toBeNull();
 expect(controller.commit).not.toHaveBeenCalled();expect(controller.execute).not.toHaveBeenCalled();expect(gcReviewApi.accept).not.toHaveBeenCalled();
});

it('does not project a proposed name onto a different integration with the same peak number',async()=>{
 const fields={'gc.selectedRunId':'ANR-1','gc.parameters':{backend:'stdlib'},'gc.draftNames':{'1':{peak:1,sourceRunId:'ANR-OTHER',compoundRef:{kind:'ontology',id:'CHEBI:77322',namespace:'CHEBI',label:'Other integration proposal'},state:'suggested',rtWindowMin:.15}}};
 render(<CreationFieldsProvider values={fields} change={vi.fn().mockResolvedValue(undefined)}><GcIntegrationReview entryId="ISEN-1" onClose={vi.fn()} onUpdated={vi.fn()} controller={{actionId:'ACTION',changed:'different-source',review:vi.fn(),execute:vi.fn()}}/></CreationFieldsProvider>);
 await screen.findByTestId('gc-assignment-panel');expect(screen.queryByText('Other integration proposal')).not.toBeInTheDocument();
});

it('displays the formatted assignment label in the selected identity option and preserves it when saving',async()=>{
 const label='C6:0 caproate',id='FAME-LOCAL:methyl-caproate-n6',commit=vi.fn().mockResolvedValue(null);
 const library={id:'fixture',name:'Reference table',candidates:[{compoundId:id,name:'Methyl caproate — C6:0'},{compoundId:'FAME-LOCAL:methyl-oleate-n18',name:'Methyl oleate — C18:1 (c9)'}]};
 const fields={'gc.selectedRunId':'ANR-1','gc.parameters':{backend:'stdlib'},'gc.draftNames':{'1':{peak:1,sourceRunId:'ANR-1',compoundRef:{kind:'ontology',id,namespace:'FAME-LOCAL',label},state:'suggested',rtWindowMin:.15}}};
 render(<CreationFieldsProvider values={fields} change={vi.fn().mockResolvedValue(undefined)}><GcIntegrationReview entryId="ISEN-1" onClose={vi.fn()} onUpdated={vi.fn()} controller={{actionId:'ACTION',changed:'formatted',review:vi.fn(),execute:vi.fn(),commit}} library={library as any} libraries={[library] as any}/></CreationFieldsProvider>);
 await screen.findByTestId('gc-assignment-panel');
 const select=screen.getAllByRole('combobox').find(element=>(element as HTMLSelectElement).value===id) as HTMLSelectElement;
 expect(select.selectedOptions[0]!.textContent).toBe(label);
 expect(Array.from(select.options).find(option=>option.value==='FAME-LOCAL:methyl-oleate-n18')!.textContent).toBe('Methyl oleate — C18:1 (c9)');
 fireEvent.click(screen.getByRole('button',{name:'Save name changes'}));
 await waitFor(()=>expect(commit).toHaveBeenCalledOnce());
 expect(commit.mock.calls[0]![0]).toMatchObject({assignments:[{compoundRef:{id,label}}]});
});

it('clears an unsaved AI naming proposal into explicit measured unassignments without accepting it',async()=>{
 const change=vi.fn().mockResolvedValue(undefined),fields={'gc.selectedRunId':'ANR-1','gc.parameters':{backend:'stdlib'},'gc.draftNames':{'1':{peak:1,sourceRunId:'ANR-1',compoundRef:{kind:'ontology',id:'CHEBI:77322',namespace:'CHEBI',label:'Methyl hexanoate'},state:'suggested',rtWindowMin:.15}}};
 render(<CreationFieldsProvider values={fields} change={change}><FormProposalProvider baseline={{'gc.draftNames':{}}} active operation="identify-gc-standard"><GcIntegrationReview entryId="ISEN-1" onClose={vi.fn()} onUpdated={vi.fn()} controller={{actionId:'ACTION',changed:'proposal',review:vi.fn(),execute:vi.fn()}}/></FormProposalProvider></CreationFieldsProvider>);
 fireEvent.click(await screen.findByRole('button',{name:'Clear all assignments'}));
 await waitFor(()=>expect(change).toHaveBeenCalledWith('gc.clearedNames',{'1':true}));
 expect(change).toHaveBeenCalledWith('gc.draftNames',{});expect(gcReviewApi.accept).not.toHaveBeenCalled();
});

it('clears saved and draft assignments together, then saves only the selected integration without finishing or running it',async()=>{
 const assignment={label:'C6:0 caproate',compound_ref:{kind:'ontology',id:'CHEBI:77322',namespace:'CHEBI',label:'C6:0 caproate'},expected_rt_min:10.25,rt_window_min:.15,assignment_state:'provisional',provenance:{source_run_ref:{id:'ANR-1'},source_peak_label:'1'}};
 vi.mocked(gcReviewApi.load).mockResolvedValue({...state,method:{...state.method,payload:{analysis:{compound_assignments:[assignment]}}}} as any);
 const library={id:'fixture',name:'Test library',candidates:[{compoundId:'CHEBI:77322',name:'Methyl hexanoate'}]};
 render(<GcIntegrationReview entryId="ISEN-1" onClose={vi.fn()} onUpdated={vi.fn()} library={library as any} libraries={[library] as any}/>);
 const clear=await screen.findByRole('button',{name:'Clear all assignments'});
 expect(clear).not.toBeDisabled();
 fireEvent.click(screen.getByRole('button',{name:'Select peak 1'}));
 fireEvent.click(screen.getByRole('button',{name:'Choose methyl hexanoate'}));
 fireEvent.click(screen.getByRole('button',{name:'Add this name to the review'}));
 fireEvent.click(clear);
 expect(screen.getByRole('button',{name:'Clear all assignments'})).toBeDisabled();
 expect(screen.queryByText('Methyl hexanoate (not saved)')).toBeNull();
 expect(gcReviewApi.compile).not.toHaveBeenCalled();expect(gcReviewApi.accept).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'Save name changes'}));
 await waitFor(()=>expect(gcReviewApi.compile).toHaveBeenCalledOnce());
 const intent=vi.mocked(gcReviewApi.compile).mock.calls[0]![0] as any;
 expect(intent).toMatchObject({operation:'identify-gc-standard',analysisRunId:'ANR-1',unassignedPeaks:[1]});
 expect(intent).not.toHaveProperty('assignments');expect(intent).not.toHaveProperty('complete');
 expect(apiClient.executeAnalysisRun).not.toHaveBeenCalled();
});

it('finishes an explicitly authorized controller integration when accepted-state hydration replaces the board',async()=>{
 let accepted!:(receipt:Record<string,unknown>)=>void;const commit=vi.fn(()=>new Promise<Record<string,unknown>>(resolve=>{accepted=resolve})),execute=vi.fn().mockResolvedValue(undefined);
 const rendered=render(<GcIntegrationReview measurementId="MSR-1" controller={{actionId:'ACTION',changed:'before',review:vi.fn(),commit,execute}} onClose={vi.fn()} onUpdated={vi.fn()}/>);
 await screen.findByTestId('chromatogram-svg');fireEvent.click(screen.getByRole('button',{name:'Re-integrate this standard — runs the peak integrator'}));await waitFor(()=>expect(commit).toHaveBeenCalledOnce());rendered.unmount();accepted({analysisRunId:'ANR-reviewed'});await waitFor(()=>expect(execute).toHaveBeenCalledOnce());expect(execute).toHaveBeenCalledWith('ANR-reviewed');expect(apiClient.executeAnalysisRun).not.toHaveBeenCalled();
});

it('keeps scientific controls disabled when accepted-state hydration finishes before the explicit integration',async()=>{
 let accepted!:(receipt:Record<string,unknown>)=>void;const commit=vi.fn(()=>new Promise<Record<string,unknown>>(resolve=>{accepted=resolve})),execute=vi.fn().mockResolvedValue(undefined),props={measurementId:'MSR-1',onClose:vi.fn(),onUpdated:vi.fn()},controller={actionId:'ACTION',changed:'initial',review:vi.fn(),commit,execute};
 const rendered=render(<GcIntegrationReview {...props} controller={controller}/>);await screen.findByTestId('chromatogram-svg');fireEvent.click(screen.getByRole('button',{name:'Re-integrate this standard — runs the peak integrator'}));await waitFor(()=>expect(commit).toHaveBeenCalledOnce());
 rendered.rerender(<GcIntegrationReview {...props} controller={{...controller,changed:'accepted-settings'}}/>);await waitFor(()=>expect(gcReviewApi.load).toHaveBeenCalledTimes(2));expect(screen.getByRole('button',{name:'Re-integrate this standard — runs the peak integrator'})).toBeDisabled();accepted({analysisRunId:'ANR-reviewed'});await waitFor(()=>expect(execute).toHaveBeenCalledOnce());
});
