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
