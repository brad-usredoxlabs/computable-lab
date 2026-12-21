/**
 * LabLabwareNewPage — /lab/labware/new create surface (L2-SPEC-SHEET-INGEST-1 doorB1).
 *
 * Calls the EXISTING extractSpecSheetProposals endpoint with recordKind: 'labware',
 * renders every proposal with its citation, and saves a labware-definition built ONLY
 * from proposals. Refuses with a named reason when schema-required fields have no
 * proposal.
 *
 * Outcome arms: Success (proposals rendered), NotConfigured (no save affordance),
 * Blocked (name the block), NoProposals (honest empty state), and thrown error.
 */

import { useEffect, useState } from 'react'
import {parse} from 'yaml'
import geometryFieldsYaml from '../../../config/agent/labware-geometry-fields.yaml?raw'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { labwareCreationIds, labwareOriginRoute, labwareReturnHref, readLabwareCreation } from '../agent/labwareCreation'
import { PLATE_CONFIGS } from '../types/plate'
import { PlateCanvas } from '../shared/plate/PlateCanvas'
import { VendorProductCreateModal } from './VendorProductCreateModal'
import type { RecordEnvelope } from '../types/kernel'
import { useCreationField } from './useCreationField'
import { AppShell } from '../shared/shell'
import { apiClient } from '../shared/api/client'
import type { SpecSheetProposal } from '../shared/api/client'
import { useMaterialSearch } from '../event-editor/material/useMaterialSearch'
import { ontologyRefFromCandidate, type OntologyRef } from '../shared/ref'
import {useAgentTask} from '../agent/AgentTaskProvider'
import {TaskSurfaceContext} from '../agent/TaskSurfaceContext'
import {CreationFieldsProvider} from './CreationFieldsContext'
import {recordRevision} from '../types/kernel'

const LABWARE_DEFINITION_SCHEMA =
  'https://computable-lab.com/schema/computable-lab/labware-definition.schema.yaml'

/**
 * u2geom — the manual geometry section: the EXACT schema fields a person can
 * declare by hand when no spec-sheet URL was extracted (schema/workflow/
 * labware-definition.schema.yaml). Every input starts as the EMPTY STRING:
 * a blank entry contributes no manual row, hence no key in the payload.
 * "Never invent a value" (CLAUDE.md Hard Boundary) — there are no defaults
 * anywhere in this list.
 */
const MANUAL_GEOMETRY_FIELDS = parse(geometryFieldsYaml) as Array<{
  testid:string;label:string;targetField:string;kind:'select'|'text';options?:string[]
}>

/** Mint a LW-<8 hex uppercase> recordId */
function mintRecordId(): string {
  const bytes = new Uint8Array(4)
  crypto.getRandomValues(bytes)
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
    .join('')
  return `LW-${hex}`
}

/**
 * Seed the name input from the declared ?prefillName= query value (u1nounprefill),
 * so the journey can open this create surface with the noun already filled in —
 * no re-typing (D8 ghost-first). Same convention as FormulationsPage's
 * prefillName param. Read ONCE at first render (lazy useState initialiser —
 * never an effect, which would clobber typed input on re-render). Missing,
 * empty, or whitespace-only values yield '' exactly as before; no extraction,
 * save, or network call happens on load.
 */
function initialPrefillName(): string {
  const prefill = new URLSearchParams(window.location.search).get('prefillName')
  return (prefill ?? '').trim().slice(0, 120)
}

/** Unit token -> multiplier into microlitres (the schema's volume unit). */
const UNIT_TO_UL: Record<string, number> = {
  nl: 0.001,
  ul: 1,
  'µl': 1,
  ml: 1000,
  l: 1000000,
}

// The unit token must END the token: not followed by another letter ("100 lb",
// "100mLx") or a compound-unit separator ("1 L/min"). Otherwise the bare-L arm
// silently turns a mass or a rate into litres.
const QUANTITY_UNIT_RE = /(-?\d+(?:\.\d+)?)\s*(nL|µL|uL|mL|L)(?![A-Za-z/])/gi

/**
 * Parse a SINGLE unambiguous "<number><unit>" quantity out of a string bound for
 * a schema `number` field. "100mL" -> 100000. Returns undefined when the string
 * carries two or more quantities ("195 mL, 185 mL"), another number, or no
 * recognisable unit — the raw string is then kept so the save pre-flight can
 * refuse it by name rather than guess.
 */
function parseUnitQuantity(raw: string): number | undefined {
  const matches = [...raw.matchAll(QUANTITY_UNIT_RE)]
  if (matches.length !== 1) return undefined
  const match = matches[0]
  if (/\d/.test(raw.replace(match[0], ''))) return undefined
  const factor = UNIT_TO_UL[match[2].toLowerCase()]
  if (factor === undefined) return undefined
  const quantity = Number(match[1]) * factor
  return Number.isFinite(quantity) ? quantity : undefined
}

