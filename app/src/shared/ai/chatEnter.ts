export const chatEnterHint = 'Enter for a new line. Press Enter twice quickly to send. Shift+Enter always adds a new line.'

// Keep the original draft so the first tap's line break never changes the
// message, even when the cursor was in the middle of a paragraph.
export function createChatEnter() {
  let first: { time: number, caret: number, draft: string } | undefined
  return {
    reset() { first = undefined },
    press(event: KeyboardEvent, caret: number, draft: string, enabled: boolean) {
      const previous = first
      first = undefined
      if (event.key !== 'Enter' || event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
          event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return
      if (enabled && !event.repeat && draft.trim()) {
        if (previous && caret === previous.caret + 1 && event.timeStamp >= previous.time &&
            event.timeStamp - previous.time <= 350) {
          return { send: previous.draft }
        }
        first = { time: event.timeStamp, caret, draft }
      }
      return { send: undefined }
    },
  }
}
