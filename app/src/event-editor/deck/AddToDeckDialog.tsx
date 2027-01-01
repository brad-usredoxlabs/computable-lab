import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  LABWARE_CATEGORIES,
  LABWARE_TYPE_LABELS,
  createLabware,
  createLabwareFromDefinitionPayload,
  isLawnOnlyLabwareType,
  labwareRecordToEditorLabware,
  type Labware,
  type LabwareDefinitionSearchHit,
  type LabwareRecordPayload,
  type LabwareType,
} from '../../types/labware'
import {
  INSTRUMENT_KINDS,
  INSTRUMENT_KIND_LABELS,
  inferInstrumentKind,
  type InstrumentKind,
} from '../../types/labware'
import type { ResolveCandidate, VendorExaHit } from '../../shared/api/client'
import { apiClient } from '../../shared/api/client'
import { useVendorExaSearch } from '../../shared/vendor-exa/useVendorExaSearch'
import { InstrumentGlyph } from './InstrumentGlyphs'
import {
  isPlateCategory,
  labwareRowMatches,
  mergeAndRankDeckSources,
  splitLabDbDeckRows,
  TAB_KINDS,
  type AddDeckSourceItem,
  type AddDeckTab,
  type AddDeckUnavailableLine,
} from './addDeckDialogModel'

/**
 * AddToDeckDialog — the single "click a deck/bench point → place something
 * there" surface. Unifies the old `AddLabwareDialog` (catalog + Exa) and
 * `AddEquipmentDialog` (Exa instruments) behind a type-tab selector:
 *
 *   Plates | Labware | Equipment
 *
 * The caller captures the CLICK TARGET (a lawn point, or a deck slot) and passes
 * `onPick(labware)`; this dialog always means "place at the target you clicked."
 * Instruments are minted from an Exa equipment record into an `instrument`
 * lawn-only tile whose `sourceRecordId` is the canonical `EQP-…` record.
 *
 * Search is cross-source and merged (catalog + lab-definitions first, then Exa,
 * then ontology/resolve) by `mergeAndRankDeckSources`. Every tab shares one
 * query input and a name field, and addition is an explicit "Add to deck"
 * submit (not place-on-click) — so the user can name whatever they picked.
 */

interface AddToDeckDialogProps {
  open: boolean
  contextLabel: string
  surfaceKind: 'slot' | 'lawn'
  onClose: () => void
  /** Always "place at the target that was clicked". Target captured by caller. */
  onPick: (labware: Labware) => void
}

/** A lab-definition or local-equipment search hit, normalized across sources. */
interface LabDbHit {
  recordId: string
  label: string
  /** True when this is an equipment record (minted EQP-… or seeded) rather
   *  than a labware definition. */
  isInstrument: boolean
  /** The raw definition hit (topology, capacity, render hints) when this row
   *  came from the labware-definition search — present rows place via the
   *  definition factory with their grid intact (spec decision 1). */
  hit?: LabwareDefinitionSearchHit
}

/** One rendered, selectable row, carrying the payload needed to build on submit. */
type DeckRow =
  | { source: 'catalog'; key: string; label: string; labwareType?: LabwareType; instrumentKind?: InstrumentKind }
  | { source: 'lab-db'; key: string; label: string; record: LabwareRecordPayload; isInstrument: boolean; def?: LabwareDefinitionSearchHit }
  | { source: 'exa'; key: string; label: string; hit: VendorExaHit; isInstrument: boolean }
  | { source: 'ontology'; key: string; label: string; isInstrument: boolean }

const BADGE: Record<AddDeckSourceItem['source'], string> = {
  catalog: '',
  'lab-db': 'LAB',
  exa: 'WEB',
  ontology: '◇',
}

