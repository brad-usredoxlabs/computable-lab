import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { DNAAlignmentPage } from './DNAAlignmentPage'
const mocks=vi.hoisted(()=>({api:vi.fn(),draft:vi.fn(),chat:vi.fn(),request:vi.fn(),task:null as any}))
vi.mock('../shared/api/client',async importOriginal=>({...await importOriginal<typeof import('../shared/api/client')>(),request:mocks.request}))
vi.mock('../agent/AgentTaskProvider',()=>({useAgentTask:()=>mocks.task}))
vi.mock('./api',()=>({sequenceApi:mocks.api,draftApi:mocks.draft,requestId:()=> 'attempt-1',recordRef:(id:string,type='sequence')=>({kind:'record',type,id})}))
vi.mock('../shared/shell',()=>({AppShell:({leftPane,rightPane}:any)=><>{leftPane}{rightPane}</>}))
vi.mock('../agent/ChatFocusContext',()=>({ChatFocusProvider:({children}:any)=>children}))
vi.mock('../agent/HarnessChatPane',()=>({HarnessChatPane:()=> <aside>Persistent conversation</aside>}))
vi.mock('../agent/useSurfaceChat',()=>({useSurfaceChat:mocks.chat}))
const config={minimumMembers:2,parameters:{strategy:'auto',maxIterations:0}}
const catalog={config,marker:{id:'16s-rrna',label:'16S rRNA'},projects:[],project:{recordId:'STU-x',payload:{title:'DNA project'}},endpoints:[],candidates:[{recordId:'SEQ-a',label:'16S one',alphabet:'dna',length:5,eligible:true,suggested:true},{recordId:'SEQ-b',label:'16S two',alphabet:'dna',length:6,eligible:true,suggested:true}]}
const mount=(query='')=>render(<MemoryRouter initialEntries={['/ingestion/dna/STU-x'+query]}><Routes><Route path="/ingestion/dna/:studyId" element={<DNAAlignmentPage/>}/></Routes></MemoryRouter>)
afterEach(()=>{cleanup();sessionStorage.clear();vi.clearAllMocks();mocks.task=null})
describe('DNA ingestion to saved alignment',()=>{
 it('keeps restored engine settings when a catalog request started before controller attachment finishes late',async()=>{
  let resolveCatalog!:(value:unknown)=>void
  const pendingCatalog=new Promise(resolve=>{resolveCatalog=resolve})
  mocks.api.mockImplementation(async(path:string)=>path.startsWith('/alignment?')?pendingCatalog:path.startsWith('/task-source/')?{fasta:'',sourceRows:[]}:path==='/alignment/REV-set'?{studyId:'STU-x',collection:{recordId:'SET-1',label:'Saved references',revisionRef:{id:'REV-set'}},members:[],runs:[]}:catalog)
  const page=mount('?collection=REV-set')
  const action={actionId:'dna-action',revision:4,adapterId:'dna-alignment',status:'pending',input:{studyId:'STU-x'},workingValues:{fields:{endpoint:'EP-saved',parameters:{strategy:'globalpair',maxIterations:2}},collection:{recordId:'SET-1',revisionRef:{id:'REV-set'}}}}
  mocks.task={view:{state:{activeTaskId:'task',tasks:[{taskId:'task',currentActionId:'dna-action',actions:[action]}]}},interaction:{conversationId:'conversation',taskId:'task',actionId:'dna-action'}}
  page.rerender(<MemoryRouter initialEntries={['/ingestion/dna/STU-x?collection=REV-set']}><Routes><Route path="/ingestion/dna/:studyId" element={<DNAAlignmentPage/>}/></Routes></MemoryRouter>)
  await waitFor(()=>expect(screen.getByLabelText('Refinement iterations')).toHaveValue(2))
  await act(async()=>resolveCatalog({...catalog,endpoints:[{recordId:'EP-saved',payload:{label:'Saved engine',version:'7.526'}}]}))
  expect(screen.getByLabelText('Refinement iterations')).toHaveValue(2)
  expect(screen.getByLabelText('Alignment strategy')).toHaveValue('globalpair')
  expect(mocks.draft).not.toHaveBeenCalled()
 })
 it('offers the existing project creator when there is no project to file DNA into',async()=>{
  mocks.api.mockResolvedValue({...catalog,project:undefined,projects:[],candidates:[]})
  render(<MemoryRouter initialEntries={['/ingestion/dna']}><Routes><Route path="/ingestion/dna" element={<DNAAlignmentPage/>}/></Routes></MemoryRouter>)
  expect(await screen.findByRole('link',{name:'Create project'})).toHaveAttribute('href','/record/new/study')
 });
 it('restores the reviewed name and corrected selection while the catalog loads, then rejects to the saved baseline',async()=>{
  const intent={operation:'save_collection',label:'My corrected set',members:[{id:'SEQ-a'}],links:{studyId:'STU-x'}}
  sessionStorage.setItem('cl.dna-alignment:STU-x',JSON.stringify({adapter:'sequence-collection',intent,baseline:{label:'Before review',selection:['SEQ-b'],stage:'review'},compiled:{draftId:'DF-restore',revision:3,reviewHash:'reviewed',canAccept:true,projection:intent,diagnostics:[],writes:[]}}))
  mocks.api.mockResolvedValue(catalog);mount('?stage=review')
  await waitFor(()=>expect(screen.getByLabelText('Collection name')).toHaveProperty('value','My corrected set'))
  expect(screen.getByLabelText('Select 16S one')).toHaveProperty('checked',true)
  expect(screen.getByLabelText('Select 16S two')).toHaveProperty('checked',false)
  fireEvent.click(screen.getByRole('button',{name:'Reject'}))
  expect(screen.getByLabelText('Collection name')).toHaveProperty('value','Before review')
  expect(screen.getByLabelText('Select 16S two')).toHaveProperty('checked',true)
  expect(mocks.draft).not.toHaveBeenCalled()
 });
 it('starts with DNA ingestion and reviews a multi-record FASTA before importing',async()=>{
  mocks.api.mockResolvedValue(catalog)
  mocks.draft.mockImplementation(async(path:string,body:any)=>path==='/compile'?{draftId:'DF-1',revision:1,reviewHash:'h',canAccept:true,projection:body.intent,diagnostics:[],writes:[]}: {accepted:true,sequences:[{recordId:'SEQ-a'},{recordId:'SEQ-b'}]})
  mount(); await screen.findByRole('heading',{name:'DNA ingestion'})
  expect(screen.getByText('Persistent conversation')).toBeTruthy()
  fireEvent.change(screen.getByLabelText('DNA FASTA'),{target:{value:'>16S one\nAACGT\n>16S two\nAACGTT'}})
  fireEvent.click(screen.getByRole('button',{name:'Review import'}))
  await screen.findByRole('button',{name:'Accept and import 2 sequences'})
  expect(mocks.api.mock.calls.every((call:any[])=>call[1]===undefined)).toBe(true)
  fireEvent.click(screen.getByRole('button',{name:'Accept and import 2 sequences'}))
  await screen.findByRole('heading',{name:'Review alignment collection'})
  expect(screen.getByLabelText('Select 16S one')).toHaveProperty('checked',true)
 });
 it('reopens saved immutable rows after reload without an import or engine call',async()=>{
  mocks.api.mockImplementation(async(path:string)=>path.includes('/oligo-placement/options?')?{config:{roles:[],defaultRole:'primer',policy:{scores:{}}},candidates:[],comparisons:[],warnings:[]}:path==='/alignment/ANR-saved'?{studyId:'STU-x',collection:{recordId:'SET-1',label:'Saved references',revisionRef:{id:'REV-set'}},members:[{recordId:'SEQ-a',revisionId:'REV-a',label:'16S one',length:5},{recordId:'SEQ-b',revisionId:'REV-b',label:'16S two',length:6}],runId:'ANR-saved',status:'succeeded',manifest:{artifacts:[{name:'alignment',dataKind:'alignment',value:[{sequenceId:'SEQ-a',revisionId:'REV-a',aligned:'AACG-T'},{sequenceId:'SEQ-b',revisionId:'REV-b',aligned:'AACGTT'}]}]},runs:[]}:catalog)
  mount('?alignment=ANR-saved'); await screen.findByText('AACG-T')
  expect(screen.getByText('Saved references')).toBeTruthy()
  expect(mocks.draft).not.toHaveBeenCalled()
  expect(mocks.api.mock.calls.every((call:any[])=>call[1]===undefined)).toBe(true)
 });
 it('keeps the saved collection visible when no MAFFT endpoint is configured',async()=>{
  mocks.api.mockImplementation(async(path:string)=>path==='/alignment/REV-set'?{studyId:'STU-x',collection:{recordId:'SET-1',label:'Saved references',revisionRef:{id:'REV-set'}},members:[],runs:[]}:catalog)
  mount('?collection=REV-set');await screen.findByText(/No MAFFT endpoint/)
  expect(screen.getByRole('button',{name:'Run MAFFT'})).toHaveProperty('disabled',true)
  expect(screen.getByText('Persistent conversation')).toBeTruthy()
 });
})

