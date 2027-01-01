import { useCallback, useEffect, useRef, useState } from 'react'
import {
  apiClient,
  type FormulationSummary,
  type MaterialSearchItem,
  type ResolveCandidate,
  type VendorExaHit,
} from '../../shared/api/client'
import { rankByLabelMatch } from '../../shared/search/rankByLabelMatch'
import { useVendorExaSearch } from '../../shared/vendor-exa/useVendorExaSearch'

/**
 * Debounced material search combining local DB (records + formulations)
 * with on-demand ontology lookups. The two layers are kept separate so we
 * can render them as distinct sections in the modal:
 *
 *  • local → instant, the 80% case (something you've already saved)
 *  • ontology → button-triggered, surfaces things you haven't created
 *    locally yet (e.g., a ChEBI compound the user wants to add)
 *
 * The ontology layer goes through the same `/resolve` spine the AI prompt
 * route uses — so the suggestions are the on-box ontology snapshot (OAK)
 * plus remote OLS4, ranked identically and carrying definitions for the
 * hover card. This is what makes the picker's results match the AI route.
 */

const LOCAL_DEBOUNCE_MS = 200
// Ontology resolve reaches remote OLS4, so it's debounced a little longer than
// the local DB layer to avoid hammering it on every keystroke.
const ONTOLOGY_DEBOUNCE_MS = 350
const SEARCH_LIMIT = 12
// Ontology hits get re-ranked client-side (exact/shortest first), so fetch a
// wider window than we'd show — otherwise the bare term ("isopropanol") can be
// buried below the spine's fetch cutoff by longer derivatives ("isopropanol
// dehydrogenase"). The list is scrollable, so a larger set is fine.
const ONTOLOGY_LIMIT = 40

/**
 * Accepted sources for the material picker's ontology section. The resolve
 * spine can emit `oak` (on-box OAK snapshot), `ols4` (remote) and `local-obo`
 * (on-box local-ontology tier serving the shipped .obo sources, e.g. LWO) —
 * all three carry real CURIEs and belong in the ontology list. Everything
 * else (local records, canonical terms, vendor hits, the tier-5 "mint"
 * affordance) belongs to its own section or affordance and is excluded here.
 * This constant IS the accepted-source registry: no client-side source
 * config exists (config/ontology-sources.yaml is a server-side loader list),
 * so the set is typed rather than data-driven until a client registry exists.
 */
export const ONTOLOGY_PICKER_SOURCES = new Set<ResolveCandidate['source']>([
  'oak',
  'ols4',
  'local-obo',
])

/**
 * A candidate belongs in the picker's ontology section iff its source is in
 * {@link ONTOLOGY_PICKER_SOURCES} and it carries a non-empty CURIE. Kept as a
 * module-level predicate (not an inline arrow) so it is unit-testable without
 * mounting the hook.
 */
export function isOntologyPickerCandidate(c: ResolveCandidate): boolean {
  return ONTOLOGY_PICKER_SOURCES.has(c.source) && Boolean(c.curie)
}

/**
 * Re-rank ontology hits so the closest term is on top (exact → prefix →
 * substring → other; shorter label first). Spine input is score-sorted, so the
 * stable sort keeps score order within a tie. See {@link rankByLabelMatch}.
 */
export function rankOntologyCandidates(candidates: ResolveCandidate[], query: string): ResolveCandidate[] {
  return rankByLabelMatch(candidates, (c) => c.label, query)
}

export interface UseMaterialSearchResult {
  /** Current input value the modal binds to. */
  query: string
  setQuery: (value: string) => void
  /** Local DB hits (saved materials, vendor reagents, prepared instances). */
  localResults: MaterialSearchItem[]
  /** Saved formulations matching the query. */
  formulations: FormulationSummary[]
  /** Ontology hits — empty until `searchOntology()` is called. */
  ontologyResults: ResolveCandidate[]
  /** Exa web hits for vendor products (catalog/labware/equipment). */
  exaResults: VendorExaHit[]
  /** True while Exa vendor search is in-flight. */
  loadingExa: boolean
  /** True while local fetches are in-flight. */
  loadingLocal: boolean
  /** True while ontology fetch is in-flight. */
  loadingOntology: boolean
  /** Latest error message from either layer, if any. */
  error: string | null
  /** Explicitly fire an ontology lookup with the current query. */
  searchOntology: () => Promise<void>
  /** Clear ontology results (e.g. when the query changes). */
  clearOntology: () => void
}

