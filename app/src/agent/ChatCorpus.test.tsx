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
  const example={prompt:'Read notes',initial:{},history:[{messageId:'a',prompt:'Read notes',response:'Summary',success:true,events:[],passages:[],answers:[],questions:[]}]}
  const entry={example,id:'entry',reviews:[],digest:'h'}
  vi.mocked(request).mockResolvedValueOnce(entry).mockResolvedValueOnce({...entry,reviews:[{title:'Read notes',category:'corrected',notes:'Fixed',revision:1}]})
  render(<ChatCorpus reply={reply}/>)
  fireEvent.click(screen.getByText('Add to corpus'))
  expect(await screen.findByText('Summary')).toBeVisible()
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
