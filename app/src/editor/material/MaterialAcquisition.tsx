import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { apiClient } from '../../shared/api/client'
import { useCreationField } from '../../collections/useCreationField'
import { materialJourneyCheckpoint, materialReturnBinding, materialReturnHref } from '../../agent/materialCreation'
import { ensureOntologyMaterial, rememberMaterialSpelling } from './materialCreation'
import { MaterialSearch } from '../../shared/taptab/slashMenu/MaterialSearch'
import type { SlashSuggestion } from '../../shared/taptab/slashMenu/types'
import { useSurfaceRegistry } from '../../shared/surfaces/registry'
import type { RecordRef } from '../../shared/ref'

/** A focused material-identity task. Search and selection are read-only;
 * confirmation uses the existing /m materialization and committed return spine. */
export function MaterialAcquisition() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const checkpoint = materialJourneyCheckpoint(params)
  const registry = useSurfaceRegistry()
  const allowedKinds = registry?.find(surface => surface.id === 'material-acquisition')?.selectableKinds ?? []
  const [selected, setSelected] = useState<SlashSuggestion | null>(null)
  const [savedSelection, setSavedSelection] = useCreationField<{ key: string; label: string } | null>(checkpoint?.checkpointId, 'search-selection', null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function accept() {
    if (!selected || busy) return
    setBusy(true); setError('')
    try {
      let ref: RecordRef
      if (selected.key.startsWith('ontology:') && selected.mention.type === 'material') {
        const id = selected.mention.id
        const namespace = selected.detail?.ontology ?? id.split(':')[0]
        ref = await ensureOntologyMaterial({ kind: 'ontology', namespace, id, label: selected.label })
      } else {
        const mention = selected.resolveMention ? await selected.resolveMention() : selected.mention
        if (!mention || mention.type !== 'material' || !mention.id) throw new Error('Choose a material result before continuing.')
        ref = { kind: 'record', type: mention.entityKind, id: mention.id, label: mention.label }
      }
      if (!checkpoint) { navigate(`/record/${encodeURIComponent(ref.id)}`); return }
      const saved = await apiClient.getRecord(ref.id)
      if (saved.payload.kind !== 'material' && saved.payload.kind !== 'vendor-product')
        throw new Error('This question needs a material identity. Choose its material concept or catalog product rather than a preparation or aliquot.')
      const materialId = saved.payload.kind === 'material' ? ref.id : (saved.payload.material_ref as RecordRef | undefined)?.id
      if (!materialId) throw new Error('The selected product has no material concept. Review its record before continuing.')
      await rememberMaterialSpelling(ref.id, params.get('prefillName') ?? '')
      const binding = await materialReturnBinding(checkpoint, materialId, saved.payload.kind === 'vendor-product' ? ref.id : undefined)
      navigate(materialReturnHref(params.get('returnTo') ?? '', binding, params.get('clarificationRequest') ?? undefined))
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { setBusy(false) }
  }
  return <section className="material-acquisition" aria-label="Choose a material">
    <div className="material-acquisition__content">
      <h2>Add a material</h2>
      <p>Find the material you meant, then confirm to return to your conversation.</p>
      <MaterialSearch disabled={busy} initialQuery={params.get('prefillName') ?? ''}
        onQueryChange={() => { setSelected(null); setSavedSelection(null); setError('') }} {...(checkpoint ? { allowedKinds } : {})}
        onSelect={item => { if (!busy) { setSelected(item); setSavedSelection({ key: item.key, label: item.label }); setError('') } }} />
      {!selected && savedSelection && <p>Previously selected: {savedSelection.label}. Select it in the search results to review it again.</p>}
      {selected && <section className="material-acquisition__review" aria-label="Review selected material">
        <h3>{selected.label}</h3>
        <p>{selected.badge} · {selected.subtitle ?? ('id' in selected.mention ? selected.mention.id : '')}</p>
        {selected.detail?.definition && <p>{selected.detail.definition}</p>}
        <p>Confirms this material identity. Inventory and physical additions still require their own confirmation.</p>
        {checkpoint && params.get('prefillName')?.trim() && <p>Remember “{params.get('prefillName')}” as a name for this material in your lab.</p>}
      </section>}
      {error && <p role="alert">{error}</p>}
    </div>
    <footer className="material-acquisition__actions" aria-label="Material confirmation">
      <p className="material-acquisition__selection" title={selected?.label}>{selected ? selected.label : 'Select a search result to continue.'}</p>
      <button className="material-acquisition__confirm" type="button" disabled={!selected || busy} onClick={() => void accept()}>{busy ? 'Saving…' : checkpoint ? 'Use material and return' : 'Use material'}</button>
    </footer>
  </section>
}