export function useMaterialSearch(): UseMaterialSearchResult {
  const [query, setQueryRaw] = useState('')
  const [localResults, setLocalResults] = useState<MaterialSearchItem[]>([])
  const [formulations, setFormulations] = useState<FormulationSummary[]>([])
  const [ontologyResults, setOntologyResults] = useState<ResolveCandidate[]>([])
  const [loadingLocal, setLoadingLocal] = useState(false)
  const [loadingOntology, setLoadingOntology] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Track the latest query so an outdated network response doesn't
  // overwrite the results for a newer query.
  const latestQueryRef = useRef('')
  latestQueryRef.current = query

  // Debounced local search. Fires on every query change but only
  // commits results if the query hasn't been superseded.
  useEffect(() => {
    const trimmed = query.trim()
    if (trimmed.length < 2) {
      setLocalResults([])
      setFormulations([])
      setLoadingLocal(false)
      return
    }
    setLoadingLocal(true)
    setError(null)
    const handle = window.setTimeout(async () => {
      // The two lookups are independent; do not couple their failures. A
      // formulations-summary error must not suppress the local material
      // results (and vice versa). A single Promise.all here meant one
      // rejection cleared both result sets and surfaced a blocking error,
      // hiding otherwise-addable materials.
      const [materials, formulations] = await Promise.allSettled([
        apiClient.searchMaterials({ q: trimmed, limit: SEARCH_LIMIT }),
        apiClient.getFormulationsSummary({ q: trimmed, limit: SEARCH_LIMIT }),
      ])
      if (latestQueryRef.current !== query) return
      setLocalResults(materials.status === 'fulfilled' ? (materials.value.items ?? []) : [])
      setFormulations(formulations.status === 'fulfilled' ? (formulations.value ?? []) : [])
      setError(
        materials.status === 'rejected'
          ? (materials.reason instanceof Error ? materials.reason.message : 'Material search failed')
          : null,
      )
      if (latestQueryRef.current === query) setLoadingLocal(false)
    }, LOCAL_DEBOUNCE_MS)
    return () => window.clearTimeout(handle)
  }, [query])

  const setQuery = useCallback((value: string) => setQueryRaw(value), [])

  // Exa web vendor-product layer, driven by the SAME query (controlled) so a
  // single keystroke updates local + ontology + vendor-Exa results together.
  const vendorExa = useVendorExaSearch({ category: 'catalog', controlled: { query } })

  const runOntologySearch = useCallback(async (trimmed: string) => {
    if (trimmed.length < 2) return
    setLoadingOntology(true)
    setError(null)
    try {
      const { candidates } = await apiClient.resolve({
        term: trimmed,
        surface: 'material-picker',
        kinds: ['material'],
        limit: ONTOLOGY_LIMIT,
      })
      if (latestQueryRef.current.trim() !== trimmed) return
      // Keep the true ontology tiers (on-box OAK snapshot, remote OLS4, and the
      // on-box local-ontology tier) that carry a CURIE. Local records are already
      // in their own section, and the tier-5 "mint" affordance is handled by
      // "Create new material…". Re-rank so the exact/shortest match leads (see
      // rankOntologyCandidates).
      const filtered = (candidates ?? []).filter(isOntologyPickerCandidate)
      setOntologyResults(rankOntologyCandidates(filtered, trimmed))
    } catch (err) {
      if (latestQueryRef.current.trim() !== trimmed) return
      setError(err instanceof Error ? err.message : 'Ontology search failed')
    } finally {
      if (latestQueryRef.current.trim() === trimmed) setLoadingOntology(false)
    }
  }, [])

  // Auto-fire the ontology resolve (debounced) alongside the local search, so a
  // single keystroke-driven search surfaces local terms AND ontology hits — the
  // user never has to click a second "search ontologies" button. Mirrors the AI
  // prompt's resolve() behavior.
  useEffect(() => {
    const trimmed = query.trim()
    if (trimmed.length < 2) {
      setOntologyResults([])
      setLoadingOntology(false)
      return
    }
    const handle = window.setTimeout(() => { void runOntologySearch(trimmed) }, ONTOLOGY_DEBOUNCE_MS)
    return () => window.clearTimeout(handle)
  }, [query, runOntologySearch])

  // Retained for callers that want to force a re-search; the effect above means
  // it's rarely needed now.
  const searchOntology = useCallback(
    () => runOntologySearch(latestQueryRef.current.trim()),
    [runOntologySearch],
  )
  const clearOntology = useCallback(() => setOntologyResults([]), [])

  return {
    query,
    setQuery,
    localResults,
    formulations,
    ontologyResults,
    exaResults: vendorExa.exaResults,
    loadingExa: vendorExa.loading,
    loadingLocal,
    loadingOntology,
    error,
    searchOntology,
    clearOntology,
  }
}
