import {calculationUnit} from '../compiler/derive/quantityLexicon.js'
import { sourceRecipe, matchSourceRecipe, microliters, type SavedSource } from '../ingestion/SourceRecipe.js'
import { materialKey } from '../ingestion/ProtocolDocument.js'
import { stringify } from 'yaml'
import { extractQuantity, loadQuantityPolicy, volumeUnitDefinition } from './reconcileDraftQuantities.js'
import { parseShorthandForChat } from './shorthandChat.js'
import { protocolRefsOf } from '../protocol/runProtocolList.js'
import type { ChatTurn } from '../agent-runtime/types.js'
import type { AppContext } from '../server.js'
import type { AgentResult, EditorContext } from './types.js'
import type { ScientistIntent } from '../compiler/scientistIntent/types.js'
import { object } from '../revisions/RecordRevisionService.js'
import { loadShorthandDraftingPolicy } from './shorthandDrafting.js'
import { defaultScientistIntentVocabulary } from '../compiler/scientistIntent/vocabulary.js'

const rows = (value: unknown) => (Array.isArray(value) ? value.map(object) : [])
// Only the controller can supply this evidence. Never trust browser excerpts or model notes.
const evidence = Symbol('attached protocol equipment')
type Evidence = {
  benchRun?: string
  protocolId: string
  revision: string
  roles?: Record<string, ReturnType<typeof roleSummaries>>
  passages?: ReturnType<typeof protocolPassages>
  steps: ReturnType<typeof equipmentSteps>
}
type Context = EditorContext & { [evidence]?: Evidence }

// Compare the entire formulation, retaining solute order and concentrations.


function matchesMaterial(action: ScientistIntent['actions'][number], material: string, roleId: unknown) {
  const composition = action.params?.composition ?? object(action).composition
  if (composition === undefined) {
    return typeof action.material === 'string' &&
      (action.material === roleId || materialKey(action.material) === materialKey(material))
  }
  if (action.material !== undefined || !Array.isArray(composition) || composition.length < 2) return false
  const parts: string[] = []
  const components = rows(composition)
  const solvents = components.filter(component => component.role === 'solvent')
  if (solvents.length !== 1) return false
  for (const component of [...solvents, ...components.filter(item => item.role !== 'solvent')]) {
    const {material: name, role, concentration} = component
    if (typeof name !== 'string' || !name.trim() || (parts.length && role !== 'solute') || component.fraction !== undefined) return false
    if (concentration === undefined) parts.push(name.trim())
    else {
      const {value, unit} = object(concentration)
      if (typeof value !== 'number' || unit !== '%') return false
      parts.push(String(value)+'% '+name.trim())
    }
  }
  return materialKey(parts.join(' plus ')) === materialKey(material)
}

type Passage = NonNullable<ReturnType<typeof requestedPassage>>

// A model can repeat the recipe beside the material label. A list of names
// and roles is redundant only when every ingredient matches the source.
function matchesStepMaterial(action: ScientistIntent['actions'][number], passage: Passage) {
  if (typeof passage.material !== 'string') return false
  if (matchesMaterial(action,passage.material,passage.roleId)) return true
  const recipe=passage.recipe
  if (!recipe || typeof action.material!=='string' ||
      (action.material!==passage.roleId && materialKey(action.material)!==materialKey(recipe.name))) return false
  if(action.params?.composition!==undefined && object(action).composition!==undefined)return false
  const composition=rows(action.params?.composition ?? object(action).composition)
  return composition.length===recipe.components.length && composition.every((part,index)=>{
    const ingredient=recipe.components[index]!
    if (typeof part.material!=='string' || materialKey(part.material)!==materialKey(ingredient.material) ||
        Object.keys(part).some(key=>!['role','material','volumeUl','volume'].includes(key))) return false
    return (part.volumeUl===undefined || part.volumeUl===microliters(ingredient.volume)) &&
      (part.volume===undefined || microliters(part.volume)===microliters(ingredient.volume))
  })
}

// Resolve only the requested step. A name alone is insufficient: verify the
// linked output, quantities, component identities and aliases under this actor.
export async function loadStepFormulation(ctx:AppContext,actor:string,context:Context,prompt:string,sources:ChatTurn['sources']) {
  const passage=requestedPassage(context,prompt,loadShorthandDraftingPolicy()?.protocolStepRequest)
  const recipe=passage?.recipe
  if (!passage || !recipe) return
  const match=await matchSourceRecipe(recipe,ctx.store,record=>ctx.authorizationService.canAccess(actor,'read',record))
  if (!match) return
  const {pins,saved}=match
  if(pins.some(pin=>sources.some(prev=>prev.recordId===pin.recordId && prev.revision!==pin.revision)))return
  for(const pin of pins)if(!sources.some(prev=>prev.recordId===pin.recordId))sources.push(pin)
  passage.savedSource=saved
}

