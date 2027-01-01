import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest'
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {MemoryRouter,useLocation} from 'react-router-dom'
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
vi.mock('./IntakeSearch',()=>({IntakeSearch:()=>null}));
import {useSurfaceChat} from '../agent/useSurfaceChat'
import {SequenceLibraryPage,libraryFasta} from './SequenceLibraryPage'
const catalog={projects:[],sequences:[{recordId:'SEQ-A',label:'Reference A',alphabet:'iupac_dna',length:4,projectIds:[]}],collections:[]};
const fields={label:'References',selection:['SEQ-A'],alphabet:'iupac_dna',importText:'>Reference A\nACGT'};
beforeEach(()=>{
 vi.clearAllMocks();mocks.api.mockResolvedValue(catalog);mocks.request.mockResolvedValue({state:{}});
 mocks.native={owned:false,fields:{},action:undefined,controller:{view:{state:{conversationId:'CNV-LIBRARY'}},observe:mocks.observe},flush:mocks.flush,patch:mocks.patch,compile:mocks.compile,accept:mocks.accept,reject:mocks.reject,error:''};
 mocks.compile.mockResolvedValue({draftId:'DRAFT-LIBRARY',revision:1,reviewHash:'hash',canAccept:true,diagnostics:[],writes:[]});
});
afterEach(cleanup);
const Location=()=>{const loc=useLocation();return <output data-testid="route">{loc.pathname+loc.search}</output>};
const mount=(route='/sequences/library')=>render(<MemoryRouter initialEntries={[route]}><SequenceLibraryPage/><Location/></MemoryRouter>);
describe('Sequence Library native surface',()=>{
 it('opens read-only and starts explicit unfiled curation without importing or running an engine',async()=>{
  mount();await screen.findByText('Reference A');expect(mocks.request).not.toHaveBeenCalled();expect(mocks.compile).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Start curation'}));
  await waitFor(()=>expect(mocks.request).toHaveBeenCalled());
  const input=JSON.parse(mocks.request.mock.calls[0]![1].body);expect(input).toMatchObject({adapterId:'sequence-library',input:{projectIds:[]}});
  expect(mocks.accept).not.toHaveBeenCalled();
 });
 it('keeps a bookmarked collection in its own read-only chat scope',async()=>{
  mocks.api.mockImplementation(async(path:string)=>path.includes('/library/record/')?{sourceId:'SEQSET-A',record:{recordId:'REV-A',payload:{kind:'record-revision'}},payload:{label:'Bookmarked collection'},members:[],canAlign:false}:catalog);
  mount('/sequences/library?project=STU-A&collection=REV-A');await screen.findByRole('heading',{name:'Bookmarked collection'});
  expect(useSurfaceChat).toHaveBeenLastCalledWith(expect.objectContaining({scope:'sequence-library.STU-A.REV-A'}));expect(mocks.compile).not.toHaveBeenCalled();
 });
 it('reviews the exact supplied rows and keeps acceptance separate from proposal/rejection',async()=>{
  mocks.native={...mocks.native,owned:true,fields,action:{input:{projectIds:[]},workingValues:{},status:'pending'}};mount();
  fireEvent.click(screen.getByRole('button',{name:'Review import'}));
  await waitFor(()=>expect(mocks.compile).toHaveBeenCalledWith({operation:'import_sequences',sequences:[{label:'Reference A',residues:'ACGT',alphabet:'iupac_dna',topology:'linear'}]}));
  await screen.findByRole('region',{name:'Native library review'});expect(mocks.accept).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Reject proposal'}));await waitFor(()=>expect(mocks.reject).toHaveBeenCalled());expect(mocks.accept).not.toHaveBeenCalled();
 });
 it('blocks acceptance of an invalid proposal and retains working text after a native conflict',async()=>{
  mocks.native={...mocks.native,owned:true,fields,error:'The source changed; review again.',action:{input:{projectIds:[]},workingValues:{},status:'pending'}};
  mocks.compile.mockResolvedValue({draftId:'DRAFT-BLOCKED',revision:1,reviewHash:'hash',canAccept:false,diagnostics:[{message:'Unreadable source'}],writes:[]});mount();
  fireEvent.click(screen.getByRole('button',{name:'Review import'}));await screen.findByText('Unreadable source');expect(screen.getByRole('button',{name:'Accept and save'})).toBeDisabled();expect(screen.getByRole('textbox',{name:'FASTA sequences'})).toHaveValue(fields.importText);
 });
 it('opens MSA with the accepted immutable version and never accepts or executes while navigating',async()=>{
  const saved={sourceId:'SEQSET-A',record:{recordId:'REV-COLLECTION',payload:{kind:'record-revision'}},payload:{label:'Saved references'},members:[{recordId:'SEQ-A',label:'Reference A',ref:{id:'REV-A'},length:4}],canAlign:true};
  mocks.native={...mocks.native,owned:true,fields,task:{taskId:'TASK-LIBRARY'},controller:{...mocks.native.controller,continueComponent:mocks.continueComponent},action:{adapterId:'sequence-library',actionId:'library-action',input:{projectIds:[]},workingValues:{collection:{recordId:'SEQSET-A',revisionRef:{id:'REV-COLLECTION'}}},status:'pending'}};
  const context={source:{taskId:'TASK-LIBRARY',actionId:'library-action'},lifecycle:{acceptedOutputs:{collectionRevision:{status:'ready',value:{id:'REV-COLLECTION'}}}}};mocks.continuation.mockResolvedValue(context);
  mocks.api.mockImplementation(async(path:string)=>path.includes('/library/record/')?saved:catalog);mount();
  fireEvent.click(await screen.findByRole('button',{name:'Open saved version in MSA'}));
  await waitFor(()=>expect(mocks.continueComponent).toHaveBeenCalledWith(context,'align-collection'));
  expect(mocks.continuation).toHaveBeenCalledWith('CNV-LIBRARY',{taskId:'TASK-LIBRARY',actionId:'library-action'});
  expect(mocks.accept).not.toHaveBeenCalled();expect(mocks.compile).not.toHaveBeenCalled();
 });
});
describe('Sequence Library supplied input',()=>{
 it('preserves labels and permits both nucleotide and protein curation',()=>{expect(libraryFasta('>Reference A\nacgt','iupac_dna')[0]!.residues).toBe('ACGT');expect(libraryFasta('>Protein\nMKLAV','protein')[0]!.residues).toBe('MKLAV')});
 it('rejects empty, missing and duplicate FASTA labels',()=>{for(const text of ['ACGT','>A\n>A\nACGT','>A\nACGT\n>A\nACGA'])expect(()=>libraryFasta(text,'iupac_dna')).toThrow()});
});