/**
 * Build a nested payload from flat proposal targetField paths, coercing values
 * to the schema-declared types (integer, number) when the schema is available.
 * e.g. "topology.rows" → { topology: { rows: value } }
 * Optional fields (citation, etc.) are OMITTED when absent — never undefined.
 *
 * D3: provenance URL is frozen at extraction time — never read from mutable
 *      state. Prefer the first proposal's sourceUrl (the backend declares it);
 *      fall back to the frozen extraction URL.
 * D4: kind, type, read_only, and source.kind are derived from the schema
 *      properties. Hardcoded literals remain as fallback when schema is absent
 *      or does not declare those keys.
 * u3anchor: the ontology anchor is the EXPLICIT, resolved term the person
 *      picked (ontologyRefFromCandidate over the resolve spine) — threaded in
 *      by the page and written here. This ONE builder stays the one builder;
 *      no second mapper, no CURIE minted from the name, no key without a pick.
 */
function buildPayloadFromProposals(
  proposals: SpecSheetProposal[],
  displayName: string,
  schema?: Record<string, unknown>,
  extractedUrl?: string,
  ontologyRef?: OntologyRef,
  recordId = mintRecordId(),
): Record<string, unknown> {

  // D4: derive kind/type from schema const, fallback to literals
  const props: Record<string, unknown> | undefined =
    typeof schema?.properties === 'object' && schema?.properties !== null
      ? schema.properties as Record<string, unknown>
      : undefined
  const kindVal: string =
    props?.kind && typeof (props.kind as any).const === 'string'
      ? (props.kind as any).const
      : 'labware-definition'
  const typeVal: string =
    props?.type && typeof (props.type as any).const === 'string'
      ? (props.type as any).const
      : 'labware_definition'

  const payload: Record<string, unknown> = {
    kind: kindVal,
    recordId,
    type: typeVal,
    id: recordId,
    display_name: displayName,
  }

  // D4: set read_only: true only when schema declares read_only as boolean
  if (props?.read_only &&
      typeof props.read_only === 'object' &&
      props.read_only !== null &&
      (props.read_only as Record<string, unknown>).type === 'boolean'
  ) {
    payload.read_only = true
  }

  // D3: freeze provenance — use proposal.sourceUrl first, then extractedUrl
  const provenanceUrl = proposals[0]?.sourceUrl || extractedUrl
  if (provenanceUrl) {
    // D4: source.kind from schema enum (prefer 'imported'), fallback to literal
    const sourceNode = props?.source
    const sourceProps: Record<string, unknown> | undefined =
      typeof sourceNode === 'object' && sourceNode !== null &&
      typeof (sourceNode as Record<string, unknown>).properties === 'object' &&
      (sourceNode as Record<string, unknown>).properties !== null
        ? (sourceNode as Record<string, unknown>).properties as Record<string, unknown>
        : undefined
    const kindNode: unknown = sourceProps?.kind
    const sourceKindEnum: string[] | undefined =
      typeof kindNode === 'object' && kindNode !== null &&
      Array.isArray((kindNode as Record<string, unknown>).enum)
        ? (kindNode as Record<string, unknown>).enum as string[]
        : undefined
    const sourceKind: string =
      sourceKindEnum?.includes('imported')
        ? 'imported'
        : sourceKindEnum?.[0] ?? 'imported'
    payload.source = { kind: sourceKind, url: provenanceUrl }
  }

  // g6 D1: the schema REQUIRES topology.addressing, but real spec sheets state array
  // facts (rows/columns/linear_count) without ever naming an addressing type. Derive it
  // deterministically from what the document DID yield; an extractor-supplied value wins.
  // Absence of array facts does not establish a single well. Explicit addressing
  // or complete array facts are required; otherwise native validation refuses.
  const hasField = (field: string) => proposals.some((p) => p.targetField === field)
  const addressingValue: 'grid' | 'linear' | 'single' | undefined =
    hasField('topology.rows') && hasField('topology.columns')
      ? 'grid'
      : hasField('topology.linear_count')
        ? 'linear'
        : undefined
  const loopProposals: SpecSheetProposal[] =
    hasField('topology.addressing') || addressingValue === undefined
      ? proposals
      : [
          ...proposals,
          {
            targetField: 'topology.addressing',
            value: addressingValue,
            sourceUrl: proposals[0]?.sourceUrl ?? '',
            passage: '',
            specId: 'derived-topology-addressing',
          },
        ]

  for (const p of loopProposals) {
    if (p.targetField === 'display_name') continue // already set from the name input
    const parts = p.targetField.split('.')
    let current: Record<string, unknown> = payload
    for (let i = 0; i < parts.length - 1; i++) {
      const key = parts[i]
      if (!(key in current) || typeof current[key] !== 'object') {
        current[key] = {}
      }
      current = current[key] as Record<string, unknown>
    }
    const leafKey = parts[parts.length - 1]
    // Coerce to schema-declared type when schema is available
    let value: unknown = p.value
    if (schema && typeof p.value === 'string' && p.value !== '') {
      const declaredType = resolveSchemaType(schema, parts)
      if (declaredType === 'integer' || declaredType === 'number') {
        const num = Number(p.value)
        if (!Number.isNaN(num)) {
          if (declaredType === 'integer' && Number.isInteger(num)) {
            value = num
          } else if (declaredType === 'number') {
            value = num
          }
        } else if (declaredType === 'number') {
          // "100mL" style quantities: convert the unit to uL when unambiguous.
          const withUnit = parseUnitQuantity(p.value)
          if (withUnit !== undefined) value = withUnit
        }
      }
    }
    current[leafKey] = value
  }

  // u3anchor: the declared ontology anchor, written only when the person picked
  // one. The ref shape is exactly the schema's ontology_ref (kind/id/namespace/
  // label[,uri]) — additionalProperties:false — and `uri` is absent, never
  // undefined, when the candidate carries no IRI (ontologyRefFromCandidate).
  if (ontologyRef) {
    payload.ontology_ref = ontologyRef
  }

  return payload
}

