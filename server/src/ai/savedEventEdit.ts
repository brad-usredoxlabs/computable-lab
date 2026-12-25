// A proposal carries no replacement graph or authority to write. Resolve the
// selector against the turn's saved graph revision at review time.
export type SavedEventEdit = {
  graphId: string
  operation: 'delete' | 'update' | 'undo_batch'
  target?: string
  field?: 'duration' | 'temperature' | 'volume' | 'notes'
  value?: string
}

export function editCommand(prompt: string) {
  const text = prompt
    .trim()
    .replace(/^please\s+/i, '')
    .replace(/^(?!.*\bnotes\b)(.+)[.!]$/i, '$1')
  if (/^(?:undo|roll\s*back) (?:the )?last (?:accepted |ai )*(?:event )?batch$/i.test(text))
    return { operation: 'undo_batch' }
  const remove =
    /^(?:delete|remove|undo|roll\s*back) (?:the )?((?:last|latest|previous) (?:event|incubation|incubate|transfer|dispense|aspirate|mix|wash|read|add_material|move_labware)(?: event)?|event #?\d+|(?:event )?evt-[\w-]+)$/i.exec(
      text,
    )
  if (remove) return { operation: 'delete', target: remove[1] }
  const update =
    /^(?:set|change|update|fix|correct) (?:the )?(?:missing )?(duration|time|temperature|volume|notes) (?:on|for|of) (?:the )?(.+?) (?:to|=) (.+)$/i.exec(
      text,
    )
  if (update)
    return {
      operation: 'update',
      target: update[2],
      field: update[1]!.toLowerCase().replace(/^time$/, 'duration'),
      value: update[3],
    }
  const direct =
    /^(?:set|change|update|fix|correct) (?:the )?(.+?) (duration|time|temperature|volume|notes) (?:to|=) (.+)$/i.exec(
      text,
    )
  if (direct && /^(?:event |evt-|last |latest |previous )/i.test(direct[1]!))
    return {
      operation: 'update',
      target: direct[1],
      field: direct[2]!.toLowerCase().replace(/^time$/, 'duration'),
      value: direct[3],
    }
  return undefined
}

export function proposeSavedEdit(graphId: string | undefined, raw: unknown) {
  const fail = (error: string) => ({ success: false, error })
  if (!graphId) return fail('Open the saved event graph to review this edit.')
  const { operation, target, field, value } = (raw ?? {}) as Partial<SavedEventEdit>
  if (operation !== 'undo_batch' && operation !== 'update' && operation !== 'delete')
    return fail('Choose delete, update or undo batch.')
  const edit: SavedEventEdit = { graphId, operation }
  if (operation !== 'undo_batch') {
    if (typeof target !== 'string' || !target.trim())
      return fail('Specify the event ID, event number or last event.')
    edit.target = target.trim().replace(/^event\s+(?=evt-)/i, '')
  }
  if (operation === 'update') {
    if (
      !field ||
      !['duration', 'temperature', 'volume', 'notes'].includes(field) ||
      typeof value !== 'string' ||
      !value.trim()
    )
      return fail('Specify a duration, temperature, volume or note and its replacement value.')
    edit.field = field
    edit.value = value.trim()
  }
  return {
    success: true,
    savedEventEdit: edit,
    notes: ['Review the proposed change to the saved plan. No events have changed.'],
  }
}
