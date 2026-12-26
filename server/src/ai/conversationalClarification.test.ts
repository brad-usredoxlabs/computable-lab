import { expect, it } from 'vitest';
import { conversationalReply } from './conversationalClarification.js';
import { clarificationText } from './clarificationText.js';

it('keeps statements and hides legacy escalation without inventing a match',()=>{
  const questions=[{kind:'material',prompt:'Unknown noun',absence:{mention:'Blue'}}];
  expect(clarificationText(questions,'I found two possibilities.')).toBe('I found two possibilities.');
  expect(clarificationText(questions,'clarification_loop: debug')).not.toContain('debug');
  expect(clarificationText(questions)).toContain('Blue');
});
it('accepts complete prose only during a read-only continuation',()=>{
  const reply=(args:unknown)=>conversationalReply({index:0,finish_reason:'tool_calls',message:{
    role:'assistant',content:null,tool_calls:[{id:'c',type:'function',function:{name:'agent_intent',arguments:JSON.stringify(args)}}]}});
  expect(reply({intent:'answer',text:'Found two.'})).toBe('Found two.');
  expect(reply({intent:'answer',text:'Done',action:{}})).toBeUndefined();
  expect(reply({intent:'event_shorthand',text:'Done'})).toBeUndefined();
  expect(conversationalReply({index:0,finish_reason:'length',message:{role:'assistant',content:'partial'}})).toBeUndefined();
});