/** Walk the schema properties chain to find the declared type for a path */
function resolveSchemaType(
  schema: Record<string, unknown>,
  path: string[]
): string | undefined {
  const props = schema.properties
  if (typeof props !== 'object' || props === null) return undefined
  let current: Record<string, unknown> | undefined = props as Record<string, unknown>
  for (let i = 0; i < path.length; i++) {
    const key = path[i]
    if (!current || !(key in current)) return undefined
    const node: unknown = current[key]
    // For intermediate nodes, descend into properties
    if (typeof node === 'object' && node !== null && 'properties' in node) {
      current = (node as Record<string, unknown>).properties as Record<string, unknown>
      continue
    }
    // Only return type for the final leaf node
    if (i === path.length - 1 && typeof node === 'object' && node !== null && 'type' in node) {
      return (node as Record<string, unknown>).type as string
    }
    return undefined
  }
  return undefined
}

/** Root required keys the payload builder always sets; never worth pre-flighting. */
const PAYLOAD_BUILT_REQUIRED = new Set([
  'state',
  'recordId',
  'type',
  'id',
  'kind',
  'display_name',
])

/**
 * Walk a schema node's `required` list against the built payload and collect the
 * field paths that are absent/empty, or non-numeric where the schema says number
 * or integer. Descends into a nested `required` list only when the parent value
 * is present, so a wholly absent group is named by its own root path.
 */
function collectInvalidRequiredPaths(
  node: Record<string, unknown>,
  value: unknown,
  prefix: string[],
  invalid: string[]
): void {
  const required = node.required
  const props = node.properties
  if (!Array.isArray(required) || typeof props !== 'object' || props === null) return
  const propsRec = props as Record<string, unknown>
  for (const rawKey of required) {
    if (typeof rawKey !== 'string') continue
    if (prefix.length === 0 && PAYLOAD_BUILT_REQUIRED.has(rawKey)) continue
    const path = [...prefix, rawKey]
    const child =
      typeof value === 'object' && value !== null
        ? (value as Record<string, unknown>)[rawKey]
        : undefined
    if (child === undefined || child === null || child === '') {
      invalid.push(path.join('.'))
      continue
    }
    const childSchema = propsRec[rawKey]
    if (typeof childSchema !== 'object' || childSchema === null) continue
    const childNode = childSchema as Record<string, unknown>
    if (
      (childNode.type === 'number' && (typeof child !== 'number' || Number.isNaN(child))) ||
      (childNode.type === 'integer' && (typeof child !== 'number' || !Number.isInteger(child)))
    ) {
      invalid.push(path.join('.'))
      continue
    }
    collectInvalidRequiredPaths(childNode, child, path, invalid)
  }
}

export function LabLabwareNewPage() {
  const [params] = useSearchParams()
  if(params.has('agentConversation')||params.get('taskAdapter')==='labware-creation')return <TaskLabwareCreation />
  const attempt = params.get('creationRequest')
  if (attempt === null) return <LabwareDefinitionForm />
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(attempt)) {
    return <AppShell brand="Add a labware definition"><p role="alert">Invalid creation request. Reopen the request from chat.</p></AppShell>
  }
  return <LabwareCreationProgress key={attempt} attempt={attempt} origin={labwareOriginRoute(params.get('returnTo'))} />
}

