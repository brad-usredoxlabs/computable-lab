import {cleanup,fireEvent,render,screen} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {request} from '../shared/api/client'
import {ChatCorpus} from './ChatCorpus'
vi.mock('../shared/api/client',()=>({request:vi.fn()}))
afterEach(()=>{cleanup();vi.restoreAllMocks()})

it('previews the reply and requires a correction before saving a corrected example',async()=>{
  Object.defineProperty(HTMLDialogElement.prototype,'showModal',{configurable:true,value:function(this:HTMLDialogElement){this.open=true}})
  Object.defineProperty(HTMLDialogElement.prototype,'close',{configurable:true,value:function(this:HTMLDialogElement){this.open=false}})
  const reply={conversationId:'c',replyId:'r'}
  const example={prompt:'Read notes',initial:{},history:[{messageId:'a',prompt:'Read notes',response:'Summary',success:true,events:[],passages:[],answers:[],questions:[],
    capture:{tools:[],workPlan:['Inspect','Summarize'],objectives:[
      {status:'answered',examples:[{title:'Workspace inspection',revision:2}]},
      {status:'answered',examples:[]}
    ]}}]}
  const entry={example,id:'entry',reviews:[],digest:'h'}
  vi.mocked(request).mockResolvedValueOnce(entry).mockResolvedValueOnce({...entry,reviews:[{title:'Read notes',category:'corrected',notes:'Fixed',revision:1}]})
  render(<ChatCorpus reply={reply}/>)
  fireEvent.click(screen.getByText('Add to corpus'))
  expect(await screen.findByText('Summary')).toBeVisible()
  fireEvent.click(screen.getByText('Examples by objective'))
  expect(screen.getByText('Workspace inspection v2')).toBeVisible()
  expect(screen.getByText('No matches')).toBeVisible()
  expect(request).toHaveBeenCalledTimes(1)
  const button=screen.getByText('Save to corpus')
  expect(button).toBeDisabled()
  fireEvent.change(screen.getByLabelText('Classification'),{target:{value:'corrected'}})
  expect(button).toBeDisabled()
  fireEvent.change(screen.getByLabelText('Correction (required)'),{target:{value:'Fixed'}})
  fireEvent.click(button)
  expect(await screen.findByText('Saved to corpus · v1')).toBeVisible()
  expect(JSON.parse(String(vi.mocked(request).mock.calls[1]![1]?.body))).toEqual({...reply,digest:'h',title:'Read notes',expectedRevision:0,category:'corrected',notes:'Fixed'})
})

it('evaluates saved revisions in sequence and separates paired grades from skipped cases',async()=>{
  Object.defineProperty(HTMLDialogElement.prototype,'showModal',{configurable:true,value:function(this:HTMLDialogElement){this.open=true}})
  Object.defineProperty(HTMLDialogElement.prototype,'close',{configurable:true,value:function(this:HTMLDialogElement){this.open=false}})
  const rows=['First','Second'].map((title,i)=>({id:String(i),title,revision:2,category:'regression',savedAt:new Date().toISOString()}))
  vi.mocked(request).mockReset().mockResolvedValueOnce(rows)
    .mockResolvedValueOnce({model:'test',examples:[],runs:['fail','pass'].map((verdict,i)=>({verdict,assisted:!!i,text:'reply',reason:'Grade',elapsedMs:1}))})
    .mockResolvedValueOnce({skipped:'Add expected behavior'})
  render(<ChatCorpus/>)
  fireEvent.click(screen.getByText('Corpus'))
  fireEvent.click(await screen.findByText('Evaluate all (2)'))
  expect(await screen.findByText(/Second · v2 · Skipped/)).toBeVisible()
  expect(screen.getByText(/Without examples 0\/1 · With examples 1\/1/)).toBeVisible()
  expect(screen.getByText('Export results')).toBeEnabled()
  expect(vi.mocked(request).mock.calls.slice(1).map(([url,opts])=>[url,JSON.parse(String(opts?.body))]))
    .toEqual(rows.map(({id,revision})=>['/agent/corpus/evaluate',{id,revision}]))
})

