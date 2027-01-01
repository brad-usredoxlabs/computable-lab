import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { z } from 'zod'
import { parseCll, type Expression } from '../../cll/index.js'
import { contentHash } from '../../revisions/RecordRevisionService.js'
import { problem } from '../PolicyBook.js'
import { types } from '../../library/registry.js'

const names = z.record(z.string(), z.string())
const purpose = z.enum(['background', 'development', 'validation', 'execution'])
export const policy = z
  .strictObject({
    version: z.literal(1),
    classes: names,
    operations: names,
    fields: z.record(z.string(), purpose),
    purposes: z.record(
      purpose,
      z.object({ level: z.number().int(), obligation: z.enum(['allow', 'confirm', 'review', 'sign']) }),
    ),
    destinations: z.array(z.string()),
    controlledUses: z.array(z.string()),
  })
  .parse(parse(readFileSync(new URL('../../../../config/ingestion/governance.yaml', import.meta.url), 'utf8')))
export const catalog = { ...policy, documentTypes: Object.fromEntries(types) }
export const catalogHash = contentHash(catalog)
const key = z.string().trim().min(1).max(200)
export const useSchema = z.strictObject({
  source: key,
  destination: key,
  destination_field: key,
  passage: z.string().trim().min(1).max(3000).optional(),
  purpose: purpose.optional(),
  project: key.optional(),
  instrument: key.optional(),
})
export type Use = z.infer<typeof useSchema>
function invalid(message: string): never {
  throw problem(message, 422)
}
function literal(expr: Expression | null) {
  if (expr?.kind === 'unknown') return undefined
  if (expr?.kind === 'reference' || expr?.kind === 'string' || expr?.kind === 'name') return expr.value
  return invalid('Use literal references or a named unknown.')
}
export function compileSource(code: string, local: Record<string, string> = {}) {
  const ast = parseCll(code)
  let design = '',
    operation = '',
    project: string | undefined
  const slots: Record<string, string | undefined> = Object.create(null)
  const reports: unknown[] = []
  for (const s of ast.statements) {
    if (s.kind === 'use' && !design && !project) {
      project = s.project.value
      continue
    }
    if (s.kind === 'inspect') {
      const name = String(s.target)
      if (s.topic === 'TYPES') reports.push({ ...catalog.classes, ...local })
      else if (s.topic === 'OPERATIONS') reports.push(catalog.operations)
      else if (s.topic === 'DOCUMENT_TYPES') reports.push(catalog.documentTypes)
      else if (s.topic === 'TYPE' || s.topic === 'OPERATION') {
        const entries =
          s.topic === 'TYPE' ? { ...catalog.classes, ...catalog.documentTypes, ...local } : catalog.operations
        if (!Object.prototype.hasOwnProperty.call(entries, name)) invalid('Unknown governance descriptor.')
        reports.push({ name, description: entries[name], fields: policy.fields, purposes: policy.purposes })
      } else if (
        design &&
        name === design &&
        ['FACTS', 'UNRESOLVED', 'CONFLICTS', 'REQUIREMENTS', 'PLAN', 'INTENT', 'ASSUMPTIONS'].includes(s.topic)
      )
        reports.push(s.topic)
      else invalid('Unsupported inspection.')
      continue
    }
    if (s.kind === 'design' && !design) {
      design = s.name
      operation = s.operation.name
      if (
        !Object.prototype.hasOwnProperty.call(policy.operations, operation) ||
        s.operation.args.length ||
        s.requirements.length
      )
        invalid('Unsupported operation or constraint.')
      if (s.from) slots.source = literal(s.from)
      if (s.on) slots.destination = literal(s.on)
      for (const a of s.options) {
        if (!a.name || Object.prototype.hasOwnProperty.call(slots, a.name)) invalid('Use unique named options.')
        slots[a.name] = literal(a.value)
      }
      continue
    }
    if (
      s.kind === 'bind' &&
      design &&
      s.declaration === design &&
      Object.prototype.hasOwnProperty.call(slots, s.slot) &&
      slots[s.slot] === undefined
    ) {
      slots[s.slot] = literal(s.value)
      continue
    }
    invalid('Submit one proposed design. Inspection cannot apply effects.')
  }
  if (project) slots.project = project
  if (!design && !reports.length) invalid('Choose a class or operation to inspect.')
  return { operation, slots, reports, catalogHash }
}

export function requirements(
  input: Use,
  context: {
    reviewRequired?: boolean
    controlled: boolean
    effective: boolean
    scope: string
    issues: string[]
    signed: boolean
  },
) {
  const field = input.destination_field
  if (!Object.prototype.hasOwnProperty.call(policy.fields, field)) invalid('Unknown destination field.')
  const minimum = policy.fields[field]!
  const declared = input.purpose ?? minimum
  const actual = policy.purposes[declared].level < policy.purposes[minimum].level ? minimum : declared
  const purpose =
    (context.reviewRequired && policy.purposes[actual].level < 2) ||
    (context.controlled && actual === 'development')
      ? 'validation'
      : actual
  const issues = [...context.issues]
  if (purpose === 'execution' && !context.effective)
    issues.push('Execution needs an effective controlled document.')
  const required = policy.purposes[purpose].obligation
  if (['sign', 'review'].includes(required) && !context.signed) issues.push('Signed review is unavailable.')
  const questions = []
  if (!input.passage) questions.push({ slot: 'passage', text: 'Which exact passage supports this use?' })
  if (!input.purpose && minimum !== 'background')
    questions.push({
      slot: 'purpose',
      text: 'Does this source supply the value, or is it only background? For background, move it to a citation.',
    })
  const obligation = issues.length ? 'prohibited' : questions.length ? 'clarify' : required
  return {
    purpose,
    obligation,
    questions,
    issues,
    scope: context.scope,
    authority: required === 'sign' ? 'approver' : required === 'review' ? 'reviewer' : 'author',
    reason:
      purpose !== declared
        ? 'The destination requires stronger evidence than the declared purpose.'
        : policy.operations.associate_source,
    allowed: obligation === 'allow',
  }
}
