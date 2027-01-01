import { expect, it } from 'vitest';
import { attempt, clarify, restrictIntent, type JobKind } from './inferenceJob.js';
import { systemMessage } from './universalPrompt.js';

it('refuses unknown jobs, expired budgets and replayed instructions', () => {
  expect(() => attempt('other' as JobKind, [systemMessage()], [], 1)).toThrow();
  expect(() => attempt('interpret', [systemMessage()], [], 0)).toThrow();
  expect(() => attempt('revise', [systemMessage(), systemMessage()], [], 1)).toThrow();
  expect(() => attempt('clarify', [systemMessage()], [], 1)).toThrow();
});

it('retains independent questions and rejects conflicting field identities', () => {
  const first = {id:'a', prompt:'Which report?', kind:'general' as const, menuProvider:'choice' as const, options:[]};
  const second = {...first, id:'b', prompt:'Which section?'};
  const form = {success:true, clarificationRequests:[first, second]};
  expect(clarify(form)).toEqual(form);
  expect(clarify({...form, clarificationRequests:[first, {...second,id:'a'}]}).success).toBe(false);
});

it('narrows the repair schema without changing the registered capability', () => {
  const properties = {intent:{enum:['event_shorthand','workspace_action']}, action:{}, shorthand:{}};
  const tool = {type:'function' as const, function:{name:'submit',description:'menu',parameters:{properties}}};
  const [only] = restrictIntent([tool], 'submit', 'event_shorthand');
  expect(only?.function.parameters.properties).toEqual({intent:{enum:['event_shorthand']}, shorthand:{}});
  expect(properties.intent.enum).toHaveLength(2);
  expect(() => restrictIntent([tool], 'submit', 'unknown')).toThrow();
  expect(() => restrictIntent([], 'submit')).toThrow();
});
