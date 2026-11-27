import {useState} from 'react'
import {beforeEach,expect,it,vi} from 'vitest'
import {act,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {GcComparisonMatrix,type MatrixDraft} from './GcComparisonMatrix'
const api=vi.hoisted(()=>({request:vi.fn()}))
vi.mock('../../shared/api/client',()=>api)
const collectionRef={id:'GCCOL-TEST',revisionRef:{id:'REV-COLLECTION'}},evidenceHash='a'.repeat(64)
const match={sampleId:'sample-a',standardPeak:1,samplePeak:1}
function inspection(){return {collectionRef,evidenceHash,matrixDiagnostic:'',selectedPeaks:[1],matches:[match],compounds:[{standardPeak:1,label:'C6:0 caproate',rtMin:1,rtWindowMin:.05,supported:true,diagnostic:''}],samples:[{id:'sample-a',label:'Sample A',state:'ready',diagnostic:'',rows:[{peak:1,rt_min:1,area_pa_min:20},{peak:2,rt_min:2,area_pa_min:10}]}],policy:{defaultMetric:'selected_area_percent',interpretation:'Selected sample areas; not concentration.',metrics:[{id:'selected_area_percent',label:'Percent of selected compound areas',unit:'%',definition:'Compound area / selected areas in the same sample × 100.'},{id:'area_pa_min',label:'Integrated area',unit:'pA·min',definition:'Measured integrated area.'}]},saved:null,matrix:{columns:[{id:'standard-reference',label:'Standard (reference)',role:'standard-reference',denominator:10,diagnostic:''},{id:'sample-a',label:'Sample A',role:'sample',denominator:20,diagnostic:''}],rows:[{standardPeak:1,label:'C6:0 caproate',cells:{'standard-reference':{peak:1,state:'matched',diagnostic:'',selected_area_percent:100,area_pa_min:10,rt_min:1,height_pa:10,area_percent:33.333},'sample-a':{peak:1,state:'matched',diagnostic:'',selected_area_percent:100,area_pa_min:20,rt_min:1,height_pa:20,area_percent:66.667}}}]}}}
beforeEach(()=>{vi.clearAllMocks();api.request.mockImplementation(async()=>inspection())})
function setup(overrides:Record<string,any>={}){
 const onReview=vi.fn().mockResolvedValue(undefined),onDraft=vi.fn(),onMetric=vi.fn(),onSelect=vi.fn()
 function Harness(){
  const [draft,setDraft]=useState<MatrixDraft|null>(overrides.draft??null),[metric,setMetric]=useState('selected_area_percent'),[showStandard,setStandard]=useState(false)
  return <GcComparisonMatrix runId="RUN-TEST" collectionRef={collectionRef} comparisonRef={null} comparisons={[]} draft={draft} metric={metric} showStandard={showStandard} disabled={false} onDraft={value=>{setDraft(value);onDraft(value)}} onMetric={value=>{setMetric(value);onMetric(value)}} onSelect={onSelect} onShowStandard={setStandard} onReview={onReview} {...overrides}/>
 }
 const rendered=render(<Harness/>);return {onReview,onDraft,onMetric,onSelect,...rendered}
}
it('loads accepted peak tables read-only, shows structural labels, and switches metrics and reference visibility without computation or acceptance',async()=>{
 const p=setup();await screen.findByRole('table');expect(p.onReview).not.toHaveBeenCalled();expect(p.onDraft).not.toHaveBeenCalled();expect(screen.getByRole('cell',{name:'C6:0 caproate, Sample A: 100.000 %'})).toBeInTheDocument();expect(screen.queryByRole('columnheader',{name:'Standard (reference)'})).not.toBeInTheDocument()
 const count=api.request.mock.calls.length;fireEvent.click(screen.getByLabelText('Show standard reference column'));expect(screen.getByRole('cell',{name:'C6:0 caproate, Standard (reference): 100.000 %'})).toBeInTheDocument()
 fireEvent.change(screen.getByLabelText('GC comparison field'),{target:{value:'area_pa_min'}});expect(screen.getByRole('cell',{name:'C6:0 caproate, Sample A: 20.000 pA·min'})).toBeInTheDocument();expect(api.request).toHaveBeenCalledTimes(count);expect(p.onReview).not.toHaveBeenCalled()
})
it('passes reviewed choices and the observed source hash through the native review action',async()=>{
 const p=setup();await screen.findByRole('table');fireEvent.change(screen.getByLabelText('GC comparison review notes'),{target:{value:'One selected compound; provisional identity.'}});await screen.findByRole('table');await waitFor(()=>expect(screen.getByRole('button',{name:'Review comparison'})).toBeEnabled());await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Review comparison'}))});expect(p.onReview).toHaveBeenCalledWith(expect.objectContaining({operation:'save-gc-comparison',collectionRef,evidenceHash,selectedPeaks:[1],matches:[match],notes:'One selected compound; provisional identity.'}))
})
it('keeps unresolved percentages blank and preserves the peak editor while an RT override is corrected',async()=>{
 api.request.mockImplementation(async(_path,options)=>{
  const input=JSON.parse(options.body),data=inspection()
  if(input.matches?.[0]?.samplePeak===2){data.matches=input.matches;data.matrixDiagnostic='A match outside the standard RT window needs an explicit override reason.';data.matrix=null as any}
  return data
 })
 const p=setup();await screen.findByRole('table');fireEvent.change(screen.getByLabelText('Sample A: peak for C6:0 caproate'),{target:{value:'2'}});await screen.findByText(/outside the standard RT window/);const reason=screen.getByLabelText('Sample A: RT override for C6:0 caproate');fireEvent.change(reason,{target:{value:'Reviewed shift'}});expect(p.onDraft).toHaveBeenLastCalledWith(expect.objectContaining({matches:[{...match,samplePeak:2,reason:'Reviewed shift'}]}));expect(screen.getByRole('button',{name:'Review comparison'})).toBeDisabled()
})
it('refuses stale evidence',async()=>{
 const draft={title:'Changed source',notes:'Review notes',evidenceHash:'b'.repeat(64),selectedPeaks:[1],matches:[match]},p=setup({draft});await screen.findByText(/inspected source evidence changed/i);expect(screen.getByRole('button',{name:'Review comparison'})).toBeDisabled();expect(p.onReview).not.toHaveBeenCalled();p.unmount()
})
it('shows an unresolved denominator as blank rather than zero',async()=>{
 api.request.mockImplementation(async()=>{const data=inspection();data.matrix.columns[1]!.denominator=null as any;data.matrix.rows[0]!.cells['sample-a']!.selected_area_percent=null as any;return data})
 setup();await screen.findByRole('table');expect(screen.getByRole('cell',{name:'C6:0 caproate, Sample A: unresolved'})).toHaveTextContent('—');expect(screen.queryByRole('cell',{name:'C6:0 caproate, Sample A: 0.000 %'})).not.toBeInTheDocument()
})
it('ignores a pending inspection response after unmount without saving a draft',async()=>{
 let resolve!:(value:unknown)=>void;api.request.mockReturnValue(new Promise(r=>{resolve=r}));const p=setup();await waitFor(()=>expect(api.request).toHaveBeenCalled());p.unmount();await act(async()=>resolve(inspection()));expect(p.onDraft).not.toHaveBeenCalled();expect(p.onReview).not.toHaveBeenCalled()
})

it('offers a co-eluting group as one selectable row and preserves group-level peak review',async()=>{
 api.request.mockImplementation(async()=>{const data=inspection() as any,group={id:'GRP-AB',basis:'declared-fraction',members:[{compound_ref:{id:'TEST:A',label:'Compound A'},declared_fraction:.6},{compound_ref:{id:'TEST:B',label:'Compound B'},declared_fraction:.4}]};data.compounds[0].group=group;data.matrix.rows[0].group=group;return data});
 const p=setup();await screen.findByRole('table');expect(screen.getByRole('checkbox',{name:/co-eluting group \(combined area\)/})).toBeChecked();expect(screen.getByLabelText('Sample A: peak for C6:0 caproate')).toBeEnabled();
 expect(screen.getByText(/Standard basis: declared-fraction/)).toHaveTextContent('member amounts are not determined');expect(screen.getByText(/Standard basis: declared-fraction/)).toHaveTextContent('Compound A (standard declared fraction 0.6)');
 expect(screen.getAllByRole('row')).toHaveLength(2);expect(screen.getByRole('rowheader')).toHaveTextContent('Co-eluting group');
 fireEvent.change(screen.getByLabelText('Sample A: peak for C6:0 caproate'),{target:{value:''}});expect(p.onDraft).toHaveBeenLastCalledWith(expect.objectContaining({selectedPeaks:[1],matches:[{...match,samplePeak:null}]}));
});
