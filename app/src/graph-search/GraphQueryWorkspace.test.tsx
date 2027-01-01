import {afterEach,beforeEach,describe,it,expect,vi} from 'vitest'
import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react'
import {GraphQueryWorkspace} from './GraphQueryWorkspace'
import {capabilities,query,result} from './tests/fixtures'
import * as api from '../shared/api/graphSearchClient'
import {setCurrentUserId} from '../shared/api/base'
const chat=vi.hoisted(()=>({sendPrompt:vi.fn(),isStreaming:false,isAccepting:false}))
vi.mock('../shared/context/AiPanelContext',()=>({useOptionalAiPanel:()=>({chat})}))
vi.mock('../shared/api/graphSearchClient',()=>({graphQueryCapabilities:vi.fn(),planGraphQuestion:vi.fn(),graphQuery:vi.fn(),graphPlanSearch:vi.fn(),graphSearch:vi.fn()}))
beforeEach(()=>{vi.mocked(api.graphQuery).mockResolvedValue(result);vi.mocked(api.graphQueryCapabilities).mockResolvedValue(capabilities);vi.mocked(api.planGraphQuestion).mockResolvedValue({queryVersion:2,status:'ready',planningId:'ACT-PLAN',resolutions:[],query,explain:'Recorded integration inputs',deterministic:true,result});setCurrentUserId('USR-FIND');sessionStorage.clear()})
afterEach(()=>{cleanup();vi.resetAllMocks();setCurrentUserId(null);chat.isStreaming=false;chat.isAccepting=false})
const find=async(text='Find protocols')=>{fireEvent.change(screen.getByLabelText('Question'),{target:{value:text}});fireEvent.click(screen.getByRole('button',{name:'Find'}));await screen.findByRole('table',{name:'Query results'})}
describe('one Find workflow',()=>{
 it('executes once and shows typed joined rows, actual versions and honest missing values',async()=>{
  render(<GraphQueryWorkspace/>);await find();expect(api.planGraphQuestion).toHaveBeenCalledTimes(1);expect(api.graphQuery).not.toHaveBeenCalled();expect(screen.getAllByText('12 s').length).toBeGreaterThan(0);expect(screen.getByText('No matching request')).toBeTruthy();expect(screen.getByText('Not recorded')).toBeTruthy();expect(screen.queryByRole('button',{name:/accept|approve|save/i})).toBeNull()
 });
 it('requires an entity column and passes the selected reference with its source, not a well',async()=>{
  let context:any;const listener=(event:Event)=>context=(event as CustomEvent).detail.ctx;window.addEventListener('surface-ai-request',listener)
  try{render(<GraphQueryWorkspace/>);await find();fireEvent.click(screen.getByRole('checkbox',{name:'Select all displayed rows'}));expect(screen.getByRole('button',{name:'Ask AI about selection'})).toBeDisabled();fireEvent.change(screen.getByLabelText('Use entities from column'),{target:{value:'integration'}});fireEvent.click(screen.getByRole('button',{name:'Ask AI about selection'}));expect(context.selection).toHaveLength(2);expect(context.selection[0].data.queryReference.kind).toBe('analysis-run');expect(context.selection[0].ref.type).not.toBe('well');expect(context.selection[0].data.queryReference.source).toEqual(result.rows[0]!.values.integration.type==='reference'?result.rows[0]!.values.integration.value.source:null);expect(chat.sendPrompt).toHaveBeenCalledTimes(1);expect(chat.sendPrompt.mock.calls[0]![0]).toContain('"kind":"analysis-run"')}finally{window.removeEventListener('surface-ai-request',listener)}
 });
 it('shows only the row evidence in a modal and leaves the parent working values mounted',async()=>{
  render(<><input aria-label="Unsaved experiment" defaultValue="my unsaved notes"/><GraphQueryWorkspace/></>);await find();fireEvent.click(screen.getAllByText('Why this result?')[0]!);const dialog=screen.getByRole('dialog',{name:'Result evidence'});expect(within(dialog).getByText('Used input')).toBeTruthy();expect(within(dialog).queryByText('PRT-OTHER')).toBeNull();expect(within(dialog).getByText('PRT-SOURCE')).toBeTruthy();fireEvent.click(within(dialog).getByRole('button',{name:'Close evidence'}));expect(screen.getByLabelText('Unsaved experiment')).toHaveValue('my unsaved notes')
 });
 it('cancels a slow refinement and ignores its late response while clearly retaining previous results',async()=>{
  render(<GraphQueryWorkspace/>);await find();let resolve!:(v:any)=>void;vi.mocked(api.planGraphQuestion).mockImplementationOnce(()=>new Promise(r=>resolve=r));fireEvent.change(screen.getByLabelText('Question'),{target:{value:'Show integrations'}});fireEvent.click(screen.getByRole('button',{name:'Find'}));expect(screen.getByText(/Previous results/)).toBeTruthy();fireEvent.click(screen.getByRole('button',{name:'Cancel search'}));await act(async()=>resolve({queryVersion:2,status:'unsupported',planningId:'stale',resolutions:[],message:'STALE RESPONSE',reason:'unsupported'}));expect(screen.queryByText('STALE RESPONSE')).toBeNull();expect(screen.getByRole('table',{name:'Query results'})).toBeTruthy()
 });
 it('does not label partial coverage exact or substitute zero for a missing aggregate',async()=>{
  vi.mocked(api.planGraphQuestion).mockResolvedValueOnce({queryVersion:2,status:'ready',planningId:'ACT-PLAN',resolutions:[],query,explain:'Partial',deterministic:true,result:{...result,snapshot:result.snapshot!,coverage:{state:'partial',scope:'authorized-only',evaluatedBindings:2,count:{kind:'lower-bound',value:2},gaps:[{code:'version-unavailable',message:'A saved version is unavailable.'}]}}});render(<GraphQueryWorkspace/>);await find();expect(screen.getByText(/At least 2/)).toBeTruthy();expect(screen.getByText('A saved version is unavailable.')).toBeTruthy();expect(screen.queryByText('2 total matches')).toBeNull()
 });
 it('restores the question and query after unmount, but fetches rows again rather than trusting saved data',async()=>{
  const view=render(<GraphQueryWorkspace storageKey="restore-test"/>);await find();fireEvent.change(screen.getByLabelText('Filter displayed rows'),{target:{value:'ANR-ONE'}});view.unmount();render(<GraphQueryWorkspace storageKey="restore-test"/>);await waitFor(()=>expect(api.graphQuery).toHaveBeenCalled());expect(screen.getByLabelText('Question')).toHaveValue('Find protocols');expect(screen.getByLabelText('Filter displayed rows')).toHaveValue('ANR-ONE');expect(sessionStorage.getItem('find:USR-FIND:restore-test')).not.toContain('PRT-SOURCE')
 });
 it('exposes clarification and unsupported states without producing an executable fallback',async()=>{
  vi.mocked(api.planGraphQuestion).mockResolvedValueOnce({queryVersion:2,status:'clarification',planningId:'ask',resolutions:[],message:'Which saved protocol?',reason:'identity',choices:[{id:'PRT-ONE',label:'Preparation',kind:'protocol'}]});render(<GraphQueryWorkspace/>);fireEvent.change(screen.getByLabelText('Question'),{target:{value:'Find analyses using protocol "Preparation"'}});fireEvent.click(screen.getByRole('button',{name:'Find'}));await screen.findByText('Which saved protocol?');expect(api.graphQuery).not.toHaveBeenCalled();expect(screen.queryByRole('table')).toBeNull()
 });
 it('keeps the query and effective size when paging and describes filtering as page-local',async()=>{
  vi.mocked(api.planGraphQuestion).mockResolvedValueOnce({queryVersion:2,status:'ready',planningId:'page',resolutions:[],query,explain:'Protocols',deterministic:true,result:{...result,nextCursor:'server-cursor'}});render(<GraphQueryWorkspace/>);await find();fireEvent.click(screen.getByRole('button',{name:'Next page'}));await screen.findByText('Page 2');expect(api.graphQuery).toHaveBeenCalledWith({...query,page:{size:50,cursor:'server-cursor'}},expect.any(AbortSignal));fireEvent.change(screen.getByLabelText('Filter displayed rows'),{target:{value:'ANR-ONE'}});expect(screen.getByText(/1 displayed rows on this page after filtering/)).toBeTruthy();expect(screen.getByText(/2 total matches in accessible sources/)).toBeTruthy()
 });
 it('does not reopen the current source when the exact cited version is unavailable',async()=>{
  render(<GraphQueryWorkspace/>);await find();vi.mocked(api.graphQuery).mockRejectedValueOnce(new Error('Denied'));fireEvent.click(screen.getAllByText('Why this result?')[0]!);fireEvent.click(screen.getByRole('button',{name:'Inspect integration version'}));await screen.findByText('The cited version is unavailable. No current version was substituted.');expect(api.graphQuery).toHaveBeenCalledTimes(1);expect(api.graphQuery).toHaveBeenCalledWith(expect.objectContaining({match:expect.objectContaining({nodes:[expect.objectContaining({selector:{mode:'exact',source:{kind:'param',name:'source'}}})]})}),expect.any(AbortSignal))
 });
 it('clears actionable prior results when a refinement reports revoked access',async()=>{
  render(<GraphQueryWorkspace/>);await find();vi.mocked(api.planGraphQuestion).mockRejectedValueOnce(Object.assign(new Error('Current source access is unavailable'),{code:'source-unavailable'}));fireEvent.click(screen.getByRole('button',{name:'Find'}));await screen.findByRole('alert');expect(screen.queryByRole('table',{name:'Query results'})).toBeNull();expect(screen.queryByRole('button',{name:'Ask AI about selection'})).toBeNull()
 });
 it('does not restore another actor’s rows, question or selection',async()=>{
  const view=render(<GraphQueryWorkspace storageKey="actor-test"/>);await find();fireEvent.click(screen.getByRole('checkbox',{name:'Select all displayed rows'}));setCurrentUserId('USR-OTHER');view.rerender(<GraphQueryWorkspace storageKey="actor-test"/>);expect(screen.queryByRole('table')).toBeNull();expect(screen.getByLabelText('Question')).toHaveValue('')
 });
 it('shows supported scope controls as optional and sends the explicit scope to the same planner',async()=>{
  render(<GraphQueryWorkspace/>);await waitFor(()=>expect(screen.getByRole('option',{name:'Run'})).toBeTruthy());fireEvent.change(screen.getByLabelText('Scope',{selector:'select'}),{target:{value:'Run'}});fireEvent.change(screen.getByLabelText('Saved scope ID'),{target:{value:'RUN-EXPLICIT'}});await find();expect(api.planGraphQuestion).toHaveBeenCalledWith(expect.objectContaining({scope:{type:'Run',id:'RUN-EXPLICIT'}}),expect.any(AbortSignal))
 });
 it('retains the last scroll position when the workspace unmounts',async()=>{
  const view=render(<GraphQueryWorkspace storageKey="scroll-test"/>);await find();const root=screen.getByTestId('graph-search-page');root.scrollTop=240;fireEvent.scroll(root);view.unmount();expect(JSON.parse(sessionStorage.getItem('find:USR-FIND:scroll-test')!).scroll).toBe(240)
 });
})
