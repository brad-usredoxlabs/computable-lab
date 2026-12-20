import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest'
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {MemoryRouter} from 'react-router-dom'
const mocks=vi.hoisted(()=>({api:vi.fn(),request:vi.fn(),review:vi.fn(),continuation:vi.fn(),continueComponent:vi.fn(async()=>{}),compile:vi.fn(),accept:vi.fn(),reject:vi.fn(),patch:vi.fn(),observe:vi.fn(),flush:vi.fn(async()=>{}),native:{} as any}));
vi.mock('../shared/shell',()=>({AppShell:({leftPane}:any)=><>{leftPane}</>}));
vi.mock('../agent/useSurfaceChat',()=>({useSurfaceChat:vi.fn()}));
vi.mock('../agent/HarnessChatPane',()=>({HarnessChatPane:()=>null}));
vi.mock('../agent/ChatFocusContext',()=>({ChatFocusProvider:({children}:any)=><>{children}</>}));
vi.mock('../shared/shell/OpenTabsContext',()=>({useOptionalOpenTabs:()=>null}));
vi.mock('../shared/api/client',()=>({request:mocks.request}));
vi.mock('../shared/api/agentTaskClient',()=>({agentTaskApi:{nativeReview:mocks.review,continuation:mocks.continuation}}));
vi.mock('./api',()=>({sequenceApi:mocks.api,requestId:()=> 'test-entry',recordRef:(id:string,type='sequence')=>({kind:'record',type,id})}));
vi.mock('./useSequenceLibraryTask',()=>({useSequenceLibraryTask:()=>mocks.native}));
import {SequenceLibraryPage} from './SequenceLibraryPage'

const targetSetPin={kind:'record',type:'evidence-backed-set',id:'ETS-FIXTURE',revisionRef:{kind:'record',type:'record-revision',id:'REV-ETS'},contentHash:'a'.repeat(64)};
const targetSetRecord={payload:{kind:'evidence-backed-set',id:'ETS-FIXTURE',title:'Two-taxon fixture',cohort:'Fixture cohort under comparable treatment conditions',prevalence:{meaning:'proportion of the cohort in which the member was observed'},members:[{identity:{id:'NCBI:txid10090'},label:'Mouse',evidenceRefs:[{recordId:'CLAIM-1',revisionId:'REV-CLAIM',kind:'claim'}]},{identity:{id:'NCBI:txid10116'},label:'Rat',evidenceRefs:[{recordId:'EVID-2',revisionId:'REV-EVID',kind:'evidence'}]}]},revisionRef:{id:'REV-ETS'},current:true};
const retainedSearch=[{revisionRef:{id:'REV-SEARCH'},kind:'sequence-search-snapshot',source:'ncbi_nucleotide',query:'(NCBI:txid10090 OR NCBI:txid10116) AND (16S ribosomal RNA[Title/Abstract])',returnedCount:2,reportedTotal:20,truncated:true,targetSetRef:{kind:'record',type:'record-revision',id:'REV-ETS'},queryTranslation:'fixture provider query',candidates:[{accession:'AB123456.2',label:'Fixture mouse reference',taxonId:'NCBITaxon:10090'},{accession:'AB987654.1',label:'Fixture rat reference',taxonId:'NCBITaxon:10116'}]}];
const catalog={projects:[],sequences:[{recordId:'SEQ-A',label:'Reference A',alphabet:'iupac_dna',length:4,projectIds:[]}],collections:[]};

beforeEach(()=>{
 vi.clearAllMocks();
 mocks.api.mockImplementation(async(path:string)=>{
  if(path.startsWith('/library/target-set/'))return targetSetRecord;
  if(path.includes('/task/')&&path.endsWith('/searches'))return retainedSearch;
  if(path.includes('/library/record/'))return {sourceId:'SEQ-A',record:{recordId:'REV-A',payload:{kind:'record-revision'}},payload:{label:'Reference A',kind:'sequence',residues:'ACGT',alphabet:'iupac_dna'},members:[],canAlign:false};
  return catalog;
 });
 mocks.request.mockResolvedValue({state:{}});
 mocks.compile.mockResolvedValue({draftId:'DRAFT-LIBRARY',revision:1,reviewHash:'hash',canAccept:true,diagnostics:[],writes:[]});
 mocks.native={owned:true,
  fields:{label:'Target collection',selection:['SEQ-A'],searchDecisions:{}},
  action:{adapterId:'sequence-library',actionId:'library-action',status:'pending',input:{projectIds:[],targetSet:targetSetPin},workingValues:{fields:{label:'Target collection',selection:['SEQ-A'],searchDecisions:{}},searches:[{id:'REV-SEARCH'}]}},
  task:{taskId:'TASK-LIBRARY'},
  controller:{view:{state:{conversationId:'CNV-LIBRARY'}},observe:mocks.observe,continueComponent:mocks.continueComponent,loading:false,chatPending:false},
  flush:mocks.flush,patch:mocks.patch,compile:mocks.compile,accept:mocks.accept,reject:mocks.reject,error:''};
});
afterEach(cleanup);
const mount=(route='/sequences/library')=>render(<MemoryRouter initialEntries={[route]}><SequenceLibraryPage/></MemoryRouter>);

