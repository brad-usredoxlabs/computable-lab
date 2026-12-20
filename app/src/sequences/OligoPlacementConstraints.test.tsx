import {afterEach,describe,it,expect,vi} from 'vitest'
import {cleanup,render,screen} from '@testing-library/react'
import {OligoComparison,OligoOverlayRows,OligoPlacementSemantics} from './OligoComparison'
const mock=vi.hoisted(()=>({sequenceApi:vi.fn(),draftApi:vi.fn()}))
vi.mock('./api',()=>({...mock,recordRef:(id:string,type='sequence')=>({kind:'record',type,id})}))
afterEach(()=>{cleanup();sessionStorage.clear();vi.clearAllMocks()})
const policy={version:1,alphabet:'iupac_dna',ambiguity:'template-subset-of-query',forbidInternalQueryGaps:true,forbidUnmappedQueryBases:true,scores:{exact:2,compatible:0,mismatch:-3,referenceGap:-4,queryGap:-4,unmapped:-4}}
// The semantics fixture mirrors the authored YAML; the surface must render the
// server-declared contract, never hardcoded prose policy.
const semantics={known:true,operation:'oligo-placement',engine:{id:'mafft',role:'fixed-backbone fragment placement',arguments:['--auto','--keeplength','--mapout']},semantics:{placement:'Primer and probe placement is a fixed-backbone fragment operation, not a de novo multiple sequence alignment.',mapout:'--mapout retains one entry per original query base.',hardConstraints:{forbidInternalQueryGaps:'When active, a placement that leaves a reference-bearing fixed alignment column unused between the fragment\u2019s first and last mapped columns violates this constraint.'}},inspection:{tool:'inspect_oligo_placement',sections:['settings','sources','placements'],effect:'read-only'},nonClaims:['Computational placement and scores do not establish experimental binding, amplification or assay suitability.','Constraint verification reads the saved artifact; it does not rerun the engine and cannot repair a placement.']}
const orientation=(overrides:Record<string,unknown>={})=>({orientation:'as-supplied',residues:'ACGTAC',aligned:'AC-GTC',unmappedBases:1,perReference:[{referenceId:'SEQ-ref',baseMap:[{oligoPosition:1,alignmentColumn:1,state:'exact'},{oligoPosition:2,alignmentColumn:2,state:'exact'},{oligoPosition:3,alignmentColumn:4,state:'mismatch'},{oligoPosition:4,alignmentColumn:5,state:'reference-gap'},{oligoPosition:5,alignmentColumn:null,state:'unmapped'},{oligoPosition:6,alignmentColumn:6,state:'exact'}],queryGapColumns:[3],score:-2,mappedBases:5}],...overrides})
const comparison={sourceAlignmentId:'ANR-base',policy,backbone:[{sequenceId:'SEQ-ref',revisionId:'REV-ref',aligned:'AC-GTC'}],oligos:[{recordId:'OLIGO-gap',label:'Gapped probe',role:'probe',residues:'ACGTAC',preferredOrientation:'as-supplied',perReference:[{referenceId:'SEQ-ref',preferredOrientation:'as-supplied'}],orientations:[orientation(),orientation({orientation:'reverse-complement',residues:'GTACGT'})]}]}
const constraints=[{recordId:'OLIGO-gap',label:'Gapped probe',role:'probe',status:'fail',orientations:[{orientation:'as-supplied',status:'fail',violations:[{constraint:'internal-query-gap',orientation:'as-supplied',referenceId:null,columns:[3],positions:[]},{constraint:'unmapped-base',orientation:'as-supplied',referenceId:'SEQ-ref',columns:[],positions:[{oligoPosition:5,base:'A'}]}]},{orientation:'reverse-complement',status:'fail',violations:[{constraint:'internal-query-gap',orientation:'reverse-complement',referenceId:null,columns:[3],positions:[]}]}]}]
const passingConstraints=[{recordId:'OLIGO-gap',label:'Gapped probe',role:'probe',status:'pass',orientations:[{orientation:'as-supplied',status:'pass',violations:[]},{orientation:'reverse-complement',status:'pass',violations:[]}]}]
const options={config:{roles:['primer','probe'],defaultRole:'primer',maxOligos:100,policy},semantics,candidates:[],comparisons:[],warnings:[]}
const props=()=>({studyId:'STU-test',alignmentRunId:'ANR-base',endpoints:[{recordId:'EP-mafft',payload:{label:'MAFFT',version:'7.526'}}],referenceLabels:{'SEQ-ref':'Reference one'},onSaved:vi.fn(),onContext:vi.fn(),onResult:vi.fn()})
describe('oligo placement hard constraints and engine semantics',()=>{
 it('marks a violating placement visibly inadmissible with concrete gap and unmapped evidence',()=>{
  render(<OligoOverlayRows comparison={{...comparison,constraints}} referenceId="SEQ-ref"/>)
  const alerts=screen.getAllByRole('alert')
  expect(alerts.length).toBeGreaterThan(0)
  expect(alerts[0]!.textContent).toContain('Inadmissible')
  expect(alerts[0]!.textContent).toContain('internal query gap in alignment column 3')
  expect(alerts[0]!.textContent).toContain('unmapped original base at oligo position 5 (A)')
  expect(document.querySelector('[data-constraint="inadmissible"]')).toBeTruthy()
 })
 it('keeps a satisfying placement free of any inadmissible marker',()=>{
  render(<OligoOverlayRows comparison={{...comparison,constraints:passingConstraints}} referenceId="SEQ-ref"/>)
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.queryByText(/Inadmissible/)).toBeNull()
  expect(screen.getAllByText(/original bases outside fixed alignment columns/).length).toBeGreaterThan(0)
 })
 it('reports unknown constraint status when no scored placement evidence exists',()=>{
  render(<OligoOverlayRows comparison={{...comparison,constraints:[{recordId:'OLIGO-gap',status:'unknown',orientations:[]}]}} referenceId="SEQ-ref"/>)
  expect(screen.queryByRole('alert')).toBeNull()
 })
 it('renders the server-declared semantics contract, not hardcoded prose',async()=>{
  render(<OligoPlacementSemantics semantics={semantics}/>)
  expect(await screen.findByText(/fixed-backbone fragment operation, not a de novo multiple sequence alignment/)).toBeTruthy()
  expect(screen.getByTestId('oligo-placement-semantics').textContent).toContain('Computational placement and scores do not establish experimental binding, amplification or assay suitability.')
  expect(screen.getByTestId('oligo-placement-semantics').textContent).toContain('Constraint verification reads the saved artifact; it does not rerun the engine and cannot repair a placement.')
 })
 it('shows the constraint verdict and non-claims on the saved results surface',async()=>{
  mock.sequenceApi.mockImplementation(async(path:string)=>path.includes('/options?')?options:{recordId:'ANR-comp',alignmentRunId:'ANR-base',studyId:'STU-test',status:'succeeded',review:{alignmentRunId:'ANR-base',studyId:'STU-test',oligos:[],policy},comparison:{...comparison,constraints},constraints})
  render(<OligoComparison {...props()} comparisonId="ANR-comp"/>)
  await screen.findByText(/Saved comparison/)
  const verdict=await screen.findByTestId('oligo-constraint-OLIGO-gap')
  expect(verdict.textContent).toContain('Inadmissible')
  expect(verdict.textContent).toContain('internal query gap in alignment column 3')
  expect(verdict.closest('article')?.getAttribute('data-constraint-status')).toBe('fail')
  const explanations=screen.getAllByTestId('oligo-placement-semantics')
  expect(explanations.length).toBeGreaterThan(0)
  expect(explanations[0]!.textContent).toContain('not a de novo multiple sequence alignment')
  expect(mock.draftApi).not.toHaveBeenCalled()
 })
 it('offers no silent relaxation: a violating saved comparison never hides the Run boundary',async()=>{
  mock.sequenceApi.mockImplementation(async(path:string)=>path.includes('/options?')?options:{recordId:'ANR-comp',alignmentRunId:'ANR-base',studyId:'STU-test',status:'succeeded',review:{alignmentRunId:'ANR-base',studyId:'STU-test',oligos:[],policy},comparison:{...comparison,constraints},constraints})
  render(<OligoComparison {...props()} comparisonId="ANR-comp"/>)
  await screen.findByText(/Saved comparison/)
  // The violating verdict is visible and no enabled execution gesture rides on it;
  // running anything remains a separate explicit selection.
  expect(screen.getAllByRole('alert').length).toBeGreaterThan(0)
  expect(screen.queryAllByRole('button',{name:/Run comparison|Accept/}).every(button=>(button as HTMLButtonElement).disabled)).toBe(true)
  expect(screen.getAllByText(/experimental binding/).length).toBeGreaterThan(0)
  expect(mock.draftApi).not.toHaveBeenCalled()
 })
})