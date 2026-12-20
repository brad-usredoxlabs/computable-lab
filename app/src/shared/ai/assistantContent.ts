import type {AiStreamEvent} from '../../types/ai'

/** One current status in the bubble; the full event trail stays inspectable. */
export function buildAssistantContent(events: AiStreamEvent[]): string {
  let modelText = ''
  const parts: string[] = []
  let status = ''
  let finished = false

  for (const ev of events) {
    switch (ev.type) {
      case 'text_delta':
        modelText += ev.delta
        break
      case 'status':
        status = ev.message
        break
      case 'thinking':
        break
      case 'tool_call':
        break
      case 'tool_result':
        break
      case 'draft':
        parts.push(
          `Drafted ${ev.events.length} event${ev.events.length !== 1 ? 's' : ''}${
            ev.notes?.length ? ': ' + ev.notes.join('; ') : ''
          }`
        )
        break
      case 'done':
        finished = true
        if (ev.result.error) {
          parts.push(`Error: ${ev.result.error}`)
        }
        const notes = ev.result.notes ?? []
        if (notes.join('\n').trim() !== modelText.trim()) {
          parts.push(...notes.filter(note => note.trim() !== modelText.trim()))
        }
        if ((ev.result.clarificationNeeded ?? '').trim().length > 0 && modelText.length === 0) {
          // Plain-text answer that didn't come through as streaming chunks
          // (e.g. doc-discussion turn). Surface it as the message body.
          modelText = ev.result.clarificationNeeded ?? ''
        }
        if (!ev.result.error && (ev.result.events ?? []).length === 0 && modelText.length === 0 && (ev.result.notes ?? []).length === 0) {
          parts.push('No events generated.')
        }
        break
      case 'error':
        finished = true
        parts.push(`Error: ${ev.message}`)
        break
      case 'pipeline_diagnostics':
        // Diagnostics are rendered as a separate system message, not appended here.
        break
    }
  }

  // Model text (streamed) comes first; summary lines after.
  const sections: string[] = []
  if (modelText.length > 0) sections.push(modelText)
  if (parts.length > 0) sections.push(parts.join('\n'))

  return sections.join('\n\n') || (!finished && status) || 'Thinking...'
}