export function useStepFormulation(doc:ScientistIntent,passage:Passage|undefined) {
  const source=passage?.savedSource
  if(!source || !protocolFormulation(doc,passage))return
  const action={...doc.actions[0]!,material:source.name}
  delete object(action).composition
  if(action.params){
    action.params={...action.params}
    delete action.params.composition
    if(!Object.keys(action.params).length)delete action.params
  }
  return {doc:{...doc,actions:[action]},binding:{label:source.name,ref:'local:'+source.recordId}}
}

export function protocolFormulation(doc: ScientistIntent, passage: ReturnType<typeof requestedPassage>) {
  const action = doc.actions[0]
  if (!action || doc.actions.length !== 1 || !passage?.recipe || action.action !== passage.kind ||
      !matchesStepMaterial(action,passage)) return
  return passage.recipe
}

// Only the authorized revision and its matching source may supply step facts.
// Candidate data alone is mutable and cannot authorize a default quantity.
function protocolPassages(protocol: unknown, candidate: unknown, source: string) {
  const payload = object(protocol)
  const steps = rows(payload.steps)
  const materials = rows(object(payload.roles).materialRoles)
  return steps.flatMap(step => {
    const {stepId, ordinal, kind} = step
    if (typeof stepId !== 'string' || typeof ordinal !== 'number' ||
        steps.filter(s => s.ordinal === ordinal || s.stepId === stepId).length !== 1) return []
    const matches = rows(object(candidate).steps).filter(s => s.id === stepId)
    const row = matches[0]
    const quote = row?.sourceText
    if (!row || matches.length !== 1 || typeof quote !== 'string' || !quote.trim() || !source.includes(quote)) return []
    const intent = object(step.intent)
    const roles = materials.filter(role => rows(intent.materialNeeds).some(need => need.need === role.roleId))
    const volumes = rows(intent.constraints).filter(c => c.class === 'volume')
    const bound = object(volumes[0]?.bound)
    const unit = typeof bound.unit === 'string' && volumeUnitDefinition(bound.unit)
    // A step can reference both the material added and the material already present.
    // Narrow the recipe lookup only when one action explicitly names a role in the pinned text.
    const actions = rows(row.actions)
    const named = actions.length === 1 && !rows(row.branches).length ? actions[0]?.material : undefined
    const key = typeof named === 'string' ? materialKey(named) : ''
    const selected = roles.length <= 1 ? roles : roles.filter(role =>
      key && typeof role.description === 'string' && materialKey(role.description) === key &&
      typeof actions[0]?.sourceText === 'string' && quote.includes(actions[0].sourceText) &&
      (' ' + materialKey(actions[0].sourceText).replace(/[.,;:]$/,'') + ' ').includes(' ' + key + ' '))
    const role = selected.length === 1 ? selected[0] : undefined
    const material = role?.description
    const stated = typeof material === 'string' && material.trim() ? extractQuantity(materialKey(quote),materialKey(material)) : null
    const volumeUl = step.realizationMode !== 'documentation-only' && !step.subGraphRef &&
      rows(row.actions).length === 1 && !rows(row.branches).length && roles.length === 1 &&
      volumes.length === 1 && volumes[0]?.bindingKind === 'vendor_default' && bound.dimension === 'volume' &&
      unit && typeof bound.value === 'number' && bound.value > 0 && stated?.kind === 'volume' &&
      stated.value === bound.value && stated.unit === unit.unit ? bound.value * unit.scale : undefined
    const recipe = typeof material === 'string' && material.trim()
      ? sourceRecipe(candidate,source,material) : undefined
    return [{stepId, ordinal, kind, quote, material, recipe, savedSource:undefined as SavedSource|undefined, roleId: role?.roleId, volumeUl}]
  })
}

export function requestedPassage(context: Context, prompt: string, pattern?: string) {
  const pin = context[evidence]
  if (!pin || !pattern || !hasVerifiedProtocol(context) || pin.revision !== context.attachedProtocol?.revisionRef?.id) return
  const ordinal = new RegExp(pattern,'i').exec(prompt)?.[1]
  return ordinal ? pin.passages?.find(row => row.ordinal === Number(ordinal)) : undefined
}

