import { projectIds } from '../PolicyBook.js'
import { policy } from './Compiler.js'
import { source, readable, publicFields, missing } from './Sources.js'
import type { Reliance } from './Reliance.js'
import { object } from '../../revisions/RecordRevisionService.js'

// A destination is mandatory for model reads. Unknown tasks never default to research.
export async function retrieve(service: Reliance, actor: string, destination: string, query: string) {
  const dest = await readable(service.ctx, actor, destination)
  if (!dest) missing()
  const s = service.journal.read(),
    p = object(dest.payload)
  const controlled =
    service.ctx.appConfig?.lab?.policyBundleId === 'POL-REGULATED' ||
    policy.controlledUses.includes(String(p.intendedUse)) ||
    ['planned-run', 'run', 'controlled-document'].includes(String(p.kind))
  const results = []
  for (const a of s.associations.values()) {
    if (a.input.destination !== destination || !a.input.passage || !(await service.current(s, a))) continue
    if (controlled && a.purpose !== 'execution') continue
    if (a.input.project && !projectIds(dest).includes(a.input.project)) continue
    if (
      a.input.instrument &&
      a.input.instrument !== object(p.instrumentRef).id &&
      a.input.instrument !== p.instrumentId
    )
      continue
    try {
      const doc = await source(service.ctx, s, actor, a.input.source)
      if (doc.withdrawn || !doc.model || (controlled && !doc.effective)) continue
      if (![a.input.passage, doc.title].some((v) => v.toLowerCase().includes(query.toLowerCase()))) continue
      results.push({ source: publicFields(doc), passage: a.input.passage, purpose: a.purpose, receipt: a.id })
    } catch {
      continue
    }
    if (results.length === 10) break
  }
  return results
}