function TaskLabwareCreation(){
  const controller=useAgentTask(),interaction=controller?.interaction,view=controller?.view
  const task=view?.state.tasks.find(item=>item.taskId===view.state.activeTaskId),action=task?.actions.find(item=>item.actionId===task.currentActionId)
  const phase=String(action?.input.phase??''),ids=(action?.input.ids??{}) as Record<string,string>,definitionId=String(action?.input.definitionId??'')
  const [definition,setDefinition]=useState<RecordEnvelope|null>(null),[error,setError]=useState('')
  useEffect(()=>{
    if(!definitionId){setDefinition(null);return}
    let active=true
    apiClient.getRecord(definitionId).then(record=>{if(!active)return;if(recordRevision(record)!==action?.input.definitionRevision)throw new Error('The saved definition changed. Review its current geometry before continuing.');setDefinition(record);setError('')}).catch(cause=>{if(active)setError((cause as Error).message)})
    return()=>{active=false}
  },[definitionId,action?.input.definitionRevision])
  if(!controller||!interaction||!action)return <AppShell brand="Labware creation"><p role="status">{controller?.error||'Restoring the labware review…'}</p></AppShell>
  const values=(interaction.workingValues.fields??{}) as Record<string,unknown>
  const fields=<CreationFieldsProvider values={values} change={(key,value)=>{controller.beginEdit();return controller.update(working=>({fields:{...((working.fields??{}) as Record<string,unknown>),[key]:value}}))}}>
    {phase==='definition'?<LabwareDefinitionForm key={interaction.actionId} recordId={ids.definition} onSave={payload=>controller.saveInput({phase,payload})}/>:<AppShell brand="Labware product review">
      <div className="labware-task-product" data-journey-board="labware-creation" tabIndex={-1} style={{padding:'1rem'}}>
        <h2>Definition saved. Add its vendor product.</h2>
        {error?<p role="alert">{error}</p>:definition?<>
          <p>{String(definition.payload.display_name)} · {definition.recordId}</p>
          {definition.payload.ontology_ref?<p>{String((definition.payload.ontology_ref as OntologyRef).id)} — {String((definition.payload.ontology_ref as OntologyRef).label)}</p>:<p>Unanchored — {String(definition.payload.unanchored_reason)}</p>}
          <dl aria-label="Saved geometry review">{MANUAL_GEOMETRY_FIELDS.map(field=>{
            let value:unknown=definition.payload
            for(const key of field.targetField.split('.'))value=value&&typeof value==='object'?(value as Record<string,unknown>)[key]:undefined
            return <div key={field.targetField}><dt>{field.label}</dt><dd>{value===undefined?'Not supplied':String(value)}</dd></div>
          })}</dl>
          <p>Channel fit needs the tool spacing, orientation and interior dimensions. Saving these records does not verify fit or execute a transfer.</p>
          <p>Deck placement remains a separate Apply after this product is saved.</p>
          <VendorProductCreateModal key={interaction.actionId} inline isOpen recordId={ids.product} definitions={[definition]} initialDefinitionId={definitionId} onClose={()=>{}} onSuccess={()=>{}} onSave={payload=>controller.saveInput({phase,payload})}/>
        </>:<p role="status">Loading the saved definition…</p>}
      </div>
    </AppShell>}
  </CreationFieldsProvider>
  return <>
    <TaskSurfaceContext summary="Labware creation review" fields={{phase,workingValues:interaction.workingValues,...(definition?{definition:definition.payload}:{})}}/>
    {fields}
    <style>{`.labware-task-product input,.labware-task-product select,[data-testid=lab-labware-new-page] input,[data-testid=lab-labware-new-page] select {color:var(--text-primary,#111827);background:var(--bg-secondary,#fff);opacity:1;min-width:0;max-width:100%;box-sizing:border-box}.labware-product-inline .lab-modal__footer {position:sticky;bottom:0;background:var(--bg-secondary,#fff);z-index:2}`}</style>
  </>
}

/** The same chat door always names the same writes. Read the actual records
 * before offering another create, including after loss of the POST response. */
function LabwareCreationProgress({ attempt, origin }: { attempt: string; origin: string | null }) {
  const { definitionId, productId } = labwareCreationIds(attempt)
  const [records, setRecords] = useState<{ definition: RecordEnvelope | null; product: RecordEnvelope | null }>()
  const [error, setError] = useState('')
  const [readVersion, setReadVersion] = useState(0)
  const [showProduct, setShowProduct] = useState(false)
  const refresh = () => setReadVersion(version => version + 1)

  useEffect(() => {
    let active = true
    readLabwareCreation(attempt).then(saved => {
      if (!active) return
      setRecords(saved)
      setError('')
    }).catch(reason => { if (active) setError(reason instanceof Error ? reason.message : String(reason)) })
    return () => { active = false }
  }, [attempt, readVersion])

  if (error) return <AppShell brand="Labware creation"><p role="alert">{error}</p><button onClick={refresh}>Check saved records</button></AppShell>
  if (!records) return <AppShell brand="Labware creation"><p role="status">Checking saved records…</p></AppShell>
  if (!records.definition) return <LabwareDefinitionForm recordId={definitionId} onCheckSaved={refresh} />

  const { definition, product } = records
  const anchor = definition.payload.ontology_ref as OntologyRef | undefined
  return <AppShell brand="Labware creation">
    <h2>Saved labware definition</h2>
    <p><Link to={`/record/${definitionId}`}>{String(definition.payload.display_name)} ({definitionId})</Link></p>
    {anchor && <p>{anchor.namespace} · {anchor.id} — {anchor.label}</p>}
    {typeof definition.payload.unanchored_reason === 'string' && <p>Unanchored — {definition.payload.unanchored_reason}</p>}
    {product ? <p><Link to={`/record/${productId}`}>{String(product.payload.vendor)} {String(product.payload.catalog_number)} ({productId})</Link></p> :
      <button onClick={() => setShowProduct(true)}>Add vendor product</button>}
    <p>Deck placement is pending.</p>
    {origin && <Link to={labwareReturnHref(origin, attempt, definition, product)}>Return to the Event Editor</Link>}
    {showProduct && !product && <VendorProductCreateModal isOpen definitions={[definition]} initialDefinitionId={definitionId}
      recordId={productId} onCheckSaved={refresh} onSuccess={() => setShowProduct(false)} onClose={() => setShowProduct(false)} />}
  </AppShell>
}

