import { expect, it } from 'vitest'
import { createChatEnter } from './chatEnter'

function key(timeStamp: number, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', {key: 'Enter', ...init})
  Object.defineProperty(event, 'timeStamp', {value: timeStamp})
  return event
}

it('sends the original draft once, including when the first newline was mid-sentence', () => {
  const enter = createChatEnter()
  expect(enter.press(key(0), 2, 'abcd', true)?.send).toBeUndefined()
  expect(enter.press(key(350), 3, 'ab\ncd', true)?.send).toBe('abcd')
  expect(enter.press(key(400), 4, 'ab\n\ncd', true)?.send).toBeUndefined()
})

it('leaves slow taps, blank messages and disabled composers alone', () => {
  const enter = createChatEnter()
  enter.press(key(0), 1, 'a', true)
  expect(enter.press(key(351), 2, 'a\n', true)?.send).toBeUndefined()
  expect(enter.press(key(400), 3, 'a\n\n', false)?.send).toBeUndefined()
  enter.press(key(450), 0, ' ', true)
  expect(enter.press(key(500), 1, '\n ', true)?.send).toBeUndefined()
})

it.each([{shiftKey:true}, {ctrlKey:true}, {isComposing:true}, {repeat:true}, {key:'a'}])(
  'cancels the gesture on %o', init => {
    const enter = createChatEnter()
    enter.press(key(0), 1, 'a', true)
    expect(enter.press(key(100, init), 2, 'a\n', true)?.send).toBeUndefined()
    expect(enter.press(key(200), 3, 'a\n\n', true)?.send).toBeUndefined()
  })
