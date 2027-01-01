import { useEffect, useState, type ReactNode } from 'react'
import { apiClient, type VendorExaHit } from '../../shared/api/client'
import type { RecordRef } from '../../shared/ref'
import type { ProductReview } from '../../types/vendorProductIntake'

type Product = {recordId:string; payload:Record<string,unknown>}

// Only offer a shortcut for an unambiguous, linked catalog identity. A
// search-result title alone cannot distinguish variants or package sizes.
export function savedProductMatch(records: Product[], candidate: VendorExaHit, mappings: ProductReview['mappings']) {
  const values = (key:string) => [...new Set(mappings.filter(row=>row.field===key && row.value!=='').map(row=>String(row.value).trim()))]
  const vendors = values('vendor'), numbers = values('catalog_number')
  if (vendors.length > 1 || numbers.length > 1) return
  const vendor = vendors[0]?.toLowerCase(), number = numbers[0]
  const matches = records.filter(({payload:p}) => {
    if (p.kind !== 'vendor-product') return false
    const maker = String(p.vendor ?? '').trim().toLowerCase(), catalog = String(p.catalog_number ?? '').trim()
    if (!maker || !catalog || (vendor && vendor !== maker) || (number && number !== catalog)) return false
    return (vendor && number) || (candidate.url && candidate.url === p.product_url)
  })
  const match = matches.length === 1 ? matches[0] : undefined
  const material = match?.payload.material_ref as RecordRef | undefined
  if (typeof material?.id === 'string' && material.id.trim()) return match
}

export function SavedProductChoice({candidate, mappings, choose, back, children}: {
  candidate:VendorExaHit
  mappings:ProductReview['mappings']
  choose:(ref:RecordRef)=>Promise<void>
  back:()=>void
  children:(allowAutomaticSave:boolean)=>ReactNode
}) {
  const [match,setMatch] = useState<Product|null>()
  const [showDetails,setShowDetails] = useState(false)
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  useEffect(()=>{
    let active = true
    async function check() {
      const records: Product[] = []
      while (active) {
        const page = await apiClient.listRecordsByKind('vendor-product',200,records.length)
        if (!active) return
        records.push(...page.records)
        if (records.length >= page.total || !page.records.length) {
          const found = records.length === page.total ? savedProductMatch(records,candidate,mappings) : undefined
          setMatch(found ?? null)
          return
        }
      }
    }
    void check().catch(()=>{if(active)setMatch(null)})
    return ()=>{active=false}
    // Keyed by the selection. Editing the full review must never interrupt it.
  },[])
  if (match === undefined) return <p role="status">Checking saved products…</p>
  if (!match || showDetails) return <>{children(!match)}</>
  const label = String(match.payload.name ?? candidate.title)
  return <section className="material-acquisition" data-journey-board="material-acquisition" aria-label="Saved product">
    <div className="material-acquisition__content">
      <button type="button" disabled={busy} onClick={back}>Back to search</button>
      <h2>{label}</h2>
      <p>{String(match.payload.vendor)} · Catalog {String(match.payload.catalog_number)}</p>
      <p>This product is linked to a saved material. Using it leaves the catalog and inventory unchanged.</p>
      <button type="button" disabled={busy} onClick={()=>setShowDetails(true)}>Review source details</button>
      {error && <p role="alert">{error}</p>}
    </div>
    <footer className="material-acquisition__actions">
      <button type="button" className="material-acquisition__confirm" disabled={busy} onClick={async()=>{
        setBusy(true)
        try { await choose({kind:'record',type:'vendor-product',id:match.recordId,label}) }
        catch (cause) {setError((cause as Error).message)}
        finally {setBusy(false)}
      }}>Use saved product</button>
    </footer>
  </section>
}