describe('Sequence Library target-set curation',()=>{
 it('shows the exact target-set revision with pinned evidence before analytical choices, and reads save nothing',async()=>{
  mount();
  // Evidence is presented: title, cohort, prevalence meaning and member
  // identities with their pinned claim/evidence refs.
  await screen.findByRole('heading',{name:/Target set: Two-taxon fixture/});
  expect(screen.getByText(/Pinned revision REV-ETS/)).toBeTruthy();
  expect(screen.getByText(/Cohort: Fixture cohort under comparable treatment conditions/)).toBeTruthy();
  expect(screen.getByText(/Prevalence meaning: proportion of the cohort/)).toBeTruthy();
  const members=screen.getByRole('list',{name:'Target set members'});
  expect(members.textContent).toContain('Mouse');
  expect(members.textContent).toContain('NCBI:txid10090');
  expect(members.textContent).toContain('Rat');
  expect(members.textContent).toContain('NCBI:txid10116');
  expect(members.textContent).toContain('claim CLAIM-1@REV-CLAIM');
  expect(members.textContent).toContain('evidence EVID-2@REV-EVID');
  // The marker input replaces the free query for a target-set curation.
  expect(screen.getByLabelText('Marker term for the target-set search')).toBeTruthy();
  // Navigation and inspection saved nothing and started nothing.
  expect(mocks.request).not.toHaveBeenCalled();
  expect(mocks.compile).not.toHaveBeenCalled();
  expect(mocks.accept).not.toHaveBeenCalled();
  expect(mocks.continueComponent).not.toHaveBeenCalled();
 });
 it('presents the retained search with exact query, counts, truncation and bounded provider scope',async()=>{
  mount();
  await screen.findByRole('heading',{name:/Target set: Two-taxon fixture/});
  // The retained search restores from saved evidence without a new search.
  await screen.findByText('(NCBI:txid10090 OR NCBI:txid10116) AND (16S ribosomal RNA[Title/Abstract]) · 2 returned of 20');
  expect(screen.getByText(/Results are truncated; this is a bounded source selection\./)).toBeTruthy();
  expect(screen.getByText(/Scoped to target-set revision REV-ETS\./)).toBeTruthy();
  expect(screen.getByText(/AB123456.2 · Fixture mouse reference/)).toBeTruthy();
  expect(screen.getByText(/AB987654.1 · Fixture rat reference/)).toBeTruthy();
  // The surface states its bounded scope; it never claims universal coverage.
  expect(screen.getByText(/never establishes universal coverage/)).toBeTruthy();
  // Restoring the retained search performs no writes and no alignment.
  expect(mocks.compile).not.toHaveBeenCalled();
  expect(mocks.accept).not.toHaveBeenCalled();
  expect(mocks.continueComponent).not.toHaveBeenCalled();
  expect(mocks.request).not.toHaveBeenCalled();
 });
 it('surfaces a stale or unreadable target-set pin as a visible refusal, not a silent re-search',async()=>{
  mocks.api.mockImplementation(async(path:string)=>{
   if(path.startsWith('/library/target-set/'))throw new Error('The reviewed target set revision changed. Review the current version before searching or saving.');
   if(path.includes('/task/')&&path.endsWith('/searches'))return retainedSearch;
   return catalog;
  });
  mount();
  await screen.findByRole('alert');
  expect(screen.getByRole('alert').textContent).toMatch(/target set revision changed/i);
  expect(mocks.compile).not.toHaveBeenCalled();
  expect(mocks.continueComponent).not.toHaveBeenCalled();
 });
 it('reviews the collection through native review and keeps alignment a separate explicit action',async()=>{
  mount();
  await screen.findByRole('heading',{name:/Target set: Two-taxon fixture/});
  fireEvent.click(screen.getByRole('button',{name:'Review collection'}));
  await waitFor(()=>expect(mocks.compile).toHaveBeenCalledWith({operation:'save_collection',label:'Target collection',members:[{kind:'record',type:'sequence',id:'SEQ-A'}]}));
  await screen.findByRole('region',{name:'Native library review'});
  // Proposal review saves nothing until the explicit accept.
  expect(mocks.accept).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Accept and save'}));
  await waitFor(()=>expect(mocks.accept).toHaveBeenCalled());
  // Alignment remains separate: no continuation was started by searching,
  // selecting or reviewing.
  expect(mocks.continueComponent).not.toHaveBeenCalled();
 });
});