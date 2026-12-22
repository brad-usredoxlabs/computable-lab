import {expect,it} from 'vitest'
import {parseAgentIntentArgs} from '../ai/submitSuggestionTool.js'
import {parseShorthandForChat} from '../ai/shorthandChat.js'
import {patterns,draftPatterns} from './DraftPatterns.js'
import {patternMatches,exampleContext} from './ExampleRetrieval.js'

it.each(patterns)('parses $id and checks its retrieval and outcome',pattern=>{
  const intent=parseAgentIntentArgs(pattern.response)
  expect(intent.intent).toBe(pattern.response.intent)
  expect(pattern.validation.trim()).not.toBe('')
  expect(pattern.expected.trim()).not.toBe('')
  expect(patterns.filter(p=>p.id===pattern.id)).toHaveLength(1)
  expect(draftPatterns(pattern.title)).toContain(pattern)
  const context=exampleContext(patternMatches({prompt:pattern.title,projectId:'project',taskId:'test',surface:'analysis',planning:false}))
  expect(context.refs.map(ref=>ref.id)).toContain(pattern.id)
  expect(context.text).toContain(pattern.expected)
  if(typeof pattern.response.shorthand==='string'){
    const doc=parseShorthandForChat(pattern.response.shorthand)
    if(pattern.id==='builtin-repair')expect(doc.actions[0]).toMatchObject({action:'create_container',labware:'Demo plate'})
    else expect(doc.actions[0]).toMatchObject({action:'serial_dilution',points:5})
  }
})
it('filters by objective type and keeps unrelated requests clear',()=>{
  expect(draftPatterns('Open the plate layout view','navigation').map(p=>p.id)).toEqual(['builtin-navigation'])
  expect(draftPatterns('Open the plate layout view','answer')).toEqual([])
  expect(draftPatterns('Find an article about microscopy')).toEqual([])
})
