import {expect,it} from 'vitest'
import {buildAssistantContent} from './assistantContent'
import type {AiStreamEvent} from '../../types/ai'

it('updates one progress status while retaining the full source event trail',()=>{
 const events:AiStreamEvent[]=[{type:'status',message:'Preparing response…'},{type:'status',message:'Inspecting saved evidence…'},{type:'status',message:'Preparing response…'}]
 expect(buildAssistantContent(events)).toBe('Preparing response…')
 expect(events).toHaveLength(3)
 expect(buildAssistantContent([...events,{type:'text_delta',delta:'The peak is resolved.'}])).toBe('The peak is resolved.')
 expect(buildAssistantContent([...events,{type:'done',result:{success:true,events:[],notes:['Review the changes.']}}])).toBe('Review the changes.')
 expect(buildAssistantContent([...events,{type:'error',message:'Source changed'}])).toBe('Error: Source changed')
})

it('shows streamed answers once and retains distinct follow-up notes', () => {
  const events: AiStreamEvent[] = [
    { type: 'text_delta', delta: 'The question ' },
    { type: 'text_delta', delta: 'is saved.' },
    { type: 'done', result: { success: true, events: [], notes: ['The question is saved.', 'Check the source.'] } },
  ]
  expect(buildAssistantContent(events)).toBe('The question is saved.\n\nCheck the source.')
})

it('keeps model counters and transport details out of the conversation',()=>{
 const events:AiStreamEvent[]=[{type:'status',message:'Model is thinking · 777 updates… 54s'}]
 expect(buildAssistantContent(events)).toBe('Preparing response…')
 expect(buildAssistantContent([...events,{type:'done',result:{success:true,events:[],notes:[],clarificationNeeded:'I found two candidates.'}}])).toBe('I found two candidates.')
})
