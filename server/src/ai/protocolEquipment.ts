import type { AppContext } from '../server.js'
import type { AgentResult, EditorContext } from './types.js'
import type { ScientistIntent } from '../compiler/scientistIntent/types.js'
import { object } from '../revisions/RecordRevisionService.js'
import { defaultScientistIntentVocabulary } from '../compiler/scientistIntent/vocabulary.js'

const rows = (value: unknown) => (Array.isArray(value) ? value.map(object) : [])
// Only the controller can supply this evidence. Never trust browser excerpts or model notes.
const evidence = Symbol('attached protocol equipment')
type Evidence = { protocolId: string; revision: string; steps: ReturnType<typeof equipmentSteps> }
type Context = EditorContext & { [evidence]?: Evidence }

export function equipmentSteps(protocol: unknown, candidate: unknown, source: string) {
  const payload = object(protocol)
  const roles = rows(object(payload.roles).instrumentRoles)
  return rows(payload.steps).flatMap((step) => {
    const intent = object(step.intent)
    const matches = rows(object(candidate).steps).filter((s) => s.id === step.stepId)
    const quote = matches.length === 1 ? matches[0]?.sourceText : undefined
    const verified = typeof quote === 'string' && quote.trim() && source.includes(quote) ? quote : ''
    return roles.flatMap((role) => {
      const { roleId, description } = role
      if (
        typeof roleId !== 'string' ||
        typeof description !== 'string' ||
        !description.trim() ||
        !rows(intent.materialNeeds).some((m) => m.need === roleId)
      )
        return []
      return [{ roleId, name: description.trim(), stepId: step.stepId, kind: step.kind, quote: verified }]
    })
  })
}

export async function loadProtocolEquipment(ctx: AppContext, actor: string, context: Context) {
  const { runId, attachedProtocol: attached } = context
  if (!runId || !attached?.revisionRef?.id) return
  const { readRunProtocolView } = await import('../protocol/RunProtocolView.js')
  const view = await readRunProtocolView(ctx, actor, runId, attached.recordId)
  if (view.localProtocol || view.revisionRef?.id !== attached.revisionRef.id) return
  const payload = object(view.protocol.payload)
  const id = object(object(payload.source).ingestion).candidateId
  const candidate = typeof id === 'string' ? await ctx.store.get(id) : undefined
  const readable = candidate && (await ctx.authorizationService.canAccess(actor, 'read', candidate))
  context[evidence] = {
    protocolId: view.protocolId,
    revision: view.revisionRef.id,
    steps: equipmentSteps(payload, readable ? candidate.payload : null, view.sourceContext?.text ?? ''),
  }
}

export function groundEquipment(context: Context, doc: ScientistIntent, verified = context[evidence]) {
  const action = doc.actions[0]
  if (!verified || doc.actions.length !== 1 || !action) return
  const fields = defaultScientistIntentVocabulary()
    .argContracts(action.action)
    .filter((c) => c.domain === 'instrument')
  const argument = fields[0]?.name
  if (!argument || fields.length !== 1) return
  const value = object(action)[argument]
  const matches = verified.steps.filter(
    (s) => s.kind === action.action && (value === s.roleId || value === s.name),
  )
  const role = matches[0]
  if (!role || matches.length !== 1) return
  return {
    role,
    argument,
    protocolId: verified.protocolId,
    revision: verified.revision,
    doc: { ...doc, actions: [{ ...action, [argument]: role.name }] },
  }
}

export function proposeEquipment(
  context: Context,
  grounded: ReturnType<typeof groundEquipment>,
  result: AgentResult,
) {
  const deck = context.activeDeckScope
  if (
    !grounded ||
    !context.runId ||
    deck?.runId !== context.runId ||
    !deck.allowedSurfaces.includes('lawn') ||
    !result.success ||
    result.error ||
    result.events?.length ||
    result.recordCreations?.length ||
    result.alsoPlace
  )
    return
  const { role, argument, protocolId, revision } = grounded
  const request = result.clarificationRequests?.find((q) => {
    const f = q.unresolvedFact,
      loc = f?.actionLocation
    if (!f || f.candidates?.some((c) => c.ref)) return false
    // Similar vocabulary concepts cannot identify a piece of equipment in this lab.
    const conceptsOnly =
      f.reason === 'ambiguous-noun' &&
      f.candidates?.length &&
      f.candidates.every((c) => object(c).referentLevel === 'concept')
    return (
      (f.reason === 'unknown-noun' || conceptsOnly) &&
      f.label === role.name &&
      loc?.actionIndex === 0 &&
      loc.argument === argument &&
      !q.options?.length
    )
  })
  if (!request) return
  result.recordCreations = [
    {
      kind: 'equipment',
      name: role.name,
      handle: role.roleId,
      source: 'record:' + protocolId,
      reason: `Required by ${role.stepId} in ${revision}`,
    },
  ]
  result.alsoPlace = { surface: 'lawn' }
  request.prompt = `Review the proposed ${role.name} on the bench, or select existing equipment. The step still needs an equipment binding.`
  if (result.clarification?.id === request.id) result.clarification.prompt = request.prompt
}
