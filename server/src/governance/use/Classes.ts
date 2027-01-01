import { z } from 'zod'
import { types } from '../../library/registry.js'
import type { Snapshot } from './Journal.js'
import { catalogHash, policy } from './Compiler.js'
import { contentHash } from '../../revisions/RecordRevisionService.js'

// Deliberately bounded composition. A new class may raise a parameter or
// citation to reviewed reliance. It cannot waive another class's checks.
export const classRequest = z.strictObject({
  action: z.literal('class'),
  description: z.string().trim().min(1).max(1000),
  examples: z.string().trim().min(1).max(2000),
  name: z.string().regex(/^lab_[a-z][a-z0-9_]{1,60}$/),
  documentType: z.string().refine((t) => types.has(t)),
  field: z.enum(['citation', 'parameter']),
})
export type Rule = Omit<z.infer<typeof classRequest>, 'action'> & {
  status: 'proposed' | 'active' | 'dismissed' | 'retired'
  id: string
  author: string
  reviewer?: string
}
export function rules(s: Snapshot) {
  const map = new Map<string, Rule>()
  for (const {
    event: { change },
  } of s.rows)
    if (change.kind === 'proposal') map.set(change.value.id, change.value)
  return [...map.values()]
}
export function matches(r: Rule, type: string, field: string) {
  return r.documentType === type && r.field === field
}
export function impact(s: Snapshot, r: Rule) {
  const affected = [...s.associations.values()].filter((a) =>
    matches(r, s.publications.get(a.input.source)?.documentType ?? '', a.input.destination_field),
  )
  return {
    digest: contentHash([catalogHash, r, s.head]),
    tests: [
      { type: r.documentType, field: r.field, minimum: 'validation' },
      { type: r.documentType, field: r.field === 'citation' ? 'parameter' : 'citation', minimum: 'unchanged' },
    ],
    count: affected.length,
    base: policy.fields[r.field],
  }
}