// Apply a reviewed default only to its own single, unambiguous action.
// Explicit quantities and user revisions always go through normal reconciliation.
export function withProtocolVolume(doc: ScientistIntent, passage: ReturnType<typeof requestedPassage>) {
  const action = doc.actions[0]
  if (!passage?.volumeUl || !Number.isFinite(passage.volumeUl) || !action || doc.actions.length !== 1 ||
      action.action !== passage.kind || action.volume !== undefined || action.volumeUl !== undefined ||
      action.count !== undefined || typeof passage.material !== 'string' ||
      !matchesStepMaterial(action,passage) ||
      !defaultScientistIntentVocabulary().argContracts(action.action).some(c => c.name === 'volumeUl' && c.kind === 'quantity')) return doc
  return {...doc,actions:[{...action,volumeUl:passage.volumeUl}]}
}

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
      return [
        {
          roleId,
          name: description.trim(),
          stepId: step.stepId,
          ordinal: step.ordinal,
          kind: step.kind,
          quote: verified,
          singleSourceAction:
            step.realizationMode !== 'documentation-only' &&
            !step.subGraphRef &&
            rows(matches[0]?.actions).length === 1 &&
            !rows(matches[0]?.branches).length,
          uniqueOrdinal: rows(payload.steps).filter((s) => s.ordinal === step.ordinal).length === 1,
        },
      ]
    })
  })
}

function roleSummaries(input: unknown) {
  return rows(input).flatMap(({ roleId, description }) =>
    typeof roleId === 'string' ? [{ roleId, ...(typeof description === 'string' ? { description } : {}) }] : [],
  )
}

export function hasVerifiedProtocol(context: Context) {
  return !!context[evidence] && context[evidence].protocolId === context.attachedProtocol?.recordId
}

// A run-scoped conversation can travel to a page without a mounted editor.
// Recover only the authorized turn's single revision pin. Never select by title or route.
type ProtocolContext = Pick<Context, 'runId' | 'attachedProtocol' | 'activeDeckScope' | typeof evidence>
export async function loadProtocolEquipment(
  ctx: AppContext,
  actor: string,
  context: ProtocolContext,
  sources: ChatTurn['sources'] = [],
) {
  const { runId, attachedProtocol: attached } = context
  if (!runId) return
  const run = sources.find((s) => s.recordId === runId && s.placementSnapshot?.kind === 'run')?.placementSnapshot
  const refs = run ? protocolRefsOf(run) : []
  const sole = refs.length === 1 ? refs[0] : undefined
  const idToRead = attached?.recordId ?? sole?.id
  const pin = attached ? attached.revisionRef?.id : object(sole?.revisionRef).id
  if (!idToRead || typeof pin !== 'string' || !pin) return
  const { readRunProtocolView } = await import('../protocol/RunProtocolView.js')
  const view = await readRunProtocolView(ctx, actor, runId, idToRead)
  if (view.localProtocol || view.revisionRef?.id !== pin) return
  const payload = object(view.protocol.payload)
  if (!attached) {
    const roles = object(payload.roles)
    context.attachedProtocol = {
      recordId: idToRead,
      revisionRef: { id: pin },
      readOnly: true,
      ...(view.sourceContext ? { sourceContext: view.sourceContext } : {}),
      steps: rows(payload.steps).flatMap(({ stepId, ordinal, label, kind }) =>
        typeof stepId === 'string' && typeof ordinal === 'number' && typeof label === 'string'
          ? [{ stepId, ordinal, label, ...(typeof kind === 'string' ? { kind } : {}) }]
          : [],
      ),
      instrumentRoles: roleSummaries(roles.instrumentRoles),
      labwareRoles: roleSummaries(roles.labwareRoles),
    }
  }
  if (context.attachedProtocol) {
    delete context.attachedProtocol.procedures
    if (view.procedures?.length) context.attachedProtocol.procedures = view.procedures
  }
  // Only offer the bench when the run's manifest supports it. Keep the live
  // editor's restrictions authoritative and never infer an occupied slot.
  let benchRun: string | undefined
  if (run && !context.activeDeckScope && ctx.platformRegistry) {
    const lock = object(run.methodDeckLock)
    const platformId = String(lock.platformId ?? run.methodPlatform ?? 'manual')
    const variant =
      typeof lock.variantId === 'string'
        ? ctx.platformRegistry.getVariant(platformId, lock.variantId)
        : ctx.platformRegistry.getDefaultVariant(platformId)
    if (variant && (variant.sideLawn || variant.surface?.kind === 'lawn')) {
      benchRun = runId
    }
  }
  const id = object(object(payload.source).ingestion).candidateId
  const candidate = typeof id === 'string' ? await ctx.store.get(id) : undefined
  const readable = candidate && (await ctx.authorizationService.canAccess(actor, 'read', candidate))
  context[evidence] = {
    ...(benchRun ? { benchRun } : {}),
    protocolId: view.protocolId,
    revision: view.revisionRef.id,
    roles: {
      material: roleSummaries(object(payload.roles).materialRoles),
      labware: roleSummaries(object(payload.roles).labwareRoles),
      instrument: roleSummaries(object(payload.roles).instrumentRoles),
    },
    passages: protocolPassages(payload, readable ? candidate.payload : null, view.sourceContext?.text ?? ''),
    steps: equipmentSteps(payload, readable ? candidate.payload : null, view.sourceContext?.text ?? ''),
  }
}

