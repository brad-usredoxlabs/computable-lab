import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {useState} from 'react';
import {HistoryAndSources,CitedText} from './HistoryAndSources';
import {request} from '../api/client';
vi.mock('../../agent/AgentTaskProvider',()=>({useAgentTask:()=>null}));
vi.mock('../api/client',()=>({request:vi.fn()}));
afterEach(()=>{cleanup();vi.resetAllMocks();});
it('inspects exact citations in place, preserves unsaved work and never adds a confirmation',async()=>{
 const locator={kind:'record-commit',recordId:'DOC-1',commit:'abc',anchor:{kind:'page',pageNumber:7,quality:'observed'},fieldPath:'$.pages[6]',adapter:{id:'pdf',version:'1'},textHash:'hash'};
 vi.mocked(request).mockImplementation(async(path)=>{
  if(path==='/sources/history')return {schemaVersion:1,events:[],gaps:[],completeness:'complete'} as any;
  if(path==='/sources/working-history')return {storage:'actor-private-journal',actions:[],completeness:'partial',gaps:['No recorded action link is available.']} as any;
  if(path==='/sources/presentation')return {title:'History and sources',origins:{},stages:{}} as any;
  if(path==='/sources/read')return {id:'citation',locator,excerpt:'Observed solvent exclusion.',meaning:'document',sourceState:'historical'} as any;
  throw new Error('Unexpected mutation or navigation');
 });
 function Editor(){const [value,setValue]=useState('unsaved');return <><input aria-label="Working setting" value={value} onChange={e=>setValue(e.target.value)}/><HistoryAndSources target={{kind:'record',id:'RUN-1'}} citations={[{citationId:'citation',locator,excerptHash:'hash',meaning:'document',sourceState:'historical',usage:'retrieved-context'} as any]}/></>}
 render(<Editor/>);fireEvent.change(screen.getByLabelText('Working setting'),{target:{value:'new unsaved value'}});
 fireEvent.click(screen.getByRole('button',{name:'History and sources'}));
 await screen.findByRole('dialog',{name:'History and sources'});
 fireEvent.click(await screen.findByRole('button',{name:/Open source.*Page 7/i}));
 expect(await screen.findByText('Observed solvent exclusion.')).toBeTruthy();
 expect(vi.mocked(request).mock.calls.find(c=>c[0]==='/sources/read')?.[1]).toMatchObject({body:JSON.stringify({locator})});
 fireEvent.click(screen.getByRole('button',{name:'Close history'}));
 expect((screen.getByLabelText('Working setting') as HTMLInputElement).value).toBe('new unsaved value');
 expect(screen.queryByRole('button',{name:/accept|confirm/i})).toBeNull();
 await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
});
it('shows an access-safe missing-source state without a head-version retry',async()=>{
 const locator={kind:'record-commit',recordId:'DOC-1',commit:'old',anchor:{kind:'section',sectionId:'solvent',quality:'observed'},fieldPath:'$.body',adapter:{id:'doc',version:'1'},textHash:'hash'};
 vi.mocked(request).mockImplementation(async(path)=>{
  if(path==='/sources/read')throw new Error('Synthetic access revoked');
  if(path==='/sources/history')return {events:[],gaps:[],completeness:'complete'} as any;
  if(path==='/sources/working-history')return {actions:[],gaps:[],completeness:'complete'} as any;
  return {title:'History and sources',stages:{},origins:{},operations:{}} as any;
 });
 render(<HistoryAndSources target={{kind:'record',id:'DOC-1'}} citations={[{citationId:'old',locator,meaning:'document',sourceState:'historical',usage:'retrieved-context',excerptHash:'hash'} as any]}/>);
 fireEvent.click(screen.getByRole('button',{name:'History and sources'}));
 fireEvent.click(await screen.findByRole('button',{name:'Open source · Section solvent'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('no current version was substituted');
 expect(vi.mocked(request).mock.calls.filter(c=>c[0]==='/sources/read')).toHaveLength(1);
 expect(screen.queryByRole('button',{name:/save|accept/i})).toBeNull();
});
it('opens a retained inline citation directly and leaves unknown source tokens as text',async()=>{
 const locator={kind:'record-commit',recordId:'DOC-1',commit:'abc',anchor:{kind:'message',messageId:'message-1',quality:'observed'},fieldPath:'$.content.value',adapter:{id:'request',version:'1'},textHash:'hash'};
 vi.mocked(request).mockResolvedValue({id:'citation',locator,excerpt:'Use this solvent exclusion.',meaning:'request',sourceState:'historical'} as any);
 render(<CitedText text="Excluded by request [source:citation]. Unknown [source:missing]." citations={[{citationId:'citation',locator,meaning:'request',sourceState:'historical',usage:'retrieved-context',excerptHash:'hash'} as any]}/>);
 expect(screen.getByText(/Unknown \[source:missing\]/)).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'Source 1'}));
 expect(await screen.findByText('Use this solvent exclusion.')).toBeTruthy();
 expect(vi.mocked(request)).toHaveBeenCalledTimes(1);
 expect(vi.mocked(request).mock.calls[0]).toMatchObject(['/sources/read',{body:JSON.stringify({locator})}]);
});
it('distinguishes historical capture time from a missing original timestamp and opens the exact retained request',async()=>{
 const locator={kind:'historical-capture',captureId:'HPR-'+('A'.repeat(32)),captureHash:'h',requestIndex:0,sourceId:'CNV-original',fieldPath:'$.state.tasks.0.chatTurn.prompt',adapter:{id:'historical-provenance',version:'1'},anchor:{kind:'message',quality:'observed',messageId:'original'},textHash:'text'};
 vi.mocked(request).mockImplementation(async(path)=>{
  if(path==='/sources/history')return {events:[],gaps:[],completeness:'partial',observations:{entries:[{id:locator.captureId,source:{identity:locator.sourceId},coverage:'partial',capturedAt:'2026-12-02T12:00:00Z',requests:[{text:'Original exclusion request.',authorId:'USR-original'}],gaps:['No original timestamp was stored.']}],citations:[{id:'retained',locator}],gaps:[],coverage:'partial'}} as any;
  if(path==='/sources/working-history')return {actions:[],gaps:[],completeness:'partial'} as any;
  if(path==='/sources/read')return {id:'retained',locator,excerpt:'Original exclusion request.',meaning:'request',sourceState:'historical'} as any;
  return {title:'History and sources',stages:{},origins:{}} as any;
 });
 render(<HistoryAndSources target={{kind:'record',id:'RUN-1'}}/>);fireEvent.click(screen.getByRole('button',{name:'History and sources'}));
 expect(await screen.findByText(/Original request time unavailable/)).toBeTruthy();expect(screen.getByText(/partial history · retained/)).toHaveTextContent('2026-12-02T12:00:00Z');
 fireEvent.click(screen.getByRole('button',{name:'Open recovered source · Message original'}));
 expect(await screen.findByText('request · historical · Retained capture '+locator.captureId)).toBeTruthy();
 expect(vi.mocked(request).mock.calls.filter(c=>c[0]==='/sources/read')[0]?.[1]).toMatchObject({body:JSON.stringify({locator})});
 expect(screen.queryByRole('button',{name:/accept|confirm|save/i})).toBeNull();
});
