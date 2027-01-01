import { AsyncLocalStorage } from 'node:async_hooks'
import type { RecordEnvelope } from '../../store/types.js'
import { object, contentHash } from '../../revisions/RecordRevisionService.js'
import type { Reliance } from './Reliance.js'
import { problem } from '../PolicyBook.js'
import { policy } from './Compiler.js'
import { source, readable, missing, visible } from './Sources.js'

const start = new AsyncLocalStorage<{ actor: string; id: string; token: string; hash: string }>()
export function authorizeStart<T>(actor: string, token: string, record: RecordEnvelope, fn: () => Promise<T>) {
  return start.run({ actor, id: record.recordId, token, hash: contentHash(record.payload) }, fn)
}
export function references(payload: unknown) {
  const found = new Set<string>()
  function scan(v: unknown, field: string) {
    if (typeof v === 'string') {
      for (const m of v.matchAll(/\bLIB-[0-9a-f-]{36}\b/gi)) found.add(m[0] + '|' + field)
    } else if (Array.isArray(v)) v.forEach((x) => scan(x, field))
    else if (v && typeof v === 'object')
      for (const [k, x] of Object.entries(v))
        scan(
          x,
          /criter|limit|threshold/i.test(k)
            ? 'acceptance_criterion'
            : /parameter|setting/i.test(k)
              ? 'parameter'
              : /instruction/i.test(k)
                ? 'instruction'
                : field,
        )
  }
  scan(payload, 'citation')
  return [...found].map((k) => {
    const [source, field] = k.split('|')
    return { source: source!, destination_field: field! }
  })
}
export async function runGate(
  service: Reliance,
  run: RecordEnvelope,
  actor: string,
  purpose: string,
  regulated: boolean,
) {
  const ctx = service.ctx
  const s = service.journal.read()
  const required = regulated || policy.controlledUses.includes(purpose)
  const p = object(run.payload)
  const plan = object(p.plannedRunRef).id
  if (required && (!plan || !purpose))
    throw problem('Controlled use requires an intended use and linked plan.', 422)
  if (required) {
    const linked = typeof plan === 'string' && (await ctx.store.get(plan))
    if (!linked || object(linked.payload).kind !== 'planned-run')
      throw problem('A controlled run needs a valid planned run.')
  }
  const seen = new Set<string>()
  let covered = false
  async function visit(r: RecordEnvelope) {
    if (seen.has(r.recordId)) return
    if (seen.size >= 64) throw problem('Method dependency limit reached.')
    seen.add(r.recordId)
    const data = object(r.payload)
    const all = [...s.associations.values()].filter(
      (a) => a.input.destination === r.recordId && a.purpose !== 'background' && a.status !== 'withdrawn',
    )
    const valid = []
    for (const a of all) {
      if (a.status === 'pending') throw problem('An unresolved source review blocks this use.')
      if (!(await service.current(s, a))) continue
      const doc = await source(ctx, s, actor, a.input.source)
      if (doc.withdrawn) missing()
      if (a.input.project && a.input.project !== p.studyId && a.input.project !== object(p.links).studyId) continue
      if (
        a.input.instrument &&
        a.input.instrument !== object(p.instrumentRef).id &&
        a.input.instrument !== p.instrumentId
      )
        continue
      valid.push(a)
      if (
        r.recordId === plan &&
        a.purpose === 'execution' &&
        a.input.destination_field === 'instruction' &&
        doc.effective
      )
        covered = true
    }
    for (const a of all) {
      if (a.status === 'declined') continue
      if (
        !valid.some(
          (v) =>
            v.input.source === a.input.source &&
            v.input.destination_field === a.input.destination_field &&
            policy.purposes[v.purpose as keyof typeof policy.purposes].level >=
              policy.purposes[a.purpose as keyof typeof policy.purposes].level,
        )
      )
        throw problem('A reference is stale, restricted or outside its approved scope.')
    }
    for (const ref of references(data)) {
      if (
        ref.destination_field !== 'citation' &&
        !valid.some((a) => a.input.source === ref.source && a.input.destination_field === ref.destination_field)
      )
        throw problem('Review a method reference before execution.')
    }
    for (const k of [
      'plannedRunRef',
      'protocolRef',
      'sourceRef',
      'localProtocolRef',
      'inherits_from',
      'methodEventGraphId',
      'plannedEventGraphId',
      'protocolRevisionRef',
    ]) {
      const ref = data[k],
        id = typeof ref === 'string' ? ref : object(ref).id
      if (typeof id !== 'string') continue
      const next = await ctx.store.get(id)
      if (!next) {
        if (required) throw problem('Unavailable method dependency.')
        continue
      }
      if (object(next.payload).kind === 'record-revision') {
        const original = await ctx.store.get(String(object(next.payload).sourceRecordId))
        if (!original || contentHash(original.payload) !== object(next.payload).contentHash)
          throw problem('Method revision changed. Recheck source reliance.')
        await visit(original)
      } else await visit(next)
    }
  }
  await visit(run)
  if (required && !covered)
    throw problem('Sign an applicable effective instruction for this plan before controlled execution.')
  if (s.head !== service.journal.read().head)
    throw problem('Reference decisions changed. Recheck before starting.')
}
export async function checkWrite(service: Reliance, record: RecordEnvelope, prior?: RecordEnvelope) {
  const next = object(record.payload),
    before = object(prior?.payload)
  if (next.kind === 'run' && next.status === 'in_progress' && before.status !== 'in_progress') {
    const ticket = start.getStore()
    if (
      !ticket ||
      ticket.id !== record.recordId ||
      ticket.hash !== contentHash(record.payload) ||
      !prior ||
      (await service.ctx.sessionStore.resolve(ticket.token)) !== ticket.actor
    )
      throw problem('Use the verified run start workflow.', 403)
    const regulated = service.ctx.appConfig?.lab?.policyBundleId === 'POL-REGULATED'
    await runGate(service, prior, ticket.actor, String(next.intendedUse ?? ''), regulated)
  }
  if (next.kind === 'controlled-document' && next.state === 'effective' && before.state === 'approved') {
    const s = service.journal.read()
    const related = [...s.associations.values()].filter(
      (a) =>
        a.input.destination === record.recordId &&
        a.purpose !== 'background' &&
        !['declined', 'withdrawn'].includes(a.status),
    )
    const valid = []
    for (const a of related) if (await service.current(s, a)) valid.push(a)
    for (const a of related)
      if (
        !valid.some(
          (v) =>
            v.input.source === a.input.source &&
            v.input.destination_field === a.input.destination_field &&
            v.purpose === a.purpose &&
            v.authority !== 'author',
        )
      )
        throw problem('Review outstanding document dependencies before release.')
    for (const ref of references(next))
      if (!valid.some((v) => v.input.source === ref.source && v.authority !== 'author'))
        throw problem('Unreviewed document reference.')
  }
}
export async function suggestions(service: Reliance, actor: string, destination: string) {
  if (process.env.CL_LIBRARY_SUGGESTIONS === 'off') return []
  const dest = await readable(service.ctx, actor, destination)
  if (!dest) missing()
  const s = service.journal.read()
  const out = []
  const refs = references(dest.payload)
  const text = JSON.stringify(dest.payload).toLowerCase()
  for (const p of s.publications.values()) {
    if (p.withdrawn || !(await visible(service.ctx, actor, p)) || refs.some((r) => r.source === p.id)) continue
    const signals = [p.identifier, p.title, ...p.text.split(/[.\n]/).filter((x) => x.trim().length >= 45)].map(
      (x) => x.trim().toLowerCase(),
    )
    const match = signals.find((x) => x.length >= 10 && text.includes(x))
    if (!match) continue
    const pos = text.indexOf(match)
    const around = text.slice(Math.max(0, pos - 140), pos + match.length + 140)
    const field = /acceptance|criterion|criteria|threshold|tolerance|limit/.test(around)
      ? 'acceptance_criterion'
      : /parameter|setting|value/.test(around)
        ? 'parameter'
        : 'citation'
    refs.push({ source: p.id, destination_field: field })
  }
  for (const ref of refs) {
    try {
      const doc = await source(service.ctx, s, actor, ref.source)
      const prior = [...s.associations.values()].filter(
        (a) =>
          a.input.destination === destination &&
          a.input.source === doc.id &&
          a.input.destination_field === ref.destination_field,
      )
      if (prior.some((a) => a.status === 'pending')) continue
      if ((await Promise.all(prior.map((a) => service.current(s, a)))).some(Boolean)) continue
      out.push({
        ...ref,
        title: doc.title,
        question: prior.length
          ? 'The evidence or its scope changed. Is this still applicable?'
          : ref.destination_field === 'citation'
            ? 'Is this background, or does it supply a method value?'
            : 'Does this source determine the ' + ref.destination_field.replaceAll('_', ' ') + '?',
      })
    } catch {
      continue
    }
  }
  return out
}