// Role IDs are scoped to the pinned procedure. A description is a search
// phrase only. It cannot bind inventory or authorize quantities or placement.
export function describeProtocolRoles(context: Context, doc: ScientistIntent) {
  const pin = context[evidence]
  if (!pin?.roles || !hasVerifiedProtocol(context) || pin.revision !== context.attachedProtocol?.revisionRef?.id) return doc
  let changed = false
  const actions = doc.actions.map(action => {
    const replacements: Record<string, string> = {}
    for (const field of defaultScientistIntentVocabulary().argContracts(action.action)) {
      if (field.kind !== 'resolvable' || !field.domain) continue
      const value = object(action)[field.name]
      if (typeof value !== 'string') continue
      const domains = typeof field.domain === 'string' ? [field.domain] : field.domain
      const matches = domains.flatMap(domain => pin.roles?.[domain] ?? []).filter(role => role.roleId === value)
      const description = matches.length === 1 && matches[0]?.description?.trim()
      if (description && description !== value) {
        replacements[field.name] = description
        changed = true
      }
    }
    // A symbolic equipment endpoint shares the instrument binding. Leave
    // concrete locations and unrelated equipment references untouched.
    for (const side of ['from', 'to'] as const) {
      const endpoint = object(action)[side]
      if (typeof endpoint !== 'string' || !endpoint.startsWith('equipment:')) continue
      const id = endpoint.slice('equipment:'.length)
      const roles = pin.roles?.instrument?.filter(role => role.roleId === id)
      const description = roles?.length === 1 && roles[0]?.description?.trim()
      if (!description || !defaultScientistIntentVocabulary().argContracts(action.action)
          .some(field => field.name === 'instrument' && field.domain === 'instrument')) continue
      const instrument = replacements.instrument ?? action.instrument
      if (instrument && instrument !== description) continue
      replacements.instrument = description
      replacements[side] = 'equipment'
      changed = true
    }
    return { ...action, ...replacements }
  })
  return changed ? { ...doc, actions } : doc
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

function canPreviewBench(context: Context) {
  const deck = context.activeDeckScope
  return (
    !!context.runId &&
    (deck
      ? deck.runId === context.runId && deck.allowedSurfaces.includes('lawn')
      : context[evidence]?.benchRun === context.runId)
  )
}

export function proposeEquipment(
  context: Context,
  grounded: ReturnType<typeof groundEquipment>,
  result: AgentResult,
) {
  if (
    !grounded ||
    !canPreviewBench(context) ||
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

// Preserve the literal scalar with its units. Leave ranges, alternatives and
// qualified intervals to the full interpretation path rather than choosing a bound.
export function passageDuration(quote: string, action: string): string | null | undefined {
  const times = [...quote.matchAll(/(?<![a-z])(?:seconds?|secs?|s|minutes?|mins?|hours?|hrs?|h|days?)\b/gi)]
  if (!times.length) return undefined
  if (times.length !== 1) return null
  const time = times[0]!
  const prefix = quote.slice(0, time.index)
  const number = /(?:^|\s)(\d+(?:\.\d+)?)\s*$/.exec(prefix)?.[1]
  if (!number || !Number.isFinite(Number(number)) || Number(number) <= 0) return null
  const start = prefix.lastIndexOf(number)
  const end = time.index! + time[0].length
  // Only take an affirmative direct interval. In particular, the last
  // number of a range must never become the selected duration.
  const lead = quote.slice(0, start).trim()
  if (lead && lead.toLowerCase() !== action.replaceAll('_', ' ') && !/\bfor$/i.test(lead)) return null
  if (/\b(?:not|never|every|repeat|maximum|minimum|only if)\b/i.test(quote) ||
      /^\s*(?:[-–—/]|or\b|per\b|to\b)/i.test(quote.slice(end))) return null
  return quote.slice(start, end)
}

// Build only a requirements draft. The caller must never release this partial
// projection as an event. A resolved instrument still needs the full step.
export function protocolRequirements(context: Context, prompt: string, pattern?: string) {
  const verified = context[evidence]
  if (!verified || !pattern || !canPreviewBench(context)) return
  const number = new RegExp(pattern, 'i').exec(prompt)?.[1]
  if (!number) return
  const matches = verified.steps.filter((step) => step.ordinal === Number(number))
  const role = matches[0]
  if (
    matches.length !== 1 ||
    !role?.uniqueOrdinal ||
    !role.quote ||
    !role.singleSourceAction ||
    typeof role.kind !== 'string' ||
    typeof role.stepId !== 'string'
  )
    return
  const contracts = defaultScientistIntentVocabulary().argContracts(role.kind)
  const instruments = contracts.filter((c) => c.domain === 'instrument')
  const field = instruments[0]?.name
  if (!field || instruments.length !== 1) return
  const action: Record<string, unknown> = { action: role.kind, [field]: role.roleId }
  const patterns = loadQuantityPolicy().quantityStatementPatterns
  for (const contract of contracts) {
    if (contract.name === 'duration' && contract.kind === 'scalar') {
      const duration = passageDuration(role.quote, role.kind)
      if (duration === null) return
      if (duration) action.duration = duration
    }
    const pattern = patterns?.[contract.name]
    if (contract.kind !== 'quantity' || !pattern) continue
    const values = [...role.quote.matchAll(new RegExp(pattern, 'gi'))].map((m) => Number(m[1]))
    if (new Set(values).size > 1) return
    if (values.length === 1 && Number.isFinite(values[0])) action[contract.name] = values[0]
  }
  try {
    const doc = parseShorthandForChat(stringify({ intentId: 'protocol-' + role.stepId, actions: [action] }))
    const grounded = groundEquipment(context, doc)
    if (!grounded) return
    const yaml = stringify({ intentId: doc.intentId, actions: grounded.doc.actions })
    return { grounded, yaml, doc: parseShorthandForChat(yaml) }
  } catch {
    // Unsupported source vocabulary or shape: use the ordinary interpretation path.
    return
  }
}

// A reviewed calculation belongs to the requested, verified instruction. The
// browser's focused step may still refer to the previous instruction.
export function offerStepCalculations(context: Context, prompt: string, result: AgentResult) {
  const run = context.runId
  const protocol = context.attachedProtocol
  if (!run || !protocol?.revisionRef?.id || !result.clarificationRequests?.length ||
      (object(context).editorMode ?? object(context).mode) !== 'plan') return
  const passage = requestedPassage(context, prompt, loadShorthandDraftingPolicy()?.protocolStepRequest)
  if (!passage) return
  const step = { protocolId: protocol.recordId, revisionId: protocol.revisionRef.id, stepId: passage.stepId }
  for (const request of result.clarificationRequests) {
    const location = request.unresolvedFact?.actionLocation
    if (!location?.action || !location.argument || typeof location.actionIndex !== 'number' ||
        request.unresolvedFact?.reason !== 'missing-required-argument') continue
    const unit = calculationUnit(location.argument)
    if (!request.clarifyControl && unit && defaultScientistIntentVocabulary().argContracts(location.action)
        .some(field=>field.kind==='quantity' && field.name===location.argument)) {
      request.clarifyControl = {kind:'quantity',label:location.argument,unit,question:request.prompt,source:'Declared quantity unit'}
    }
    const control=request.clarifyControl
    if (control?.kind !== 'quantity') continue
    const target = [location.action, location.actionIndex + 1, location.argument].join(' · ')
    control.calculation = { run, step, target }
    request.prompt = 'Plan the ' + control.label + ' in ' + control.unit +
      '. You can keep measurement inputs pending until execution.'
    if (result.clarification?.id === request.id) result.clarification.prompt = request.prompt
  }
  return passage
}

// Resolve the exact source again for a button click, including restored chat cards.
export async function pinnedFormulaSource(ctx: AppContext, actor: string, runId: string,
  step: {protocolId: string; revisionId: string; stepId: string}) {
  const context: ProtocolContext = {
    runId,
    attachedProtocol: {recordId: step.protocolId, revisionRef: {id: step.revisionId}, steps: []},
  }
  await loadProtocolEquipment(ctx, actor, context)
  return context[evidence]?.passages?.find(p => p.stepId === step.stepId)?.quote
}
