import { link, mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { RecordEnvelope } from '../types/RecordEnvelope.js'
import { object } from '../revisions/RecordRevisionService.js'
import { purposes, shareKinds, type Change, type PolicyState, type Rule, type Sharing } from './WorkspaceTypes.js'

const id = z.string().min(1).max(200)
export const ruleSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('sharing'),
    project: id,
    kind: z.enum(shareKinds),
    target: z.enum(['user', 'group']),
    principal: id,
    mode: z.enum(['default', 'required', 'discretionary']),
  }),
  z.strictObject({ type: z.literal('control'), project: id, purpose: z.enum(['*', ...purposes]), bundle: id }),
])
export function projectIds(record: RecordEnvelope): string[] {
  const p = object(record.payload)
  if (p.kind === 'study') return [record.recordId]
  return [
    ...new Set(
      [p.studyId, object(p.links).studyId, ...(Array.isArray(p.projectIds) ? p.projectIds : [])].filter(
        (key): key is string => typeof key === 'string' && !!key,
      ),
    ),
  ]
}

export const applies = (record: RecordEnvelope, scope: string) =>
  scope === '*' || projectIds(record).includes(scope)

export function matchingGrants(rules: Rule[], record: RecordEnvelope, mode: Sharing['mode']) {
  return rules.filter(
    (r): r is Sharing =>
      r.type === 'sharing' &&
      r.kind === object(record.payload).kind &&
      r.mode === mode &&
      applies(record, r.project),
  )
}

export function keyOf(rule: Rule) {
  return JSON.stringify(
    rule.type === 'sharing'
      ? [rule.type, rule.project, rule.kind, rule.target, rule.principal]
      : [rule.type, rule.project, rule.purpose],
  )
}
export function replaceRule(rules: Rule[], rule: Rule) {
  const others = rules.filter((r) => keyOf(r) !== keyOf(rule))
  if (rule.type === 'control' ? rule.bundle === 'inherit' : rule.mode === 'discretionary') return others
  return [...others, rule]
}
export function activeRules(state: PolicyState) {
  return state.changes
    .filter((c) => c.decision?.outcome === 'released')
    .sort((a, b) => a.base - b.base)
    .reduce<Rule[]>((rules, change) => replaceRule(rules, change.rule), [])
}

export const problem = (message: string, statusCode = 409) => Object.assign(new Error(message), { statusCode })

// Repository-local journal, outside generic record CRUD. Publish a fully written event with
// an exclusive hard link so concurrent reviewers cannot both advance the same sequence.
type Event = Change | { id: string; decision: NonNullable<Change['decision']> }
export class PolicyBook {
  constructor(private readonly directory: string) {}

  async read(): Promise<PolicyState> {
    let files: string[]
    try {
      files = await readdir(this.directory)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { version: 0, changes: [] }
      throw e
    }
    const state: PolicyState = { version: 0, changes: [] }
    const sequence = files.filter((f) => f.endsWith('.json')).sort()
    for (const [i, file] of sequence.entries()) {
      if (file !== this.name(i)) throw problem('Incomplete governance history.', 503)
      const event: Event = JSON.parse(await readFile(join(this.directory, file), 'utf8'))
      if ('rule' in event) {
        if (event.decision || event.base !== state.version) throw problem('Invalid proposal history.', 503)
        ruleSchema.parse(event.rule)
        state.changes.push(event)
      } else {
        const change = state.changes.find((c) => c.id === event.id)
        if (!change || change.decision || !event.decision || event.decision.actor === change.actor)
          throw problem('Invalid review history.', 503)
        change.decision = event.decision
        if (event.decision.outcome === 'released') {
          if (change.base !== state.version) throw problem('Stale policy in history.', 503)
          state.version++
        }
      }
    }
    return state
  }
  private name(index: number) {
    return String(index + 1).padStart(10, '0') + '.json'
  }
  async append(state: PolicyState, event: Event) {
    const index = state.changes.length + state.changes.filter((c) => c.decision).length
    await mkdir(this.directory, { recursive: true, mode: 0o700 })
    const temp = join(this.directory, randomUUID() + '.tmp')
    try {
      await writeFile(temp, JSON.stringify(event), { flag: 'wx', mode: 0o600, flush: true })
      await link(temp, join(this.directory, this.name(index)))
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST')
        throw problem('Concurrent review. Reload before continuing.')
      throw e
    } finally {
      await unlink(temp).catch(() => {})
    }
  }
}