export function AddToDeckDialog({ open, contextLabel, surfaceKind, onClose, onPick }: AddToDeckDialogProps) {
  const [activeTab, setActiveTabState] = useState<AddDeckTab>('plates')
  const [query, setQuery] = useState('')
  const [customName, setCustomName] = useState('')
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [selectedKind, setSelectedKind] = useState<InstrumentKind>('generic')
  const [mintingKey, setMintingKey] = useState<string | null>(null)
  const [labDbHits, setLabDbHits] = useState<LabDbHit[]>([])
  const [loadingLabDb, setLoadingLabDb] = useState(false)
  const [ontologyCandidates, setOntologyCandidates] = useState<ResolveCandidate[]>([])
  const [loadingOntology, setLoadingOntology] = useState(false)

  // pickerdoor: the door navigates (PreviewActionBar.tsx:2 precedent) — real route, no writes.
  const navigate = useNavigate()

  // The two Exa categories reduce to: equipment tab → 'equipment', else 'labware'.
  // One hook (stable count above the early return); cleared query on tab switch
  // guarantees the next search uses the new tab's category.
  const exaCategory = activeTab === 'equipment' ? 'equipment' : 'labware'
  const vendorExa = useVendorExaSearch({ category: exaCategory, controlled: { query } })

  // Hide the Equipment tab on a deck slot (instruments are lawn-only — not
  // validatable/renderable on an automation deck).
  const tabs: AddDeckTab[] = surfaceKind === 'slot'
    ? ['plates', 'labware']
    : ['plates', 'labware', 'equipment']

  // Reset all draft state when the dialog (re)opens.
  useEffect(() => {
    if (!open) {
      setActiveTabState('plates')
      setQuery('')
      setCustomName('')
      setSelectedKey(null)
      setSelectedKind('generic')
      setMintingKey(null)
      setLabDbHits([])
      setOntologyCandidates([])
    }
  }, [open])

  // Escape closes.
  useEffect(() => {
    if (!open) return
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onClose])

  // Lab-definition search — the "defaults and what the lab has" tier for
  // plates + labware tabs. Fires even on an empty query so the lab catalog
  // shows at rest; never on the equipment tab.
  useEffect(() => {
    const trimmed = query.trim()
    if (activeTab === 'equipment' && trimmed.length < 2) {
      setLabDbHits([])
      setLoadingLabDb(false)
      return
    }
    setLoadingLabDb(true)
    const handle = window.setTimeout(async () => {
      try {
        if (activeTab === 'equipment') {
          // Local-equipment tier: seeded + previously-minted equipment records
          // (e.g. EQP-…) via the kind-aware /ai/search-records, kept LOCAL-only
          // so the just-added instrument leads the results. Web (Exa) hits that
          // /ai/search-records also returns are surfaced by the exa tier below.
          const res = await apiClient.searchRecords(trimmed, ['equipment'])
          setLabDbHits((res.results ?? [])
            .filter((r) => r.origin === 'local' && r.recordId)
            .map((r) => ({ recordId: r.recordId as string, label: r.title, isInstrument: true })))
        } else {
          const res = await apiClient.searchLabwareDefinitions({ q: trimmed, limit: 100 })
          setLabDbHits(res.hits.map((h) => ({
            recordId: h.recordId,
            label: h.label,
            isInstrument: false,
            hit: h,
            // The server's offerability decision, carried VERBATIM. Conditional
            // spread keeps an absent field ABSENT (pre-marker wire shape — the
            // row model fails open there); absent is not `offerable: undefined`.
            ...(h.offerable === undefined ? {} : { offerable: h.offerable }),
            ...(h.offer_reason === undefined ? {} : { offer_reason: h.offer_reason }),
          })))
        }
      } catch {
        setLabDbHits([])
      } finally {
        setLoadingLabDb(false)
      }
    }, 200)
    return () => window.clearTimeout(handle)
  }, [query, activeTab])

  // Ontology / resolve tier — only meaningful with a non-empty query, and only
  // for plates + labware (equipment ontology terms are absent by design).
  useEffect(() => {
    const trimmed = query.trim()
    if (trimmed.length < 1 || activeTab === 'equipment') {
      setOntologyCandidates([])
      setLoadingOntology(false)
      return
    }
    setLoadingOntology(true)
    const handle = window.setTimeout(async () => {
      try {
        const res = await apiClient.resolve({
          term: trimmed,
          kinds: [TAB_KINDS[activeTab] === 'instrument' ? 'equipment' : 'labware'],
          localOnly: true,
        })
        setOntologyCandidates(res.candidates.filter((c) => c.source !== 'mint'))
      } catch {
        setOntologyCandidates([])
      } finally {
        setLoadingOntology(false)
      }
    }, 200)
    return () => window.clearTimeout(handle)
  }, [query, activeTab])

  // Build the per-tab cross-source row set in the ranked order for rendering.
  const { rows, byKey, unavailableLines } = useMemo(() => {
    const by: Record<string, DeckRow> = {}
    const catalog: AddDeckSourceItem[] = []
    const labDb: AddDeckSourceItem[] = []
    const exa: AddDeckSourceItem[] = []
    const ontology: AddDeckSourceItem[] = []
    const unavailable: AddDeckUnavailableLine[] = []
    const trimmed = query.trim().toLowerCase()

    // Local labware definitions (plates/labware) AND local equipment records
    // (seeded + previously-minted EQP-…) share the same ranked "lab-db"
    // bucket, so local-first holds regardless of tab. Insulate each from the
    // catalog key-space (LabwareType names) by prefixing with `lab-db:`.
    const labwareHits = labDbHits.filter((hit) => !hit.isInstrument)
    // The dialog does NOT decide offerability — it consumes the SERVER's
    // decision (unit offerfilter) via the row model: `offerable: false` never
    // becomes a selectable row; it is one labelled, non-bindable line.
    // Equipment hits (searchRecords) carry no `offerable` and stay fully
    // choosable below.
    const split = splitLabDbDeckRows(labwareHits.map((hit) => {
      const h = hit.hit
      return {
        recordId: hit.recordId,
        label: hit.label,
        kind: 'labware-definition' as const,
        ...(h?.definitionId === undefined ? {} : { definitionId: h.definitionId }),
        ...(h?.offerable === undefined ? {} : { offerable: h.offerable }),
        ...(h?.offer_reason === undefined ? {} : { offer_reason: h.offer_reason }),
      }
    }))
    const offerableKeys = new Set(split.rows.map((row) => row.key))

    const represented = new Set<string>()
    for (const hit of labDbHits) {
      const types = hit.hit?.legacy_labware_types ?? []
      const profile = hit.hit?.render_hints?.profile
      if (surfaceKind === 'slot' && types.some(type => isLawnOnlyLabwareType(type as LabwareType))) continue
      if (profile && !trimmed && (activeTab === 'plates') !== (profile === 'plate')) continue
      if (trimmed && !labwareRowMatches(trimmed, hit.label)) continue
      const key = `lab-db:${hit.recordId}`
      if (!hit.isInstrument && !offerableKeys.has(key)) {
        // Non-offerable labware-definition: one labelled, non-bindable line —
        // never a row, never in the resolution map.
        const line = split.unavailable.find((line) => line.recordId === hit.recordId)
        if (line && !unavailable.some((existing) => existing.recordId === line.recordId)) {
          unavailable.push(line)
        }
        continue
      }
      for (const type of types) represented.add(type)
      labDb.push({ key, source: 'lab-db', label: hit.label, kind: hit.isInstrument ? 'instrument' : 'labware' })
      by[key] = {
        source: 'lab-db',
        key,
        label: hit.label,
        isInstrument: hit.isInstrument,
        ...(hit.hit ? { def: hit.hit } : {}),
        record: {
          kind: 'labware',
          recordId: hit.recordId,
          name: customName.trim() || hit.label,
          labwareType: 'other',
        },
      }
    }

    if (activeTab !== 'equipment') {
      for (const [type, label] of Object.entries(LABWARE_TYPE_LABELS) as Array<[LabwareType, string]>) {
        if (type === 'instrument') continue
        // The arbitrary-topology sentinel is a build-time tag, not a pickable
        // catalog entry — definitions arrive through the lab-db tier.
        if (type === 'definition' || represented.has(type)) continue
        const cat = LABWARE_CATEGORIES[type]
        const belongs = activeTab === 'plates' ? isPlateCategory(cat) : !isPlateCategory(cat)
        if (!belongs) continue
        if (surfaceKind === 'slot' && isLawnOnlyLabwareType(type)) continue
        if (trimmed && !labwareRowMatches(trimmed, label)) continue
        catalog.push({ key: type, source: 'catalog', label, kind: 'labware' })
        by[type] = { source: 'catalog', key: type, label, labwareType: type }
      }

      for (const hit of vendorExa.exaResults) {
        const key = `exa:${hit.url}`
        if (trimmed && !hit.title.toLowerCase().includes(trimmed)) continue
        exa.push({ key, source: 'exa', label: hit.title, kind: 'labware' })
        by[key] = { source: 'exa', key, label: hit.title, hit, isInstrument: false }
      }

      for (const candidate of ontologyCandidates) {
        const key = `onto:${candidate.curie}`
        if (trimmed && !candidate.label.toLowerCase().includes(trimmed)) continue
        ontology.push({ key, source: 'ontology', label: candidate.label, kind: 'labware' })
        by[key] = { source: 'ontology', key, label: candidate.label, isInstrument: false }
      }
    } else {
      // Generic instruments are the kind chips up top — clicking one selects
      // its key directly (see the chip onClick), so "Add to deck" enables
      // without any online match. They are NOT rendered as redundant rows;
      // seed only the resolution map so a chip selection builds on submit.
      for (const kind of INSTRUMENT_KINDS) {
        const key = `generic:${kind}`
        by[key] = { source: 'catalog', key, label: INSTRUMENT_KIND_LABELS[kind], instrumentKind: kind }
      }
      for (const hit of vendorExa.exaResults) {
        const key = `exa:${hit.url}`
        if (trimmed && !hit.title.toLowerCase().includes(trimmed)) continue
        exa.push({ key, source: 'exa', label: hit.title, kind: 'instrument' })
        by[key] = { source: 'exa', key, label: hit.title, hit, isInstrument: true }
      }
      for (const candidate of ontologyCandidates) {
        const key = `onto:${candidate.curie}`
        ontology.push({ key, source: 'ontology', label: candidate.label, kind: 'instrument' })
        by[key] = { source: 'ontology', key, label: candidate.label, isInstrument: true }
      }
    }

    return {
      rows: mergeAndRankDeckSources({ catalog, labDb, exa, ontology }),
      byKey: by,
      unavailableLines: unavailable,
    }
  }, [activeTab, query, customName, surfaceKind, labDbHits, ontologyCandidates, vendorExa.exaResults])

  const isEmptyResult =
    rows.length === 0 && unavailableLines.length === 0 && !vendorExa.loading && !loadingLabDb && !loadingOntology

  if (!open) return null

  function resetDraft() {
    // Clearing the query + selection scopes the next search to the new tab.
    setQuery('')
    setCustomName('')
    setSelectedKey(null)
  }

  function selectTab(next: AddDeckTab) {
    if (next === activeTab) return
    setActiveTabState(next)
    resetDraft()
  }

  async function buildLabware(row: DeckRow): Promise<Labware> {
    const name = customName.trim()
    switch (row.source) {
      case 'catalog':
        if (row.instrumentKind) {
          // A generic instrument chosen via the kind chips — pet the
          // silhouette onto an `instrument` labware and apply the custom name.
          const lab = createLabware('instrument', name || row.label)
          lab.instrumentKind = row.instrumentKind
          return lab
        }
        return createLabware(row.labwareType!, name || undefined)
      case 'lab-db':
        if (row.isInstrument) {
          // An existing (seeded or previously-minted) equipment record. Reuse
          // the record's canonical id and best-effort classify its silhouette
          // from the label; the custom name wins if given.
          const lab = createLabware('instrument', name || row.label)
          lab.sourceRecordId = row.record.recordId
          lab.instrumentKind = inferInstrumentKind(row.label)
          return lab
        }
        // Definition hits with topology place through the definition factory —
        // arbitrary rows × columns survive, no legacy-enum collapse (spec B1).
        // Topology-less payloads keep the legacy record mapper.
        if (row.def?.topology) {
          return createLabwareFromDefinitionPayload(row.def, name || row.def.label)
        }
        return labwareRecordToEditorLabware({
          kind: 'labware',
          recordId: row.record.recordId,
          name: name || row.record.recordId,
          labwareType: 'other',
        })
      case 'exa': {
        const created = await apiClient.createFromVendorExa(row.hit)
        if (row.isInstrument) {
          const instrument = createLabware('instrument', name || created.label)
          instrument.sourceRecordId = created.recordId
          instrument.notes = `Imported from Exa equipment search: ${row.hit.url}`
          instrument.instrumentKind =
            selectedKind !== 'generic' ? selectedKind : inferInstrumentKind(row.hit.title)
          return instrument
        }
        return labwareRecordToEditorLabware({
          kind: 'labware',
          recordId: created.recordId,
          name: name || created.label,
          labwareType: 'other',
        })
      }
      case 'ontology':
        // Best-effort: ontology tiers are sparse for labware/equipment. Map the
        // term onto a generic vessel/instrument; the CURIE is preserved in the
        // record provenance but the editor has no finer generic type than `tube`.
        return createLabware(
          row.isInstrument ? 'instrument' : 'tube',
          name || row.label,
        )
    }
  }

  async function handleSubmit() {
    if (!selectedKey || mintingKey) return
    const row = byKey[selectedKey]
    if (!row) return
    setMintingKey(selectedKey)
    try {
      onPick(await buildLabware(row))
      onClose()
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('Failed to add item to deck', error)
    } finally {
      setMintingKey(null)
    }
  }

  const selectedRow = selectedKey ? byKey[selectedKey] : null
  const trimmedQuery = query.trim()

  return (
    <div className="ee-dialog__scrim" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="ee-dialog" onClick={(e) => e.stopPropagation()}>
        <header className="ee-dialog__header">
          <span className="ee-dialog__title">Add to deck</span>
          <span className="ee-dialog__context">→ {contextLabel}</span>
          <button className="ee-dialog__close" onClick={onClose} aria-label="Close">×</button>
        </header>
        <div className="ee-dialog__tabs" role="group" aria-label="What to add">
          {tabs.map((tab) => (
            <button
              key={tab}
              type="button"
              className={`ee-dialog__tab${activeTab === tab ? ' ee-dialog__tab--active' : ''}`}
              aria-pressed={activeTab === tab}
              onClick={() => selectTab(tab)}
            >
              {tab === 'plates' ? 'Plates' : tab === 'labware' ? 'Labware' : 'Equipment'}
            </button>
          ))}
        </div>
        <input
          autoFocus
          type="text"
          className="ee-dialog__search"
          placeholder={
            activeTab === 'equipment'
              ? 'Search equipment… (e.g. shaker, plate reader, centrifuge)'
              : 'Search plates / labware…'
          }
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <input
          type="text"
          className="ee-dialog__search"
          placeholder="Name on deck (optional)"
          value={customName}
          onChange={(e) => setCustomName(e.target.value)}
        />
        {activeTab === 'equipment' ? (
          <div className="ee-dialog__kinds" role="group" aria-label="Instrument type">
            {INSTRUMENT_KINDS.map((kind) => (
              <button
                key={kind}
                type="button"
                className={`ee-dialog__kind${selectedKind === kind ? ' ee-dialog__kind--active' : ''}`}
                onClick={() => {
                setSelectedKind(kind)
                // Clicking a kind chip = add a generic instrument of that type:
                // make it the selected row so "Add to deck" enables immediately
                // (optional name applies). Clear any active query so a real /
                // search hit doesn't shadow the generic row.
                setQuery('')
                setSelectedKey(`generic:${kind}`)
              }}
                title={INSTRUMENT_KIND_LABELS[kind]}
                aria-pressed={selectedKind === kind}
              >
                <span className="ee-dialog__kind-glyph">
                  <InstrumentGlyph kind={kind} color="#ff922b" />
                </span>
                <span className="ee-dialog__kind-label">{INSTRUMENT_KIND_LABELS[kind]}</span>
              </button>
            ))}
          </div>
        ) : null}
        <div className="ee-dialog__body">
          {rows.map((row) => {
            const isSelected = selectedKey === row.key
            return (
              <button
                key={row.key}
                type="button"
                className={`ee-dialog__vendor-row${isSelected ? ' ee-dialog__vendor-row--selected' : ''}`}
                aria-pressed={isSelected}
                disabled={mintingKey !== null}
                onClick={() => setSelectedKey(row.key)}
              >
                <span className="ee-dialog__vendor-label">
                  {row.label}
                  {BADGE[row.source] ? (
                    <span className="ee-dialog__vendor-badge">{BADGE[row.source]}</span>
                  ) : null}
                </span>
                <span className="ee-dialog__vendor-sub">
                  {isSelected ? 'Selected — press "Add to deck" below' : sourceHint(row.source)}
                </span>
              </button>
            )
          })}
          {unavailableLines.map((line) => (
            // A named catalogue reference that is NOT this lab's stock: visible,
            // labelled with the server's reason, and NON-interactive — it never
            // enters `rows` or the resolution map, so it can never be selected
            // or placed (server decides offerability; the row model splits it).
            <span key={line.key} className="ee-dialog__nonbindable" aria-disabled="true">
              <span className="ee-dialog__nonbindable-label">
                {line.label}
                <span className="ee-dialog__vendor-badge">LAB</span>
              </span>
              {line.reason ? (
                <span className="ee-dialog__nonbindable-reason">{line.reason}</span>
              ) : null}
            </span>
          ))}
          {isEmptyResult ? (
            <div className="ee-dialog__empty">
              {emptyStateCopy(activeTab, trimmedQuery)}
              {/* pickerdoor: a missing type is a DECLARED absence with a next
                  step, not a silent "no" (architect-context-l2.md §2.15). Only
                  the labware tabs have a local create surface to point at; the
                  prefill carries the user's own words (trimmed + URL-encoded) —
                  never an invented value. Navigation only: zero POST /records. */}
              {trimmedQuery && activeTab !== 'equipment' ? (
                <button
                  type="button"
                  className="ee-dialog__create-door"
                  onClick={() => {
                    onClose()
                    navigate(`/lab/labware/new?prefillName=${encodeURIComponent(trimmedQuery)}`)
                  }}
                >
                  Create "{trimmedQuery}"…
                </button>
              ) : null}
            </div>
          ) : null}
          {vendorExa.loading ? <div className="ee-dialog__vendor-spinner">…</div> : null}
        </div>
        <footer className="ee-dialog__footer">
          <button type="button" className="ee-dialog__btn" onClick={onClose}>Close</button>
          <button
            type="button"
            className="ee-dialog__btn ee-dialog__btn--primary"
            disabled={!selectedRow || mintingKey !== null}
            aria-disabled={!selectedRow || mintingKey !== null}
            onClick={() => void handleSubmit()}
            title="Place the selected item at the point you clicked"
          >
            {mintingKey ? 'Adding…' : 'Add to deck'}
          </button>
        </footer>
      </div>
    </div>
  )
}

function sourceHint(source: DeckRow['source']): string {
  switch (source) {
    case 'catalog': return 'Default'
    case 'lab-db': return 'Your lab'
    case 'exa': return 'Exa'
    case 'ontology': return 'Ontology'
  }
}

/**
 * pickerdoor: the empty-state copy agrees in number with the tab's kind.
 * `plates`/`labware` are plural families ("No plates match"), `equipment`
 * singular ("No equipment matches") — one helper, not a branch per tab.
 * A blank query has nothing to name: the resting prompt stays as before.
 */
function emptyStateCopy(tab: AddDeckTab, trimmed: string): string {
  if (!trimmed) return 'Nothing here yet — type to search.'
  const kind = tab === 'plates' ? 'plates' : tab === 'labware' ? 'labware' : 'equipment'
  const verb = kind === 'equipment' ? 'matches' : 'match'
  return `No ${kind} ${verb} "${trimmed}".`
}