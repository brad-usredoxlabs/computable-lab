import {expect,it} from 'vitest'
import {compositionMessages} from './compositionMessages'
import type {ChatMessage} from '../types/ai'
it('suppresses both compatibility clarifiers and typed questions owned by a running journey while retaining other questions and history',()=>{
 const message:ChatMessage={id:'reply',role:'assistant',content:'Original question',timestamp:1,clarification:{prompt:'Old material picker',entityType:'material',options:[]},clarificationRequests:[{id:'owned',kind:'material',menuProvider:'/m',prompt:'Choose material',options:[]},{id:'other',kind:'parameter',menuProvider:'choice',prompt:'Temperature?',options:[]}]};
 const source=[message],result=compositionMessages(source,new Set(['owned']));
 expect(result[0]!.clarification).toBeUndefined();expect(result[0]!.clarificationRequests?.map(r=>r.id)).toEqual(['other']);expect(result[0]!.content).toBe(message.content);expect(message.clarification).toBeDefined();
 expect(compositionMessages(source,new Set())).toBe(source);
});
