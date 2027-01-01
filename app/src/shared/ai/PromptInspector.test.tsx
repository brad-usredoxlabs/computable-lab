import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {PromptInspector,receivePromptFrame} from './PromptInspector'
import {clearLiveOutput} from './liveOutput'

afterEach(()=>{cleanup();clearLiveOutput();vi.unstubAllGlobals()})
it('displays request-specific sections, copies exact JSON and clears on the next send', async()=>{
  const writeText=vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator',{clipboard:{writeText}})
  const body=JSON.stringify({model:'qwen',messages:[{role:'user',content:'<draft>'}]})
  const frame={body,id:'a',stage:'Chat',sections:[{path:'messages.0',source:'Held draft',start:0,end:7}]}
  receivePromptFrame('other',{...frame,stage:'Unrelated'})
  receivePromptFrame('current',{...frame,accounting:{version:'cl-interactive-v1',digest:'abcdef123456',model:'qwen',requestBytes:1234,systemBytes:150,toolsBytes:700,messagesBytes:400}})
  receivePromptFrame('current',{...frame,id:'b',stage:'Repair'})
  render(<PromptInspector id="current"/>)
  fireEvent.click(screen.getByText(/Prompt inspector · 2/))
  await screen.findByText(/1 · Chat · qwen · ≈2/)
  act(()=>receivePromptFrame('current',{id:'a',promptTokens:90}))
  fireEvent.click(screen.getByText(/Chat · qwen · 90/))
  expect(screen.getByText(/1234 bytes on wire/)).toBeDefined()
  expect(screen.getByText(/Repair · qwen · ≈2/)).toBeDefined()
  expect(screen.queryByText(/Unrelated/)).toBeNull()
  fireEvent.click(screen.getAllByText(/Held draft/)[0]!)
  expect(screen.getAllByText('<draft>')[0]).toBeVisible()
  fireEvent.click(screen.getAllByText('Copy request JSON')[0]!)
  await waitFor(()=>expect(writeText).toHaveBeenCalledWith(body))
  act(()=>clearLiveOutput())
  expect(screen.queryByText(/Prompt inspector/)).toBeNull()
})
