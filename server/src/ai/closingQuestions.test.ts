import {expect,it} from 'vitest'
import {closingQuestions,savedAnswerQuestions} from './closingQuestions.js'

it('preserves citations and supporting text and separates explicit closing questions',()=>{
 const cite='[source:'+'a'.repeat(64)+']'
 const input='Found it. '+cite+'\n\n**To proceed, tell me:**\n- Which file should I use? (Select one.)\n- If needed, create one first.\n2. What title do you prefer?'
 const result=closingQuestions(input,'m')
 expect(result?.clarificationNeeded).toBe('Found it. '+cite+'\n\n(Select one.)\n- If needed, create one first.')
 expect(result?.clarificationRequests).toMatchObject([{id:'answer-question-m-1',prompt:'Which file should I use?'},{id:'answer-question-m-2',prompt:'What title do you prefer?'}])
})
it.each(['How does it work?','Please confirm:\n- It is ready.', '~~~\nTell me:\nWhich file?\n~~~','Tell me:\n> Which file?'])('leaves discussion and examples intact',text=>{
 expect(closingQuestions(text,'m')).toBeUndefined()
})
it('never reinterprets an existing form or a different intent',()=>{
 const turn={messageId:'m',capture:{tools:[{type:'tool_call',toolName:'agent_intent',intent:'answer'}]},delivery:{result:{success:true,notes:['Tell me:\nWhich file?'],clarificationRequests:[{}]}}}
 expect(savedAnswerQuestions(turn)).toBeUndefined()
 turn.delivery.result.clarificationRequests=[]
 turn.capture.tools[0]!.intent='workspace_action'
 expect(savedAnswerQuestions(turn)).toBeUndefined()
})

it('recognizes a standalone closing choice without treating conversational offers as required input',()=>{
 expect(closingQuestions('There are two matches.\n\nWhich one should I use?', 'm')?.clarificationRequests[0]?.prompt).toBe('Which one should I use?')
 expect(closingQuestions('Would you like me to explain?', 'm')).toBeUndefined()
})
