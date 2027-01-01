import { expect, it } from 'vitest'
import { procedureQuery, titleKey } from './procedureQuery.js'

it('matches a human title to the saved filename independent of punctuation and word spacing', () => {
  const filename = 'examplelabs-sample-prep.md'
  expect(procedureQuery('Attach the Example Labs sample prep protocol')).toBe(titleKey(filename))
  expect(procedureQuery('Please use "' + filename + '" for this run.')).toBe(titleKey(filename))
  expect(procedureQuery('Use the protocol I just uploaded')).toBe('')
})
it.each([
  'Open the protocol workbench',
  'How do I use the protocol?',
  'Use a protocol and then run it',
  'Attach the protocol to RUN-OTHER',
  'Load an arbitrary file',
])('keeps other intents in chat: %s', (input) => {
  expect(procedureQuery(input)).toBeUndefined()
})
