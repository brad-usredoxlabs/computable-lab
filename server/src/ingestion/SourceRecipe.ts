import { materialKey } from './ProtocolDocument.js'
import { object, token, contentHash } from '../revisions/RecordRevisionService.js'
import { volumeUnitDefinition } from '../ai/reconcileDraftQuantities.js'
import type { RecordEnvelope, RecordStore } from '../store/types.js'
const rows = (value: unknown) => (Array.isArray(value) ? value.map(object) : [])
// A candidate table is an index into the pinned source, never a source of
// quantities by itself. Require the complete heading and ordered list to agree.
export function sourceRecipe(candidate: unknown, source: string, name: string) {
  const tables = rows(object(candidate).tables).filter(
    ({ title }) =>
      typeof title === 'string' &&
      materialKey(title.replace(/^formulation\s*:\s*/i, '')) === materialKey(name),
  )
  const table = tables[0]
  const quote = table?.sourceText
  if (
    tables.length !== 1 ||
    !table ||
    typeof quote !== 'string' ||
    !quote.trim() ||
    source.split(quote).length !== 2
  )
    return
  const [heading, ...lines] = quote
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  const ingredients = rows(table.rows)
  if (heading !== table.title || lines.length !== ingredients.length || lines.length < 2) return
  const components = []
  for (const [index, ingredient] of ingredients.entries()) {
    const { Component: material, Amount: amount } = ingredient
    if (
      typeof material !== 'string' ||
      !material.trim() ||
      typeof amount !== 'string' ||
      lines[index]?.replace(/^(?:\d+[.)]|[-*])\s+/, '') !== amount + ' ' + material
    )
      return
    const match = /^(\d+(?:\.\d+)?)\s*([^\s]+)$/.exec(amount)
    const unit = match && volumeUnitDefinition(match[2]!)
    if (!unit || !Number.isFinite(Number(match![1])) || Number(match![1]) <= 0) return
    components.push({ material, volume: { value: Number(match![1]), unit: unit.unit } })
  }
  return { name, quote, components }
}

export function microliters(raw: unknown) {
  const { value, unit } = object(raw)
  const definition = typeof unit === 'string' && volumeUnitDefinition(unit)
  return definition && typeof value === 'number' ? value * definition.scale : undefined
}

export type SavedSource = { name: string; recordId: string; recipeId: string }

export async function matchSourceRecipe(
  recipe: NonNullable<ReturnType<typeof sourceRecipe>>,
  store: RecordStore,
  visible: (record: RecordEnvelope) => Promise<boolean>,
) {
  const pins: Array<{ recordId: string; revision: string }> = []
  async function read(id: unknown) {
    if (typeof id !== 'string') return
    const record = await store.get(id)
    const revision = record && token(record)
    if (!record || !revision || !(await visible(record))) return
    pins.push({ recordId: id, revision })
    return object(record.payload)
  }
  const candidates = (await store.list({ kind: 'recipe' })).filter((row) => {
    const name = object(row.payload).name
    return typeof name === 'string' && materialKey(name) === materialKey(recipe.name)
  })
  if (candidates.length !== 1) return
  const recipeId = candidates[0]!.recordId
  const saved = await read(recipeId)
  const recordId = object(saved?.output_material_spec_ref).id
  if (
    saved?.kind !== 'recipe' ||
    typeof recordId !== 'string' ||
    typeof saved.name !== 'string' ||
    materialKey(saved.name) !== materialKey(recipe.name)
  )
    return
  const spec = await read(recordId)
  const composition = rows(object(spec?.formulation).composition)
  const inputs = rows(saved.input_roles)
  if (
    spec?.kind !== 'material-spec' ||
    typeof spec.name !== 'string' ||
    materialKey(spec.name) !== materialKey(recipe.name) ||
    spec.formulation_kind !== 'defined_composition' ||
    !['proposed', 'in_review', 'active'].includes(String(spec.status)) ||
    composition.length !== recipe.components.length ||
    inputs.length !== composition.length ||
    contentHash(composition) !== contentHash(object(saved.output).composition ?? [])
  )
    return
  for (const [index, ingredient] of recipe.components.entries()) {
    const input = inputs[index]!
    const id = object(input.vendor_product_ref ?? input.material_ref).id
    if (
      id !== object(composition[index]?.component_ref).id ||
      microliters(input.quantity) !== microliters(ingredient.volume)
    )
      return
    const component = await read(id)
    if (
      !component ||
      ![component.name, ...(Array.isArray(component.synonyms) ? component.synonyms : [])].some(
        (label) => typeof label === 'string' && materialKey(label) === materialKey(ingredient.material),
      )
    )
      return
  }
  return { pins, saved: { name: spec.name, recordId, recipeId } }
}