function LabwareDefinitionForm({ recordId, onCheckSaved,onSave }: { recordId?: string; onCheckSaved?: () => void;onSave?:(payload:Record<string,unknown>)=>Promise<void> }) {
  const navigate = useNavigate()

  const [name, setName] = useCreationField(recordId, 'name', () => initialPrefillName())
  const [sheetUrl, setSheetUrl] = useCreationField(recordId, 'sheetUrl', '')
  const [proposals, setProposals] = useCreationField<SpecSheetProposal[] | null>(recordId, 'proposals', null)
  const [state, setState] = useState<
    'idle' | 'extracting' | 'success' | 'not_configured' | 'blocked' | 'no_proposals' | 'error'
  >(() => proposals?.length ? 'success' : 'idle')
  const [blockInfo, setBlockInfo] = useState<{ url: string; reason: string } | null>(null)
  const [noProposalsInfo, setNoProposalsInfo] = useState<{ url: string; reason: string } | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  // u2geom: the person's manual geometry declarations — the EXACT fields the
  // schema declares, every value seeded to '' (no defaults, no invented values)
  const [manualGeometry, setManualGeometry] = useCreationField<Record<string, string>>(recordId, 'geometry', () =>
    Object.fromEntries(MANUAL_GEOMETRY_FIELDS.map((f) => [f.targetField, ''])),
  )
  // D3: freeze the extraction URL at extraction time
  const [extractedFromUrl, setExtractedFromUrl] = useCreationField<string | null>(recordId, 'extractedFromUrl', null)
  // u3anchor — the ontology anchor: the EXISTING resolve spine (same
  // useMaterialSearch the materials create surface uses; consumed, not forked).
  // The hook owns the query state; the input binds to it. Set ONLY by an
  // explicit row click — no autopick of the first result
  // (LabMaterialNewPage precedent; D8 ghost-first).
  const { query, setQuery, ontologyResults, loadingOntology, error: ontologyError, searchOntology } = useMaterialSearch()
  const [ontologyRef, setOntologyRef] = useCreationField<OntologyRef | null>(recordId, 'ontologyRef', null)
  const [unanchoredReason, setUnanchoredReason] = useCreationField(recordId, 'unanchoredReason', '')

  // u2geom — each NON-EMPTY manual entry becomes a SpecSheetProposal-shaped row
  // (data, not a second builder) so it enters the SAME buildPayloadFromProposals
  // loop: one mapping path, one coercion site. A blank entry produces no row,
  // hence no key in the payload.
  const manualRows: SpecSheetProposal[] = MANUAL_GEOMETRY_FIELDS.flatMap((f) => {
    const value = (manualGeometry[f.targetField] ?? '').trim()
    return value === ''
      ? []
      : [{ targetField: f.targetField, value, sourceUrl: '', passage: '', specId: 'manual-geometry' }]
  })
  const extractedRows: SpecSheetProposal[] = proposals ?? []
  // One last-writer-wins loop downstream: extracted rows first, manual rows
  // after — a field the person typed keeps their value; nothing is deleted.
  const allProposals: SpecSheetProposal[] = [...extractedRows, ...manualRows]
  const geometry=Object.fromEntries(allProposals.map(row=>[row.targetField,row.value]))
  const layout=Object.values(PLATE_CONFIGS).find(p=>p.rows===Number(geometry['topology.rows'])&&p.columns===Number(geometry['topology.columns']))
  const mergedSaveReady: boolean = allProposals.length > 0

  const handleExtract = async () => {
    if (!sheetUrl.trim()) return
    setState('extracting')
    setProposals(null)
    setExtractedFromUrl(null)
    setBlockInfo(null)
    setNoProposalsInfo(null)
    setErrorMessage(null)
    const frozenUrl = sheetUrl.trim()
    try {
      const result = await apiClient.extractSpecSheetProposals({
        url: frozenUrl,
        recordKind: 'labware',
      })

      if (result.configured === false) {
        setState('not_configured')
        setProposals([])
        return
      }

      if ('blocked' in result) {
        setState('blocked')
        setBlockInfo(result.blocked)
        setProposals([])
        return
      }

      const resultAny = result as unknown
      if (
        typeof resultAny === 'object' &&
        resultAny !== null &&
        'noProposals' in resultAny
      ) {
        const rp = resultAny as { noProposals: { url: string; reason: string } }
        setState('no_proposals')
        setNoProposalsInfo(rp.noProposals)
        setProposals([])
        return
      }

      setState('success')
      setProposals(result.proposals)
      setExtractedFromUrl(frozenUrl)
    } catch (err) {
      setState('error')
      setErrorMessage(err instanceof Error ? err.message : String(err))
    }
  }

  const handleSearchAnchor = () => {
    // A new search invalidates a stale pick: the person re-picks from the rows
    // that answer THIS query (no autopick, no carried-over first result).
    setOntologyRef(null)
    void searchOntology()
  }

  const handleSave = async () => {
    // u2geom: gate on the MERGED rows (extracted + manual) — a declaration with
    // no spec-sheet URL still commits; a wholly blank form does not.
    if (saving || !mergedSaveReady) return
    setSaving(true)
    try {
      const info = await apiClient.getSchema(LABWARE_DEFINITION_SCHEMA)
      const payload = buildPayloadFromProposals(allProposals, name.trim(), info.schema, extractedFromUrl ?? undefined, ontologyRef ?? undefined, recordId)
      if (!ontologyRef) {
        const reason = unanchoredReason.trim()
        if (!reason) {
          setErrorMessage('Cannot save: no ontology anchor chosen. Pick a matching term or enter a reason to save unanchored.')
          return
        }
        payload.unanchored_reason = reason
      }
      // Named refusal before the POST: Ajv on the server stays the sole validator,
      // but a payload that cannot satisfy the schema's required fields is refused
      // here by field name instead of round-tripping a 422.
      if (info.schema && typeof info.schema === 'object') {
        const invalid: string[] = []
        collectInvalidRequiredPaths(info.schema as Record<string, unknown>, payload, [], invalid)
        if (invalid.length > 0) {
          setErrorMessage(`Cannot save: missing or invalid: ${invalid.join(', ')}`)
          return
        }
      }
      if(onSave)await onSave(payload)
      else{
        await apiClient.createRecord(LABWARE_DEFINITION_SCHEMA, payload)
        if (onCheckSaved) onCheckSaved()
        else navigate('/lab/labware')
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err))
      onCheckSaved?.()
    } finally {
      setSaving(false)
    }
  }

  return (
    <AppShell brand="Add a labware definition">
      <div style={{ padding: '1rem' }} data-testid="lab-labware-new-page" data-journey-board="labware-creation" tabIndex={-1}>
        <h2>Add a labware definition</h2>
        {onSave&&<section className="labware-layout" aria-label="Plate layout">
          <strong>Plate layout</strong>
          <p>Choose a grid to fill in rows and columns, or enter custom dimensions below.</p>
          {Object.values(PLATE_CONFIGS).map(grid=><button type="button" key={grid.format} aria-pressed={grid===layout}
            onClick={()=>setManualGeometry(current=>({...current,'topology.rows':String(grid.rows),'topology.columns':String(grid.columns)}))}>
            {grid.format} wells · {grid.rows} × {grid.columns}
          </button>)}
          {layout&&<div role="img" aria-label={layout.format+'-well layout preview'} style={{maxWidth:420,pointerEvents:'none'}}>
            <PlateCanvas key={layout.format} format={layout.format}/>
          </div>}
          <style>{`
            .labware-layout { padding:12px; border:1px solid var(--cl-border); border-radius:8px; margin:12px 0; }
            .labware-layout button { padding:8px 12px; margin:8px 8px 0 0; border:1px solid var(--cl-border); border-radius:6px; cursor:pointer; }
            .labware-layout button[aria-pressed=true] { color:var(--cl-accent); background:var(--cl-accent-soft); border-color:currentColor; }
            .labware-layout svg { width:100%; height:auto; }
          `}</style>
        </section>}
        <p>
          Enter a name and a spec-sheet URL, then propose fields from the sheet. Without a sheet,
          declare the geometry you know below — only fields you fill in are saved; blank fields
          are left out of the record.
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginBottom: '1rem' }}>
          <input
            data-testid="lab-labware-name-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Labware name"
            style={{ padding: '0.4rem 0.6rem', border: '1px solid var(--cl-border)', borderRadius: '6px', background: 'var(--cl-bg-elev)' }}
          />
          <input
            data-testid="lab-labware-url-input"
            value={sheetUrl}
            onChange={(e) => setSheetUrl(e.target.value)}
            placeholder="Spec-sheet URL"
            style={{ padding: '0.4rem 0.6rem', border: '1px solid var(--cl-border)', borderRadius: '6px', background: 'var(--cl-bg-elev)' }}
          />
          <button
            type="button"
            data-testid="lab-labware-propose-button"
            onClick={() => void handleExtract()}
            disabled={!sheetUrl.trim() || state === 'extracting'}
            style={{ padding: '0.4rem 0.8rem', border: '1px solid var(--cl-border)', borderRadius: '6px', background: 'var(--cl-bg-elev)', cursor: 'pointer' }}
          >
            Propose fields
          </button>
        </div>

        {errorMessage && (
          <div data-testid="lab-labware-error" style={{ color: '#b00', marginBottom: '0.75rem' }}>
            {errorMessage}
          </div>
        )}

        {state === 'extracting' && (
          <div data-testid="lab-labware-extracting">Extracting proposals…</div>
        )}

        {state === 'not_configured' && (
          <div data-testid="lab-labware-not-configured">
            Spec-sheet extraction is not configured. No proposals can be generated.
          </div>
        )}

        {state === 'blocked' && blockInfo && (
          <div data-testid="lab-labware-blocked">
            <p>
              Fetch blocked for URL <code>{blockInfo.url}</code>: {blockInfo.reason}
            </p>
          </div>
        )}

        {state === 'no_proposals' && noProposalsInfo && (
          <div data-testid="lab-labware-no-proposals">
            <p>
              {noProposalsInfo.reason === 'empty_document'
                ? 'The document contained no extractable content.'
                : 'No fields on the sheet matched the labware extraction spec.'}
            </p>
            <p>URL: {noProposalsInfo.url}</p>
          </div>
        )}

        {/* u2geom — the manual geometry section. Always rendered: with or
            without an extraction, the person declares what they know here and
            blank entries stay out of the payload (never an invented value). */}
        <div
          data-testid="lab-labware-geometry"
          style={{ border: '1px solid var(--cl-border)', borderRadius: '6px', padding: '0.75rem', marginBottom: '1rem' }}
        >
          <h3 style={{ marginTop: 0 }}>Declare the geometry you know</h3>
          <p style={{ color: '#666', margin: '0.25rem 0 0.75rem', fontSize: '0.85rem' }}>
            No spec sheet, or the sheet did not state a field? Fill in only what you know.
            Blank fields are left out of the record.
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0,1fr))', gap: '0.5rem' }}>
            {MANUAL_GEOMETRY_FIELDS.map((field) => (
              <label
                key={field.testid}
                style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem', fontSize: '0.85rem' }}
              >
                {field.label}
                {field.kind === 'select' ? (
                  <select
                    data-testid={`lab-labware-geometry-${field.testid}`}
                    value={manualGeometry[field.targetField]}
                    onChange={(e) =>
                      setManualGeometry((m) => ({ ...m, [field.targetField]: e.target.value }))
                    }
                    style={{ padding: '0.4rem 0.6rem', border: '1px solid var(--cl-border)', borderRadius: '6px', background: 'var(--cl-bg-elev)' }}
                  >
                    <option value="">—</option>
                    {field.options?.map((opt) => (
                      <option key={opt} value={opt}>{opt}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    data-testid={`lab-labware-geometry-${field.testid}`}
                    value={manualGeometry[field.targetField]}
                    onChange={(e) =>
                      setManualGeometry((m) => ({ ...m, [field.targetField]: e.target.value }))
                    }
                    style={{ padding: '0.4rem 0.6rem', border: '1px solid var(--cl-border)', borderRadius: '6px', background: 'var(--cl-bg-elev)' }}
                  />
                )}
              </label>
            ))}
          </div>
        </div>

        {/* u3anchor — the ontology anchor. Rendered by the page route: search
            the EXISTING resolve spine, see namespace · curie — label per row,
            and pick ONE row. Nothing is picked without a click (D8 ghost-first);
            save refuses by name when no row was picked. */}
        <div
          data-testid="lab-labware-ontology"
          style={{ border: '1px solid var(--cl-border)', borderRadius: '6px', padding: '0.75rem', marginBottom: '1rem' }}
        >
          <h3 style={{ marginTop: 0 }}>Ontology anchor</h3>
          <p style={{ color: '#666', margin: '0.25rem 0 0.75rem', fontSize: '0.85rem' }}>
            Pick the term that names this labware. The anchor is saved only for the row you pick —
            nothing is chosen without a click.
          </p>
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', marginBottom: '0.5rem' }}>
            <input
              data-testid="lab-labware-ontology-search-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') handleSearchAnchor() }}
              placeholder="Search ontology terms..."
              style={{ flex: 1, padding: '0.4rem 0.6rem', border: '1px solid var(--cl-border)', borderRadius: '6px', background: 'var(--cl-bg-elev)' }}
            />
            <button
              type="button"
              data-testid="lab-labware-ontology-search-button"
              onClick={handleSearchAnchor}
              style={{ padding: '0.4rem 0.8rem', border: '1px solid var(--cl-border)', borderRadius: '6px', background: 'var(--cl-bg-elev)', cursor: 'pointer' }}
            >
              Search ontology
            </button>
          </div>
          {loadingOntology && <div>Searching ontologies…</div>}
          {ontologyError && <div style={{ color: '#b00' }}>{ontologyError}</div>}
          <ul data-testid="lab-labware-ontology-results" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {ontologyResults.map((candidate) => (
              <li key={`${candidate.source}-${candidate.curie}`}>
                <button
                  type="button"
                  data-testid="lab-labware-ontology-candidate"
                  onClick={() => {
                    setOntologyRef(ontologyRefFromCandidate(candidate))
                    setUnanchoredReason('')
                  }}
                  style={{ textAlign: 'left', width: '100%', padding: '0.5rem', margin: '0.25rem 0', border: '1px solid var(--cl-border)', borderRadius: '6px', background: 'var(--cl-bg-elev)', cursor: 'pointer' }}
                >
                  <span data-testid="lab-labware-ontology-namespace" style={{ fontWeight: 600 }}>{candidate.namespace}</span>
                  {' · '}{candidate.curie}{' — '}{candidate.label}
                </button>
              </li>
            ))}
          </ul>
          {ontologyRef ? (
            <div data-testid="lab-labware-ontology-anchor" style={{ marginTop: '0.5rem', fontSize: '0.9rem' }}>
              <span style={{ fontWeight: 600 }}>{ontologyRef.namespace}</span>
              {' · '}{ontologyRef.id}{' — '}{ontologyRef.label}
            </div>
          ) : (
            <div data-testid="lab-labware-ontology-none" style={{ marginTop: '0.5rem', fontSize: '0.85rem', color: '#666' }}>
              <label>
                Reason to save unanchored
                <input
                  value={unanchoredReason}
                  onChange={event => setUnanchoredReason(event.target.value)}
                  placeholder="Why does no term fit?"
                />
              </label>
            </div>
          )}
        </div>

        {/* u2geom — save affordance for the manual-declaration leg (no
            extraction, or extraction with no rows). The extracted-leg button
            lives with the proposals block; exactly one is rendered.
            L2-P1B-PRODUCT-IDENTITY-1: rendered in EVERY state of this leg —
            disabled with a visible one-line reason when nothing is declared,
            so a person always sees the control (and why it is idle) instead
            of a missing save button. It never invents a default payload:
            disabled means handleSave's mergedSaveReady gate returns early. */}
        {!(state === 'success' && proposals !== null && proposals.length > 0) && (
          <div style={{ marginTop: '0.5rem' }}>
            <button
              type="button"
              data-testid="lab-labware-save-button"
              onClick={() => void handleSave()}
              disabled={saving || !mergedSaveReady}
              style={{ padding: '0.4rem 0.8rem', border: '1px solid var(--cl-border)', borderRadius: '6px', background: 'var(--cl-bg-elev)', cursor: 'pointer' }}
            >
              {saving ? 'Saving…' : 'Save labware definition'}
            </button>
            {!mergedSaveReady && (
              <div
                data-testid="lab-labware-save-disabled-reason"
                style={{ marginTop: '0.3rem', fontSize: '0.85rem', color: '#666' }}
              >
                Nothing declared yet — enter a field below or propose fields from a spec sheet.
              </div>
            )}
          </div>
        )}

        {state === 'success' && proposals && proposals.length > 0 && (
          <div data-testid="lab-labware-proposals">
            <h3>Proposed fields</h3>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th style={{ textAlign: 'left', padding: '0.25rem' }}>Field</th>
                  <th style={{ textAlign: 'left', padding: '0.25rem' }}>Value</th>
                  <th style={{ textAlign: 'left', padding: '0.25rem' }}>Citation</th>
                </tr>
              </thead>
              <tbody>
                {proposals.map((proposal) => (
                  <tr key={proposal.targetField}>
                    <td style={{ padding: '0.25rem' }}>{proposal.targetField}</td>
                    <td style={{ padding: '0.25rem' }}>
                      {proposal.passage ? (
                        <span>{proposal.value}</span>
                      ) : null}
                    </td>
                    <td style={{ padding: '0.25rem', fontSize: '0.85rem' }}>
                      {proposal.passage ? (
                        <span data-testid={`citation-${proposal.targetField}`}>
                          {proposal.sourceUrl}: {proposal.passage}
                        </span>
                      ) : (
                        <span style={{ color: '#999' }}>No citation available</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <button
              type="button"
              data-testid="lab-labware-save-button"
              onClick={() => void handleSave()}
              disabled={saving}
              style={{ padding: '0.4rem 0.8rem', border: '1px solid var(--cl-border)', borderRadius: '6px', background: 'var(--cl-bg-elev)', cursor: 'pointer' }}
            >
              {saving ? 'Saving…' : 'Save labware definition'}
            </button>
          </div>
        )}
      </div>
    </AppShell>
  )
}
