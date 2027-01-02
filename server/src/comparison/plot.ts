import { object } from '../revisions/RecordRevisionService.js'
import type { compare } from './compare.js'

export function plot(result: NonNullable<Awaited<ReturnType<typeof compare>>>) {
  const { interval, scientific, control } = result
  const { reading, lower, upper, include_lower, include_upper, relation, distance, unit } = object(
    result.output,
  )
  const [x, l, u] = [Number(reading), Number(lower), Number(upper)] as const
  const min = Math.min(x, l),
    max = Math.max(x, u)
  const scale = Math.max(Math.abs(min), Math.abs(max))
  const position = (n: number) => Math.round((32 * (n / scale - min / scale)) / (max / scale - min / scale))
  const start = position(l),
    end = position(u)
  const left = include_lower ? '[' : '(',
    right = include_upper ? ']' : ')'
  const axis = ' '.repeat(start) + left + '─'.repeat(Math.max(0, end - start - 1)) + right
  const marker = ' '.repeat(position(x)) + '▲'
  const distanceText = relation === 'within' ? '' : ` · distance ${distance} ${unit}`
  const label = `${interval} · ${x} ${unit} ${relation} ${left}${l}, ${u}${right} ${unit}${distanceText}`
  const edition = result.pins.find(pin => pin.recordId === interval)!.revision.slice(0, 12)
  const caption = [scientific.applicability, ...scientific.warnings, control.limits,
    `${result.locator} (${edition})`].join(' · ')
  return { label, chart: axis + '\n' + marker, caption }
}
