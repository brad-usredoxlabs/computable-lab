import type { PlateEvent } from '../types/events'
import type { SavedEventEdit } from '../../../server/src/ai/savedEventEdit'

type Event = PlateEvent & { provenance?: { actor?: string; actionGroupId?: string } }
export function acceptedBatch(events: Event[]) {
  const group = 'accepted-' + events.length + '-' + events[0]?.eventId
  return events.map((e) =>
    e.provenance?.actor === 'ai-agent' && e.provenance.actionGroupId === 'compiler-draft'
      ? { ...e, provenance: { ...e.provenance, actionGroupId: group } }
      : e,
  )
}

function select(events: Event[], target: string) {
  const exact = events.findIndex((e) => e.eventId === target)
  if (exact >= 0) return exact
  const number = /^event #?(\d+)$/i.exec(target)
  if (number) return Number(number[1]) - 1
  const last = /^(?:last|previous|latest) ([\w-]+)(?: event)?$/i.exec(target)
  if (!last) return -1
  const kind = last[1]!.toLowerCase().replace(/^incubation$/, 'incubate')
  for (let i = events.length - 1; i >= 0; i--)
    if (kind === 'event' || events[i]?.event_type === kind) return i
  return -1
}

function patch(event: Event, { field, value }: SavedEventEdit): Event {
  if (!value) throw Error('Specify the replacement value.')
  if (field === 'notes') return { ...event, notes: value }
  const d = { ...event.details } as Record<string, unknown>
  const match = /^(-?\d+(?:\.\d+)?)\s*([°a-zµμ]+)$/i.exec(value)
  const n = Number(match?.[1])
  const unit = match?.[2]?.toLowerCase()
  if (!Number.isFinite(n)) throw Error('Provide a number and unit.')
  if (
    event.event_type === 'incubate' &&
    field === 'duration' &&
    n > 0 &&
    /^(?:s|sec(?:ond)?s?|m|min(?:ute)?s?|h|hr?s?|hours?)$/.test(unit!)
  ) {
    d.duration = value
  } else if (event.event_type === 'incubate' && field === 'temperature' && /^°?c$/.test(unit!)) {
    d.temperature = typeof d.temperature === 'number' ? n : { value: n, unit: 'C' }
  } else if (
    field === 'volume' &&
    n > 0 &&
    /^(?:[uµμm]l)$/.test(unit!) &&
    ('volumeUl' in d || 'volume' in d)
  ) {
    const ul = unit === 'ml' ? n * 1000 : n
    if (!Number.isFinite(ul)) throw Error('Invalid volume.')
    if ('volumeUl' in d) d.volumeUl = ul
    if ('volume' in d) d.volume = { value: ul, unit: 'uL' }
  } else throw Error('Unsupported field or unit for this event. Use a positive duration, °C, µL or mL.')
  return { ...event, details: d as PlateEvent['details'] }
}

export function savedEventPlan(
  graph: Record<string, unknown>,
  edit: SavedEventEdit,
  previous: string[] = [],
) {
  if (!['delete', 'update', 'undo_batch'].includes(edit.operation)) throw Error('Unknown event operation.')
  const { events: raw, ...metadata } = graph
  const events = raw as Event[]
  if (
    !Array.isArray(events) ||
    !events.length ||
    events.some((e) => !e.eventId) ||
    new Set(events.map((e) => e.eventId)).size !== events.length
  )
    throw Error('A saved plan with unique event IDs is required.')
  let start = select(events, edit.target ?? '')
  let count = 1
  if (edit.operation === 'undo_batch') {
    const group = events.at(-1)?.provenance?.actionGroupId
    const ids = group?.startsWith('accepted-')
      ? events.filter((e) => e.provenance?.actionGroupId === group).map((e) => e.eventId)
      : previous
    count = ids.length
    start = events.length - count
    if (
      (group?.startsWith('accepted-') && group !== 'accepted-' + count + '-' + ids[0]) ||
      !count ||
      start < 0 ||
      events.slice(start).some((e, i) => e.eventId !== ids[i] || e.provenance?.actor !== 'ai-agent')
    )
      throw Error('Cannot verify the last accepted batch. Specify a single event by ID.')
  }
  if (!events[start]) throw Error('No matching event. Specify an event ID or event number.')
  const before = events.slice(start, start + count)
  const later = events.slice(start + count)
  const ids = new Set(before.map((e) => e.eventId))
  function references(value: unknown): boolean {
    if (typeof value === 'string') return ids.has(value)
    return (
      !!value &&
      typeof value === 'object' &&
      Object.entries(value).some(([k, v]) => ids.has(k) || references(v))
    )
  }
  if (
    before.some((e) => e.at) ||
    references(metadata) ||
    references(events.filter((e) => !ids.has(e.eventId)))
  )
    throw Error('This event has execution data or linked references. Review those links before editing.')
  if (
    edit.operation !== 'update' &&
    later.length &&
    before.some((e) => /move|place|remove/.test(e.event_type))
  )
    throw Error('Review later events before removing a placement or move.')
  const after = edit.operation === 'update' ? [patch(before[0]!, edit)] : []
  if (JSON.stringify(before) === JSON.stringify(after)) throw Error('The saved event already has this value.')
  return { before, after, later, start, next: [...events.slice(0, start), ...after, ...later] }
}
