import {afterEach,describe,it,expect,vi} from 'vitest'
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {OligoComparison,OligoOverlayRows} from './OligoComparison'
const mock=vi.hoisted(()=>({sequenceApi:vi.fn(),draftApi:vi.fn()}))
vi.mock('./api',()=>({...mock,recordRef:(id:string,type='sequence')=>({kind:'record',type,id})}))
const policy={version:1,alphabet:'iupac_dna',ambiguity:'template-subset-of-query',scores:{exact:2,compatible:0,mismatch:-3,referenceGap:-4,queryGap:-4,unmapped:-4}}
const candidate={recordId:'OLIGO-one',kind:'oligo-spec',label:'Lab probe',residues:'ACGTAC',length:6,modifications:[{position:'5-prime',label:'FAM',role:'reporter'}]}
const options={config:{roles:['primer','probe'],defaultRole:'primer',maxOligos:100,policy},candidates:[candidate],comparisons:[],warnings:[]}
const review={alignmentRunId:'ANR-base',studyId:'STU-test',oligos:[{...candidate,role:'probe',revisionRef:{id:'REV-oligo'}}],policy}
afterEach(()=>{cleanup();sessionStorage.clear();vi.clearAllMocks()})
const props=()=>({studyId:'STU-test',alignmentRunId:'ANR-base',endpoints:[{recordId:'EP-mafft',payload:{label:'MAFFT',version:'7.526'}}],referenceLabels:{'SEQ-ref':'Reference one'},onSaved:vi.fn(),onContext:vi.fn(),onResult:vi.fn()})
describe('reviewed primer and probe comparison',()=>{
 it('shows native selected bases and roles, and waits for acceptance before saving or executing',async()=>{
  mock.sequenceApi.mockResolvedValue(options)
  mock.draftApi.mockImplementation(async(path:string,body:any)=>path==='/compile'?{draftId:'DRAFT-one',revision:1,reviewHash:'hash',canAccept:true,projection:body.intent,writes:[],diagnostics:[],result:{review}}:{accepted:true,recordId:'ANR-comparison'})
  const handle={current:null as any};render(<OligoComparison {...props()} ref={handle}/>);await screen.findByLabelText('Compare Lab probe (oligo specification)')
  act(()=>handle.current.propose({operation:'prepare_oligo_placement',label:'Proposed comparison',alignmentRef:{id:'ANR-base'},endpointRef:{id:'EP-mafft'},oligos:[{ref:{id:candidate.recordId},role:'probe'}]}))
  fireEvent.change(screen.getByLabelText('Role for Lab probe (oligo specification)'),{target:{value:'probe'}})
  await screen.findByRole('button',{name:'Run comparison'})
  expect(screen.getByText('ACGTAC')).toBeTruthy();expect(screen.getAllByText(/FAM/).length).toBeGreaterThan(0)
  expect(mock.draftApi.mock.calls.some(call=>call[0]==='/accept')).toBe(false)
  expect(mock.sequenceApi.mock.calls.every(call=>call[1]===undefined)).toBe(true)
 });
 it('runs a scientist selection with one gesture through native compile, accept and execution',async()=>{
  const order:string[]=[]
  mock.sequenceApi.mockImplementation(async(path:string,body:any)=>{
   if(body){order.push('execute');return {status:'succeeded'}}
   return path.includes('/options?')?options:{recordId:'ANR-comparison',alignmentRunId:'ANR-base',studyId:'STU-test',status:'succeeded',review,comparison:{sourceAlignmentId:'ANR-base',policy,backbone:[],oligos:[]}}
  })
  mock.draftApi.mockImplementation(async(path:string,body:any)=>{order.push(path);return path==='/compile'?{draftId:'DRAFT-one',revision:1,reviewHash:'hash',canAccept:true,projection:body.intent,writes:[],diagnostics:[],result:{review}}:{accepted:true,recordId:'ANR-comparison'}})
  render(<OligoComparison {...props()}/>);fireEvent.click(await screen.findByLabelText('Compare Lab probe (oligo specification)'))
  expect(mock.draftApi).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button',{name:'Run comparison'}))
  await waitFor(()=>expect(order).toEqual(['/compile','/accept','execute']))
  expect(screen.queryByRole('button',{name:'Review comparison'})).toBeNull()
 });
 it('restores a saved comparison without executing, retaining the original alignment identity',async()=>{
  mock.sequenceApi.mockImplementation(async(path:string)=>path.includes('/options?')?options:{recordId:'ANR-comp',alignmentRunId:'ANR-base',studyId:'STU-test',status:'succeeded',review,comparison:{sourceAlignmentId:'ANR-base',policy,backbone:[],oligos:[]}})
  const passed=props();render(<OligoComparison {...passed} comparisonId="ANR-comp"/>)
  await screen.findByText(/Saved comparison/)
  expect(mock.draftApi).not.toHaveBeenCalled();expect(mock.sequenceApi.mock.calls.every(call=>call[1]===undefined)).toBe(true)
  await waitFor(()=>expect(passed.onResult).toHaveBeenCalled())
 });
 it('ignores old local drafts and offers no Run action while inspecting saved evidence',async()=>{
  sessionStorage.setItem('cl.oligo-review:ANR-base',JSON.stringify({adapter:'oligo-placement',compiled:{draftId:'OLD',revision:1,reviewHash:'old',canAccept:true,projection:{},writes:[],diagnostics:[]},intent:{operation:'prepare_oligo_placement'}}))
  mock.sequenceApi.mockImplementation(async(path:string)=>path.includes('/options?')?options:{recordId:'ANR-comp',alignmentRunId:'ANR-base',studyId:'STU-test',status:'queued',review,comparison:null})
  render(<OligoComparison {...props()} comparisonId="ANR-comp" readOnly/>)
  await screen.findByText('Saved comparison · queued')
  expect(screen.queryByRole('button',{name:/Run|Accept|Review comparison/})).toBeNull();expect(mock.draftApi).not.toHaveBeenCalled();expect(mock.sequenceApi.mock.calls.every(call=>call[1]===undefined)).toBe(true)
 });
 it('rejects a comparison from a different backbone',async()=>{
  mock.sequenceApi.mockImplementation(async(path:string)=>path.includes('/options?')?options:{recordId:'ANR-comp',alignmentRunId:'ANR-elsewhere',studyId:'STU-test',status:'succeeded',review,comparison:null})
  render(<OligoComparison {...props()} comparisonId="ANR-comp"/>)
  expect(await screen.findByRole('alert')).toHaveTextContent(/different reference alignment/i)
 });
 it('colors original query bases against fixed alignment columns and preserves gap characters',()=>{
  render(<OligoOverlayRows comparison={{oligos:[{recordId:'OLIGO-one',label:'Probe',role:'probe',orientations:[{orientation:'as-supplied',aligned:'AC-G',unmappedBases:1,perReference:[{referenceId:'SEQ-ref',baseMap:[{alignmentColumn:1,state:'exact'},{alignmentColumn:2,state:'mismatch'},{alignmentColumn:4,state:'reference-gap'}],queryGapColumns:[3]}]}]}]}} referenceId="SEQ-ref"/>)
  expect(screen.getByText('As supplied')).toBeTruthy()
  expect(document.querySelector('pre')?.textContent).toBe('AC-G')
  expect(document.querySelector('[data-state="mismatch"]')?.textContent).toBe('C')
 });
 it('renders long fixed-column gap stretches without thousands of browser elements',()=>{
  const aligned='AC'+'-'.repeat(5000)
  render(<OligoOverlayRows comparison={{oligos:[{recordId:'o',label:'Short primer',role:'primer',orientations:[{orientation:'as-supplied',aligned,unmappedBases:0,perReference:[{referenceId:'ref',baseMap:[{alignmentColumn:1,state:'exact'},{alignmentColumn:2,state:'mismatch'}],queryGapColumns:[]}]}]}]}} referenceId="ref"/>)
  expect(document.querySelector('pre')?.textContent).toBe(aligned)
  expect(document.querySelectorAll('pre span').length).toBeLessThan(10)
 });
})