it('allows a direct graph comparison and clears its diff when changing modes',async()=>{
  Object.defineProperty(HTMLDialogElement.prototype,'showModal',{configurable:true,value:function(this:HTMLDialogElement){this.open=true}})
  Object.defineProperty(HTMLDialogElement.prototype,'close',{configurable:true,value:function(this:HTMLDialogElement){this.open=false}})
  vi.mocked(request).mockReset().mockResolvedValueOnce([{id:'c',title:'Case',revision:3,category:'verified',savedAt:new Date().toISOString()}])
    .mockResolvedValueOnce({mode:'graph',runs:[{verdict:'fail',text:'{}',reason:'Mismatch',elapsedMs:100,differences:[{position:1}]}]})
  render(<ChatCorpus/>)
  fireEvent.click(screen.getByText('Corpus'))
  const mode=await screen.findByRole('combobox',{name:'Evaluation mode'})
  fireEvent.change(mode,{target:{value:'graph'}})
  fireEvent.click(screen.getByText('Evaluate example'))
  expect(await screen.findByText(/Direct graphs · 0 matched · 1 failed/)).toBeVisible()
  expect(screen.getByText(/Event differences/)).toBeInTheDocument()
  expect(JSON.parse(String(vi.mocked(request).mock.calls[1]![1]?.body))).toEqual({id:'c',revision:3,mode:'graph'})
  fireEvent.change(mode,{target:{value:'text'}})
  expect(screen.queryByText('Export results')).toBeNull()
})

it('filters built-in examples and exposes the starting state, response and checks',async()=>{
  Object.defineProperty(HTMLDialogElement.prototype,'showModal',{configurable:true,value:function(this:HTMLDialogElement){this.open=true}})
  Object.defineProperty(HTMLDialogElement.prototype,'close',{configurable:true,value:function(this:HTMLDialogElement){this.open=false}})
  vi.mocked(request).mockReset().mockResolvedValueOnce([])
  render(<ChatCorpus/>)
  fireEvent.click(screen.getByText('Corpus'))
  const search=await screen.findByLabelText('Search built-in examples')
  fireEvent.change(search,{target:{value:'error recovery'}})
  expect(screen.queryByText(/Keep answers attached/)).toBeNull()
  fireEvent.click(screen.getByText(/Correct a rejected draft/))
  expect(screen.getByText('Starting workspace')).toBeVisible()
  expect(screen.getByText('Model response')).toBeVisible()
  expect(screen.getByText('Validation')).toBeVisible()
  expect(screen.getByText('Expected result')).toBeVisible()
  expect(request).toHaveBeenCalledTimes(1)
})

it('reviews the whole thread directly and saves one regression snapshot',async()=>{
  Object.defineProperty(HTMLDialogElement.prototype,'showModal',{configurable:true,value:function(this:HTMLDialogElement){this.open=true}})
  Object.defineProperty(HTMLDialogElement.prototype,'close',{configurable:true,value:function(this:HTMLDialogElement){this.open=false}})
  const target={conversationId:'c',scope:'conversation' as const}
  const history=['first','next'].map(taskId=>({taskId,messageId:taskId,prompt:taskId,response:'Answer '+taskId,success:true,events:[],passages:[],answers:[],questions:[]}))
  const entry={example:{scope:'conversation',history,prompt:'first',initial:{}},id:'all',digest:'digest',reviews:[]}
  vi.mocked(request).mockReset().mockResolvedValueOnce(entry).mockResolvedValueOnce({...entry,reviews:[{title:'first',category:'regression',notes:'',revision:1}]})
  render(<ChatCorpus reply={target}/>)
  fireEvent.click(screen.getByText('Add conversation to corpus'))
  expect(await screen.findByText('2 turns across 2 tasks')).toBeVisible()
  expect(screen.getByText('Answer first')).toBeVisible()
  expect(screen.getByText('Answer next')).toBeVisible()
  expect(screen.getByLabelText('Classification')).toHaveValue('regression')
  fireEvent.click(screen.getByText('Save to corpus'))
  expect(await screen.findByText('Saved to corpus · v1')).toBeVisible()
  expect(JSON.parse(String(vi.mocked(request).mock.calls[1]![1]?.body))).toMatchObject({...target,digest:'digest',category:'regression'})
})
