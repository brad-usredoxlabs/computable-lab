import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useMaterialSearch } from '../../event-editor/material/useMaterialSearch'
import { apiClient, type VendorSearchResult } from '../../shared/api/client'
import { ontologyRefFromCandidate, type OntologyRef, type RecordRef } from '../../shared/ref'
import { useCreationField } from '../../collections/useCreationField'
import { materialJourneyCheckpoint, materialReturnBinding, materialReturnHref } from '../../agent/materialCreation'
import { ensureOntologyMaterial } from './materialCreation'
import { VendorProductBuilderModal } from './VendorProductBuilderModal'

/** The declared vendor/ontology door uses the existing resolve spine and
 * product builder. Search and selection stage input; acceptance owns writes. */
export function MaterialAcquisition() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const checkpoint = materialJourneyCheckpoint(params)
  const attempt = checkpoint?.checkpointId
  const initialName = params.get('prefillName') ?? ''
  const search = useMaterialSearch()
  const [ontology, setOntology] = useCreationField<OntologyRef | null>(attempt, 'ontology', null)
  const [product, setProduct] = useCreationField<VendorSearchResult | null>(attempt, 'product', null)
  const [building, setBuilding] = useState(false)
  const [vendors, setVendors] = useState<VendorSearchResult[]>([])
  const [vendorLoading, setVendorLoading] = useState(false)
  const [vendorError, setVendorError] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { search.setQuery(initialName) }, []) // seed once; subsequent edits belong to the person
  useEffect(() => {
    const q = search.query.trim()
    if (q.length < 2) { setVendors([]); setVendorLoading(false); return }
    let active = true
    setVendorLoading(true); setVendorError('')
    const timer = window.setTimeout(() => {
      apiClient.searchVendorProducts({ q, vendors: ['thermo', 'sigma', 'fisher', 'vwr', 'cayman', 'thomas'], limit: 10 })
        .then(result => { if (active) setVendors(result.items) })
        .catch(cause => { if (active) { setVendors([]); setVendorError(cause instanceof Error ? cause.message : String(cause)) } })
        .finally(() => { if (active) setVendorLoading(false) })
    }, 350)
    return () => { active = false; window.clearTimeout(timer) }
  }, [search.query])

  async function finish(ref: RecordRef) {
    setBusy(true); setError('')
    try {
      if (!checkpoint) { navigate('/lab/materials'); return }
      const saved = await apiClient.getRecord(ref.id)
      const materialId = ref.type === 'material' ? ref.id : (saved.payload.material_ref as RecordRef | undefined)?.id
      if (!materialId) throw new Error('The accepted product has no material concept.')
      const binding = await materialReturnBinding(checkpoint, materialId, ref.type === 'vendor-product' ? ref.id : undefined)
      navigate(materialReturnHref(params.get('returnTo') ?? '', binding))
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { setBusy(false) }
  }
  async function acceptConcept() {
    if (!ontology || busy) return
    setBusy(true); setError('')
    try { await finish(await ensureOntologyMaterial(ontology)) }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); setBusy(false) }
  }
  return <section aria-label="Add a material from a vendor or ontology">
    <h2>Add a material</h2>
    <label>Search materials
      <input value={search.query} onChange={event => search.setQuery(event.target.value)} placeholder="Material name or catalog number" />
    </label>
    <p>Choose an exact ontology term, or choose a vendor product and then its ontology term.</p>
    {search.error && <p role="alert">{search.error}</p>}
    {vendorError && <p role="alert">{vendorError}</p>}
    <h3>Ontology terms</h3>
    {search.loadingOntology && <p>Searching ontologies…</p>}
    <ul style={{ listStyle: 'none', padding: 0 }}>
      {search.ontologyResults.map(candidate => <li key={`${candidate.source}:${candidate.curie}`}>
        <button type="button" title={candidate.definition || candidate.label} onClick={() => {
          setOntology(ontologyRefFromCandidate(candidate)); setError(''); if (product) setBuilding(true)
        }}>{candidate.curie} — {candidate.label}</button>
      </li>)}
    </ul>
    <h3>Vendor products</h3>
    {vendorLoading && <p>Searching vendor catalogs…</p>}
    {!vendorLoading && !vendors.length && <p>No vendor matches. Ontology-only creation is available.</p>}
    <ul style={{ listStyle: 'none', padding: 0 }}>
      {vendors.map((candidate, index) => <li key={`${candidate.vendor}:${candidate.catalogNumber}:${index}`}>
        <button type="button" title={[candidate.name, candidate.description, candidate.productUrl].filter(Boolean).join('\n')}
          onClick={() => { setProduct(candidate); setError(''); if (ontology) setBuilding(true) }}>
          {candidate.vendor} · {candidate.catalogNumber} — {candidate.name}
        </button>
      </li>)}
    </ul>
    {product && !ontology && <p>Choose the exact ontology term for {product.name} ({product.catalogNumber}) above.</p>}
    {ontology && <div aria-label="Review material concept">
      <h3>Review material concept</h3>
      <p>{ontology.label} · {ontology.id}</p>
      <p>Ontology-only acceptance records the concept. Vendor, lot and inventory remain unspecified.</p>
      <button type="button" disabled={busy} onClick={() => { setProduct(null); void acceptConcept() }}>Accept ontology material</button>{' '}
      <button type="button" disabled={busy} onClick={() => setBuilding(true)}>Add vendor product</button>
    </div>}
    {error && <p role="alert">{error}</p>}
    {building && ontology && <VendorProductBuilderModal key={`${attempt ?? ''}:${ontology.id}`} isOpen ontologyRef={ontology}
      initialSearchResult={product} creationRequest={attempt} onClose={() => setBuilding(false)} onSave={ref => void finish(ref)} />}
  </section>
}