it('starts independent alignment with a valid scope and sends revision to the registered native interaction endpoint',async()=>{
 const saved={studyId:'STU-x',collection:{recordId:'SET-1',label:'Saved references',revisionRef:{id:'REV-set'}},members:[],runId:'ANR-saved',status:'succeeded',runs:[]};
 mocks.api.mockImplementation(async(path:string)=>path==='/alignment/ANR-saved'?saved:path.endsWith('/evidence')?{rows:[],producing:{}}:path.includes('/oligo-placement/')?{config:{roles:[],defaultRole:'primer',policy:{scores:{}}},candidates:[],comparisons:[],warnings:[]}:catalog);
 mocks.task={view:{state:{conversationId:'CNV-original',revision:7,activeTaskId:null,tasks:[{taskId:'TASK-original',actions:[{actionId:'DNA-original',adapterId:'dna-alignment',status:'consumed',continuation:{nativeSelection:{alignmentRunId:'ANR-saved'}}}]}]},projection:{taskId:'TASK-original'}},observe:vi.fn()};mocks.request.mockResolvedValue({});mount('?alignment=ANR-saved');
 fireEvent.click(await screen.findByRole('button',{name:'Start alignment review'}));await waitFor(()=>expect(mocks.request).toHaveBeenCalled());const entry=JSON.parse(mocks.request.mock.calls[0]![1].body);expect(entry.input.binding.scope).toMatch(/^[A-Za-z0-9._-]+$/);expect(entry.input.collectionRef.id).toBe('REV-set');
 fireEvent.change(screen.getByLabelText('New input collection revision (optional)'),{target:{value:'REV-next'}});fireEvent.click(screen.getByRole('button',{name:'Revise saved alignment'}));await waitFor(()=>expect(mocks.request).toHaveBeenCalledWith('/agent/interactions/CNV-original/revise',expect.objectContaining({method:'POST',body:JSON.stringify({taskId:'TASK-original',actionId:'DNA-original',expectedRevision:7,collectionRef:{kind:'record',type:'record-revision',id:'REV-next'}})})));
});
