import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  resolveEquipment,
  resolveLabware,
  resolveMaterial,
  resolveProtocol,
  resolveSource,
  resolveTarget,
} from './resolvers'
import type { SlashResolverContext } from './types'
import { __resetCandidateRankingPolicy, __setCandidateRankingPolicy } from './policy'
import type { CandidateRankingPolicy } from './clarifyPickerRanking'

// SHORTHAND-CORPUS WS6 D1: the vendor Exa tier is a DECLARED capability
// (integrations.exa), not a default. Stub the flag seam so each test declares
// the capability; the gate logic under test lives in resolvers.ts (which
// mirrors the server's normalizeConfig semantics via integrationFlags).
const flags = vi.hoisted(() => ({ exaVendorEnabled: vi.fn<[], boolean>() }))
vi.mock('../../lib/integrationFlags', () => ({
  exaVendorEnabled: () => flags.exaVendorEnabled(),
}))

function ctx(
  overrides: Partial<SlashResolverContext> = {},
): SlashResolverContext {
  return {
    selection: null,
    signal: new AbortController().signal,
    ...overrides,
  }
}

const fetchSpy = vi.fn()

/**
 * L2-CLARIFY-PICKER-1: the declared candidate-ranking policy, byte-mirroring the
 * `schema/lab/material-profile.registry.yaml` `candidate_ranking` block (OQ2).
 * The resolver reads this from the module cache (./policy); seeding it in
 * beforeEach makes the resolver path deterministic and — critically — means
 * `getCandidateRankingPolicy` NEVER fires a fetch (no extra request pollutes
 * the mock queue, so the byte-stability + request-shape pins hold).
 */
const DECLARED: CandidateRankingPolicy = {
  containsSectionLabel: 'contains "{label}" ({count})',
  families: {
    'saved-stock': { rank: 0, canBeDefault: true },
    'vendor-reagent': { rank: 1, canBeDefault: true },
    'prepared-material': { rank: 2, canBeDefault: true },
    'biological-derived': { rank: 3, canBeDefault: true },
    'concept-only': { rank: 4, canBeDefault: true },
    composition: { rank: 4, canBeDefault: false },
  },
}

beforeEach(() => {
  fetchSpy.mockReset()
  vi.stubGlobal('fetch', fetchSpy)
  // L2-CLARIFY-PICKER-1: default to NO declared ranking (byte-stable, no fetch)
  // so the pre-existing request-shape / byte-stability pins are untouched. The
  // P1 ranking tests seed DECLARED explicitly.
  __resetCandidateRankingPolicy()
  __setCandidateRankingPolicy(null)
  // Default declared capability: Exa ON (the server default when the config
  // carries no `enabled: false`). The D1 tests below flip it explicitly.
  flags.exaVendorEnabled.mockReset()
  flags.exaVendorEnabled.mockResolvedValue(true)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function mockSearchResponse(
  hits: Array<{
    recordId: string
    kind: string
    label: string
    jsonLdId?: string
    facets?: Record<string, never>
  }>,
) {
  fetchSpy.mockResolvedValueOnce({
    ok: true,
    json: async () => ({
      hits: hits.map((h) => ({
        recordId: h.recordId,
        jsonLdId: h.jsonLdId ?? `https://computable-lab.com/${h.kind}/${h.recordId}`,
        kind: h.kind,
        label: h.label,
        facets: h.facets ?? {},
        updatedAt: null,
      })),
      total: hits.length,
      facetCounts: {},
    }),
  } as Response)
}

describe('resolveMaterial', () => {
  it('maps material search hits and formulation summaries to material suggestions', async () => {
    fetchSpy
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          items: [
            {
              recordId: 'MINST-HEPG2',
              kind: 'material-instance',
              title: 'HepG2 P12',
              category: 'prepared-material',
              subtitle: 'Existing prepared material',
            },
            {
              recordId: 'MAT-TRIS',
              kind: 'material',
              title: 'Tris',
              category: 'concept-only',
            },
          ],
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          items: [
            {
              recipeId: 'REC-ROT',
              recipeName: 'Rotenone stock',
              recipeTags: [],
              outputSpec: {
                id: 'MSP-ROT-1MM',
                name: '1 mM rotenone in DMSO',
                concentration: { value: 1, unit: 'mM' },
                solventLabel: 'DMSO',
              },
              inputRoles: [],
              steps: [],
              availableInstances: [],
            },
          ],
        }),
      } as Response)

    const out = await resolveMaterial('tris', ctx())
    // 3 search/formulation hits + the pinned tier-5 mint affordance
    // (creation-entry-points spec §6) which is always offered last.
    expect(out).toHaveLength(4)
    expect(out[3]).toMatchObject({
      key: 'mint:tris',
      badge: 'New',
      pinBottom: true,
    })
    expect(out[3]?.resolveMention).toBeTypeOf('function')
    expect(out[0]).toMatchObject({
      key: 'material-spec:MSP-ROT-1MM',
      label: '1 mM rotenone in DMSO',
      badge: 'Formulation',
      mention: {
        type: 'material',
        entityKind: 'material-spec',
        id: 'MSP-ROT-1MM',
      },
    })
    expect(out[1]).toMatchObject({
      key: 'material-instance:MINST-HEPG2',
      badge: 'Instance',
      mention: {
        type: 'material',
        entityKind: 'material-instance',
        id: 'MINST-HEPG2',
      },
    })
    // L2-TERM-1 (UC-D4): a bare workspace material record is a LOCAL record
    // of this lab — it badges Local with an honest subtitle, never Ontology.
    expect(out[2]).toMatchObject({
      key: 'material:MAT-TRIS',
      badge: 'Local',
      subtitle: 'Local record',
      mention: { type: 'material', entityKind: 'material', id: 'MAT-TRIS' },
    })
  })

  it('surfaces the canonical identity-spine term (tier 0) in the streaming resolve additions', async () => {
    // First-paint workspace search + formulation summary return nothing, so the
    // only thing that can surface is the tier-0 canonical-term hit streamed via
    // the below-first-paint resolve() calls.
    fetchSpy.mockResolvedValueOnce({ ok: true, json: async () => ({ items: [] }) } as Response)
    fetchSpy.mockResolvedValueOnce({ ok: true, json: async () => ({ items: [] }) } as Response)
    // localOnly resolve → canonical-term at tier 0
    fetchSpy.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        candidates: [
          {
            curie: 'local:TERM-faecalibacterium-prausnitzii-0001',
            label: 'Faecalibacterium prausnitzii',
            namespace: 'local',
            tier: 0,
            level: 'unknown',
            score: 1.2,
            source: 'canonical-term',
          },
        ],
      }),
    } as Response)
    // full resolve → empty (the canonical hit already landed above)
    fetchSpy.mockResolvedValueOnce({ ok: true, json: async () => ({ candidates: [] }) } as Response)

    const additions: Awaited<ReturnType<typeof resolveMaterial>>[number][] = []
    const more = (items: typeof additions) => additions.push(...items)
    const out = await resolveMaterial('f praaus', ctx({ onUpdate: more }))
    // initial paint: no workspace hits, just the pinned mint affordance
    expect(out.filter((s) => s.key !== 'mint:f praaus')).toHaveLength(0)

    // Allow the async below-first-paint stream to resolve.
    await new Promise((r) => setTimeout(r, 0))
    expect(additions.length).toBeGreaterThan(0)
    const canonical = additions.find((s) => s.badge === 'Canonical')
    expect(canonical).toBeDefined()
    expect(canonical).toMatchObject({
      key: 'term:TERM-faecalibacterium-prausnitzii-0001',
      label: 'Faecalibacterium prausnitzii',
      badge: 'Canonical',
      subtitle: 'TERM-faecalibacterium-prausnitzii-0001',
      mention: {
        type: 'material',
        entityKind: 'material',
        // local: prefix stripped — references the canonical TERM record id
        id: 'TERM-faecalibacterium-prausnitzii-0001',
      },
    })
  })

  it('keeps the ontology tier for a true ontology hit (namespace badge + the map fallback)', async () => {
    // This case pins ontology mapping; vendor concurrency is covered below.
    flags.exaVendorEnabled.mockResolvedValue(false)
    // L2-TERM-1 (UC-D4): true ontology hits (OAK/OLS4) keep the ontology
    // vocabulary — a namespaced hit badges its namespace, a namespace-less
    // hit falls back to the map's 'Ontology' word. The Local/Composition
    // tiers are for records and composites; a real ontology hit must still
    // read as ontology.
    fetchSpy.mockResolvedValueOnce({ ok: true, json: async () => ({ items: [] }) } as Response)
    fetchSpy.mockResolvedValueOnce({ ok: true, json: async () => ({ items: [] }) } as Response)
    // localOnly resolve → nothing (the workspace tier is empty)
    fetchSpy.mockResolvedValueOnce({ ok: true, json: async () => ({ candidates: [] }) } as Response)
    // full resolve → one OAK hit with a namespace + one OLS4 hit without
    fetchSpy.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        candidates: [
          {
            curie: 'XCO:0000988',
            label: "Dulbecco's Modified Eagle's Medium",
            namespace: 'XCO',
            tier: 1,
            level: 'unknown',
            score: 0.9,
            source: 'oak',
          },
          {
            curie: 'GO:0006915',
            label: 'apoptotic process',
            namespace: '',
            tier: 2,
            level: 'concept',
            score: 0.8,
            source: 'ols4',
          },
        ],
      }),
    } as Response)

    const additions: Awaited<ReturnType<typeof resolveMaterial>>[number][] = []
    const more = (items: typeof additions) => additions.push(...items)
    await resolveMaterial('dmem', ctx({ onUpdate: more }))
    await new Promise((r) => setTimeout(r, 0))

    expect(additions.find((s) => s.key === 'ontology:XCO:0000988')?.badge).toBe('XCO')
    // The namespace-less hit takes the vocabulary map's fallback word — the
    // ontology word is reserved for ontology rows, never local/composite.
    expect(additions.find((s) => s.key === 'ontology:GO:0006915')?.badge).toBe('Ontology')
  })
})

describe('resolveLabware', () => {
  it('maps to labware suggestions', async () => {
    mockSearchResponse([{ recordId: 'LBW-96', kind: 'labware', label: '96-well plate' }])
    const out = await resolveLabware('96', ctx())
    expect(out[0]?.badge).toBe('Labware')
    expect(out[0]?.mention).toMatchObject({ type: 'labware', id: 'LBW-96' })
  })
})

describe('L2-P1-BIND-ID-1 recbyid — a Definition row is offered only with a recordId this lab holds', () => {
  // The picker must never offer a mention id no record has. Identity is a
  // record id, never a name: the fix is at the mention consumer, so a
  // catalogue-only definition (a registry recordId this lab's record store
  // does not hold) surfaces as a DISABLED diagnostic naming the missing id —
  // never a selectable row. After the seedreg rename the 96-well deepwell
  // registry entry carries the surviving store recordId (held here), so the
  // catalogue-only case is exercised with a genuinely registry-only id (the
  // 25 mL beaker: vendored in the registry, never seeded into this lab).
  it('offers a Definition row only when its recordId is in this lab; a catalogue-only id becomes ONE disabled diagnostic naming it', async () => {
    mockSearchResponse([{ recordId: 'LBW-96', kind: 'labware', label: '96-well plate' }])
    // searchLabwareDefinitions: one hit is a real lab record, the other is a
    // registry-only catalogue id (vendored in the registry, never seeded).
    fetchSpy.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        hits: [
          { recordId: 'lbw-def-generic-96-well-deep-plate', label: 'Generic 96-Well Deep Well Plate', kind: 'labware-definition' },
          { recordId: 'lbw-def-generic-beaker-25ml', label: '25 mL Beaker', kind: 'labware-definition' },
        ],
        total: 2,
      }),
    } as Response)
    // listRecordsByKind('labware-definition'): the lab holds exactly the deep-plate record.
    fetchSpy.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        records: [
          {
            recordId: 'lbw-def-generic-96-well-deep-plate',
            schemaId: 'https://computable-lab.com/schema/computable-lab/labware-definition.schema.yaml',
            payload: {
              kind: 'labware-definition',
              recordId: 'lbw-def-generic-96-well-deep-plate',
              display_name: 'Generic 96-Well Deep Well Plate',
            },
          },
        ],
        total: 1,
      }),
    } as Response)

    const out = await resolveLabware('deepwell', ctx({ onUpdate: () => {} }))

    // recordId PRESENT in the lab's records → the existing selectable
    // Definition row, unchanged.
    const held = out.find((s) => s.key === 'labware:lbw-def-generic-96-well-deep-plate')
    expect(held).toBeDefined()
    expect(held?.badge).toBe('Definition')
    expect(held?.disabled).toBeUndefined()
    expect(held?.mention).toMatchObject({ type: 'labware', id: 'lbw-def-generic-96-well-deep-plate' })

    // recordId ABSENT → NO selectable row. Instead ONE disabled diagnostic
    // row naming the missing id (visible to the person, not silently dropped).
    const unavailable = out.filter((s) => s.badge === 'Unavailable')
    expect(unavailable).toHaveLength(1)
    expect(unavailable[0]?.disabled).toBe(true)
    expect(unavailable[0]?.label).toBe("Not in this lab's records: 25 mL Beaker")
    expect(unavailable[0]?.subtitle).toBe('lbw-def-generic-beaker-25ml')
    expect(unavailable[0]?.mention).toMatchObject({
      type: 'labware',
      id: 'lbw-def-generic-beaker-25ml',
    })

    // The channel is closed by construction, not by luck: NO enabled row may
    // carry a mention id the lab's records do not hold.
    const enabled = out.filter((s) => !s.disabled)
    for (const row of enabled) {
      if (row.badge === 'Definition') {
        expect(row.mention).toMatchObject({ type: 'labware', id: 'lbw-def-generic-96-well-deep-plate' })
      }
      expect(row.mention).not.toMatchObject({
        type: 'labware',
        id: 'lbw-def-generic-beaker-25ml',
      })
    }
  })

  it('keeps offering the Definition rows (today behaviour) when listRecordsByKind throws, and does not fail the menu', async () => {
    mockSearchResponse([])
    fetchSpy.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        hits: [{ recordId: 'lbw-def-x-plate', label: 'X plate', kind: 'labware-definition' }],
        total: 1,
      }),
    } as Response)
    fetchSpy.mockRejectedValueOnce(new Error('records API down'))

    const out = await resolveLabware('x', ctx({ onUpdate: () => {} }))
    expect(out.find((s) => s.key === 'labware:lbw-def-x-plate')?.badge).toBe('Definition')
  })
})


describe('resolveEquipment', () => {
  it('maps local equipment records to equipment suggestions', async () => {
    mockSearchResponse([{ recordId: 'EQP-CENTRIFUGE', kind: 'equipment', label: 'Benchtop centrifuge' }])

    const out = await resolveEquipment('centrifuge', ctx())
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({
      key: 'equipment:EQP-CENTRIFUGE',
      badge: 'Equipment',
      mention: { type: 'equipment', id: 'EQP-CENTRIFUGE', label: 'Benchtop centrifuge' },
    })
  })

  it('offers Exa-backed equipment creation when local search misses', async () => {
    mockSearchResponse([])
    fetchSpy.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        configured: true,
        query: 'centrifuge',
        items: [{
          id: 'exa-1',
          title: 'Eppendorf 5424R centrifuge',
          url: 'https://example.com/5424r',
          snippet: 'Benchtop laboratory centrifuge',
          category: 'equipment',
          source: 'exa',
        }],
      }),
    } as Response)

    const additions: Awaited<ReturnType<typeof resolveEquipment>>[number][] = []
    const more = (items: typeof additions) => additions.push(...items)
    const out = await resolveEquipment('centrifuge', ctx({ onUpdate: more }))
    // Initial paint: no local equipment records, so nothing inline.
    expect(out).toHaveLength(0)

    // The Exa vendor tier streams in via onUpdate with a mint-on-select mention.
    await new Promise((r) => setTimeout(r, 0))
    expect(additions.length).toBeGreaterThan(0)
    expect(additions[0]).toMatchObject({
      key: 'vendor-exa:https://example.com/5424r',
      badge: 'Web',
      mention: { type: 'equipment', id: '', label: 'Eppendorf 5424R centrifuge' },
    })
    expect(additions[0]?.resolveMention).toBeTypeOf('function')

    fetchSpy.mockResolvedValueOnce({
      ok: true,
      status: 201,
      json: async () => ({
        success: true,
        recordId: 'EQP-EPPENDORF-5424R',
        label: 'Eppendorf 5424R centrifuge',
        ref: { kind: 'record', id: 'EQP-EPPENDORF-5424R', type: 'equipment', label: 'Eppendorf 5424R centrifuge' },
        record: {},
      }),
    } as Response)
    await expect(additions[0]!.resolveMention!()).resolves.toEqual({
      type: 'equipment',
      id: 'EQP-EPPENDORF-5424R',
      label: 'Eppendorf 5424R centrifuge',
    })
  })
})

describe('SHORTHAND-CORPUS WS6 D1 — the vendor Exa tier honors the declared integration flag', () => {
  it('streams vendor results while ontology lookups are still pending',async()=>{
    const pending=new Promise<Response>(()=>{})
    fetchSpy.mockImplementation(async(input:RequestInfo|URL)=>{
      const url=String(input)
      if(url.includes('/resolve'))return pending
      return {ok:true,json:async()=>url.includes('/vendor/exa/search')?{configured:true,items:[{id:'vendor',title:'Vendor clofibrate',url:'https://vendor.example/clofibrate',category:'catalog',source:'exa'}]}:{items:[]}} as Response
    })
    const update=vi.fn()
    await resolveMaterial('clofibrate',ctx({onUpdate:update}))
    await vi.waitFor(()=>expect(update).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({key:'vendor-exa:https://vendor.example/clofibrate'})])))
  })
  for (const reason of ['key_rejected', 'not_configured'] as const) {
    it(`reports ${reason} without discarding local material matches`, async () => {
      fetchSpy.mockImplementation(async (input: RequestInfo | URL) => ({
        ok: true,
        json: async () => String(input).includes('/vendor/exa/search')
          ? { configured: false, reason, items: [] }
          : { items: String(input).includes('/materials/search') ? [{ recordId: 'MAT-CLOFIBRATE', kind: 'material', title: 'Clofibrate', category: 'concept-only' }] : [], candidates: [] },
      } as Response))
      const status = vi.fn()
      const out = await resolveMaterial('clofibrate', ctx({ onUpdate: vi.fn(), onVendorStatus: status }))
      await vi.waitFor(() => expect(status).toHaveBeenCalledWith(reason))
      expect(out.some(row => row.label === 'Clofibrate')).toBe(true)
      expect(status).toHaveBeenCalledWith('searching')
      expect(status).not.toHaveBeenCalledWith('ready')
    })
  }
  it('reports a transient vendor failure and retries on the next search', async () => {
    let fail = true
    fetchSpy.mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).includes('/vendor/exa/search')) {
        if (fail) throw new Error('Network unavailable')
        return { ok: true, json: async () => ({ configured: true, items: [] }) } as Response
      }
      return { ok: true, json: async () => ({ items: [], candidates: [] }) } as Response
    })
    const status = vi.fn()
    await resolveMaterial('clofibrate', ctx({ onUpdate: vi.fn(), onVendorStatus: status }))
    await vi.waitFor(() => expect(status).toHaveBeenCalledWith('request_failed'))
    fail = false
    await resolveMaterial('clofibrate', ctx({ onUpdate: vi.fn(), onVendorStatus: status }))
    await vi.waitFor(() => expect(status).toHaveBeenCalledWith('ready'))
  })
  // Gate r4 defect: with no vendor credential the lane's POST /api/vendor/exa/
  // search 502s deterministically, and the browser logs a resource error the
  // app cannot suppress. The slash-menu tier is a DECLARED capability
  // (integrations.exa): the resolver must not fire the request when the config
  // declares it off — mirroring the server's own semantics (normalizeConfig:
  // disabled iff `enabled === false`; absent = enabled).

  it('integrations.exa.enabled=false: NO vendor search request fires, and the ontology/local tiers still stream in', async () => {
    flags.exaVendorEnabled.mockResolvedValue(false)
    // First-paint workspace search + formulation summary: nothing.
    fetchSpy.mockResolvedValueOnce({ ok: true, json: async () => ({ items: [] }) } as Response)
    fetchSpy.mockResolvedValueOnce({ ok: true, json: async () => ({ items: [] }) } as Response)
    // localOnly resolve → a canonical-term hit (the local tier must survive the gate).
    fetchSpy.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        candidates: [
          {
            curie: 'local:TERM-dmem-0001',
            label: 'DMEM',
            namespace: 'local',
            tier: 0,
            level: 'unknown',
            score: 1.1,
            source: 'canonical-term',
          },
        ],
      }),
    } as Response)
    // full resolve → empty.
    fetchSpy.mockResolvedValueOnce({ ok: true, json: async () => ({ candidates: [] }) } as Response)

    const additions: Awaited<ReturnType<typeof resolveMaterial>>[number][] = []
    const more = (items: typeof additions) => additions.push(...items)
    const out = await resolveMaterial('dmem', ctx({ onUpdate: more }))
    expect(out.some((s) => s.key === 'mint:dmem')).toBe(true)

    await new Promise((r) => setTimeout(r, 0))

    // The local/ontology tier still lands — the gate removes the vendor tier,
    // not the menu.
    expect(additions.some((s) => s.badge === 'Canonical')).toBe(true)
    // And the vendor seam was NEVER touched: no request, so no 502 to log.
    const urls = fetchSpy.mock.calls.map((c) => String(c[0]))
    expect(urls.some((u) => u.includes('/vendor/exa/search'))).toBe(false)
    expect(additions.some((s) => s.key.startsWith('vendor-exa:'))).toBe(false)
  })

  it('integrations.exa.enabled=false: the labware and equipment tiers skip the vendor call too', async () => {
    flags.exaVendorEnabled.mockResolvedValue(false)
    mockSearchResponse([{ recordId: 'LBW-96', kind: 'labware', label: '96-well plate' }])
    const labware = await resolveLabware('96', ctx({ onUpdate: () => {} }))
    expect(labware[0]?.badge).toBe('Labware')

    mockSearchResponse([{ recordId: 'EQP-CENTRIFUGE', kind: 'equipment', label: 'Benchtop centrifuge' }])
    const equipment = await resolveEquipment('centrifuge', ctx({ onUpdate: () => {} }))
    expect(equipment[0]?.badge).toBe('Equipment')

    await new Promise((r) => setTimeout(r, 0))
    const urls = fetchSpy.mock.calls.map((c) => String(c[0]))
    expect(urls.some((u) => u.includes('/vendor/exa/search'))).toBe(false)
  })

  it('flag ON (the default above): the vendor tier still fires exactly as before (zero behavior change)', async () => {
    // flags.exaVendorEnabled resolves true in beforeEach — the server default.
    mockSearchResponse([])
    fetchSpy.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        configured: true,
        query: 'centrifuge',
        items: [
          {
            id: 'exa-1',
            title: 'Eppendorf 5424R centrifuge',
            url: 'https://example.com/5424r',
            snippet: 'Benchtop laboratory centrifuge',
            category: 'equipment',
            source: 'exa',
          },
        ],
      }),
    } as Response)

    const additions: Awaited<ReturnType<typeof resolveEquipment>>[number][] = []
    const more = (items: typeof additions) => additions.push(...items)
    await resolveEquipment('centrifuge', ctx({ onUpdate: more }))
    await new Promise((r) => setTimeout(r, 0))

    const urls = fetchSpy.mock.calls.map((c) => String(c[0]))
    expect(urls.some((u) => u.includes('/vendor/exa/search'))).toBe(true)
    expect(additions[0]).toMatchObject({ key: 'vendor-exa:https://example.com/5424r', badge: 'Web' })
  })
})

describe('resolveProtocol', () => {
  it('distinguishes protocol vs graph-component badges', async () => {
    mockSearchResponse([
      { recordId: 'PROT-1', kind: 'protocol', label: 'qPCR' },
      { recordId: 'GC-1', kind: 'graph-component', label: 'Plate read' },
    ])
    const out = await resolveProtocol('p', ctx())
    expect(out[0]).toMatchObject({ badge: 'Protocol' })
    expect(out[1]).toMatchObject({ badge: 'Component' })
    expect(out[1]?.mention).toMatchObject({
      type: 'protocol',
      entityKind: 'graph-component',
    })
  })
})

describe('resolveSource / resolveTarget', () => {
  it('returns a disabled hint when no SelectionProvider is mounted', async () => {
    const out = await resolveSource('', ctx())
    expect(out[0]?.disabled).toBe(true)
    expect(out[0]?.subtitle).toMatch(/select a source\/target/i)
  })

  it('returns a disabled hint when SelectionContext has no source', async () => {
    const out = await resolveSource(
      '',
      ctx({
        selection: {
          source: null,
          target: null,
          setSource: () => {},
          setTarget: () => {},
          clear: () => {},
        },
      }),
    )
    expect(out[0]?.disabled).toBe(true)
    expect(out[0]?.subtitle).toMatch(/select wells/i)
  })

  it('maps a wells payload to a source suggestion', async () => {
    const out = await resolveSource(
      '',
      ctx({
        selection: {
          source: {
            kind: 'wells',
            labwareId: 'lbw-1',
            wells: ['A1', 'A2', 'A3'],
            label: 'Plate',
          },
          target: null,
          setSource: () => {},
          setTarget: () => {},
          clear: () => {},
        },
      }),
    )
    expect(out[0]?.disabled).toBeFalsy()
    expect(out[0]?.mention).toMatchObject({
      type: 'selection',
      selectionKind: 'source',
      labwareId: 'lbw-1',
      wells: ['A1', 'A2', 'A3'],
    })
  })

  it('target mirrors source behaviour with its own payload', async () => {
    const out = await resolveTarget(
      '',
      ctx({
        selection: {
          source: null,
          target: {
            kind: 'wells',
            labwareId: 'lbw-9',
            wells: ['H12'],
          },
          setSource: () => {},
          setTarget: () => {},
          clear: () => {},
        },
      }),
    )
    expect(out[0]?.badge).toBe('Target')
    expect(out[0]?.mention).toMatchObject({
      type: 'selection',
      selectionKind: 'target',
      labwareId: 'lbw-9',
      wells: ['H12'],
    })
  })
})

describe('resolveMaterial — the QUESTION’s layer scopes the menu', () => {
  const formulationResponse = () => ({
    ok: true,
    json: async () => ({
      items: [
        {
          recipeId: 'REC-ROT',
          recipeName: 'Rotenone stock',
          recipeTags: [],
          outputSpec: {
            id: 'MSP-ROT-1MM',
            name: '1 mM rotenone in DMSO',
            concentration: { value: 1, unit: 'mM' },
            solventLabel: 'DMSO',
          },
          inputRoles: [],
          steps: [],
          availableInstances: [],
        },
      ],
    }),
  } as Response)

  it('a FORMULATION question offers prepared solutions only — no concepts, no mint', async () => {
    fetchSpy.mockResolvedValueOnce(formulationResponse())
    const out = await resolveMaterial('rotenone', ctx({ materialLayer: 'material-spec' }))
    const urls = fetchSpy.mock.calls.map((c) => String(c[0]))
    expect(urls.some((u) => u.includes('/materials/formulations/summary'))).toBe(true)
    // The concept search is not consulted at all: a question about a prepared
    // solution must not be answerable with a bare compound.
    expect(urls.some((u) => u.includes('/records/search'))).toBe(false)
    expect(out[0]).toMatchObject({ key: 'material-spec:MSP-ROT-1MM', badge: 'Formulation' })
    expect(out.some((s) => s.key.startsWith('mint:'))).toBe(false)
  })

  it('a CONCEPT question offers no formulations and no vendor products', async () => {
    fetchSpy.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        items: [{ recordId: 'MAT-TRIS', kind: 'material', title: 'Tris', category: 'concept-only' }],
      }),
    } as Response)
    const out = await resolveMaterial('tris', ctx({ materialLayer: 'material' }))
    const urls = fetchSpy.mock.calls.map((c) => String(c[0]))
    expect(urls.some((u) => u.includes('/materials/formulations/summary'))).toBe(false)
    expect(out.some((s) => s.key.startsWith('material-spec:'))).toBe(false)
  })

  it('an ALIQUOT question searches aliquots and returns them as aliquots', async () => {
    fetchSpy.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ records: [{ recordId: 'ALQ-1', title: 'clofibrate aliquot A1', kind: 'aliquot' }], total: 1 }),
    } as Response)
    const out = await resolveMaterial('clofibrate', ctx({ materialLayer: 'aliquot' }))
    expect(String(fetchSpy.mock.calls[0]![0])).toContain('kind=aliquot')
    expect(out[0]).toMatchObject({ key: 'aliquot:ALQ-1', badge: 'Instance' })
    expect(out[0]!.mention).toMatchObject({ type: 'material', entityKind: 'aliquot', id: 'ALQ-1' })
  })

  it('an INSTANCE question searches material-instance records', async () => {
    fetchSpy.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ records: [{ recordId: 'MINST-1', title: 'HepG2 P12', kind: 'material-instance' }], total: 1 }),
    } as Response)
    const out = await resolveMaterial('hepg2', ctx({ materialLayer: 'material-instance' }))
    expect(String(fetchSpy.mock.calls[0]![0])).toContain('kind=material-instance')
    expect(out[0]!.mention).toMatchObject({ entityKind: 'material-instance', id: 'MINST-1' })
  })

  it('the general /m menu still browses everything (no layer set)', async () => {
    fetchSpy
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ items: [{ recordId: 'MAT-TRIS', kind: 'material', title: 'Tris', category: 'concept-only' }] }),
      } as Response)
      .mockResolvedValueOnce(formulationResponse())
    await resolveMaterial('tris', ctx())
    const urls = fetchSpy.mock.calls.map((c) => String(c[0]))
    expect(urls.some((u) => u.includes('/materials/formulations/summary'))).toBe(true)
  })
});

describe('MENU-CANDIDATES-1 — aggregate /m candidate generation (dedup + component expansion)', () => {
  // Evidence shape (receipts/REVISE-GHOST-1/2026-10-24_062716-a5-tier2/, defect 4):
  // the role-gap card prefills the /m search with the FULL aggregate label
  // 'Thermo trypsin-EDTA + Thermo DMEM + Thermo FBS + HepG2 cells'. The store
  // holds several same-titled aggregate records (per-accept MSP-DRAFT specs +
  // prior-drive aggregate mints) and REAL per-component MAT records
  // (MAT-thermo-dmem-1vq1, MAT-thermo-fbs-1qbj, MAT-thermo-trypsin-edta-1fqu).
  // OQ5 ruling: the RED scenario keys on the role-gap 'A + B + C' label shape
  // AND the comma-joined aggregate shape.
  const AGGREGATE = 'Thermo trypsin-EDTA + Thermo DMEM + Thermo FBS + HepG2 cells'

  const aggregateRow = (recordId: string, kind: string) => ({
    recordId,
    kind,
    title: AGGREGATE,
    category: kind === 'material' ? 'concept-only' : 'saved-stock',
  })

  const componentRow = (recordId: string, title: string) => ({
    recordId,
    kind: 'material',
    title,
    category: 'concept-only',
  })

  type FixtureRow = {
    recordId: string
    kind: string
    title: string
    category: string
    subtitle?: string
  }

  const mockMaterialsSearch = (items: FixtureRow[]) =>
    fetchSpy.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ items }),
    } as Response)

  // MENU-CANDIDATES-1 fix-1 (advc D2): route /materials/search by the
  // request's DECODED `q` param instead of a positional once-queue. Each
  // component token's search returns ITS OWN record — deterministic
  // regardless of token order — and any unmapped q (or unmapped path)
  // THROWS, so a component search can never fall through to an unmocked
  // fetch and be silently swallowed by the resolver's `.catch(() => [])`.
  // Because each payload is keyed by its own `q`, a misattributed body
  // structurally cannot satisfy the per-token assertions.
  type MenuRoutes = {
    search: Map<string, FixtureRow[]>
    formulations?: unknown[]
    resolveCandidates?: unknown[]
    vendorItems?: unknown[]
  }

  const mockMenuFetch = (routes: MenuRoutes) => {
    const router = vi.fn(async (input: unknown) => {
      const parsed = new URL(String(input), 'http://localhost:5174')
      // API_BASE may carry an /api prefix; match on the endpoint suffix.
      const path = parsed.pathname.replace(/\/+$/, '')
      const endpoint = path.slice(path.lastIndexOf('/') + 1)
      const suffixOf = (prefix: string) => path.endsWith(prefix)
      if (endpoint === 'search' && suffixOf('/materials/search')) {
        const q = parsed.searchParams.get('q')
        if (q === null || !routes.search.has(q)) {
          throw new Error(`unmocked /materials/search q=${JSON.stringify(q)}`)
        }
        const items = routes.search.get(q) as FixtureRow[]
        return { ok: true, json: async () => ({ items }) } as Response
      }
      if (suffixOf('/materials/formulations/summary')) {
        if (!routes.formulations) {
          throw new Error('unmocked /materials/formulations/summary')
        }
        const items = routes.formulations
        return { ok: true, json: async () => ({ items }) } as Response
      }
      if (endpoint === 'resolve') {
        if (!routes.resolveCandidates) throw new Error('unmocked POST /resolve')
        const candidates = routes.resolveCandidates
        return { ok: true, json: async () => ({ candidates }) } as Response
      }
      if (suffixOf('/vendor/exa/search')) {
        const items = routes.vendorItems ?? []
        return { ok: true, json: async () => ({ items }) } as Response
      }
      throw new Error(`unmocked fetch ${path}`)
    })
    fetchSpy.mockImplementation(router)
    return router
  }

  /** Decoded `q` of every /materials/search the router actually received. */
  const searchQueriesSeen = (
    router: ReturnType<typeof mockMenuFetch>,
  ): string[] =>
    router.mock.calls
      .map((c) => new URL(String(c[0]), 'http://localhost:5174'))
      .filter((u) => u.pathname.replace(/\/+$/, '').endsWith('/materials/search'))
      .map((u) => u.searchParams.get('q') ?? '')

  const mockEmptyFormulations = () =>
    fetchSpy.mockResolvedValueOnce({ ok: true, json: async () => ({ items: [] }) } as Response)

  const mockEmptyResolves = () => {
    fetchSpy.mockResolvedValueOnce({ ok: true, json: async () => ({ candidates: [] }) } as Response)
    fetchSpy.mockResolvedValueOnce({ ok: true, json: async () => ({ candidates: [] }) } as Response)
  }

  async function runMenu(query: string, ctxOverrides: Partial<SlashResolverContext> = {}) {
    const additions: Awaited<ReturnType<typeof resolveMaterial>>[number][] = []
    const out = await resolveMaterial(query, ctx({ onUpdate: (more) => additions.push(...more), ...ctxOverrides }))
    // Let the below-first-paint stream (component expansion + ontology tiers) settle.
    await new Promise((r) => setTimeout(r, 0))
    return { out, additions }
  }

  it('Fix A: collapses same-titled aggregate rows to one per entityKind, keeping the first in rank order with its real recordId', async () => {
    // 4 per-accept MSP-DRAFT material-specs + 1 aggregate material row — all
    // byte-identical titles, distinct recordIds (the live store's degenerate page).
    mockMenuFetch({
      search: new Map<string, FixtureRow[]>([
        [AGGREGATE, [
          aggregateRow('MSP-DRAFT-EVG_MV7Q7F5I_1', 'material-spec'),
          aggregateRow('MSP-DRAFT-EVG_MV7Q7F5I_2', 'material-spec'),
          aggregateRow('MSP-DRAFT-EVG_MV7Q7F5I_3', 'material-spec'),
          aggregateRow('MSP-DRAFT-EVG_MV7Q7F5I_4', 'material-spec'),
          aggregateRow('MAT-thermo-dmem-1vq1', 'material'),
        ]],
        // Component searches still fire for an aggregate query; this fixture
        // is about the first-paint collapse, so every token is mapped to an
        // explicit empty page — no unmocked fallthrough (advc D2).
        ['Thermo trypsin-EDTA', []],
        ['Thermo DMEM', []],
        ['Thermo FBS', []],
        ['HepG2 cells', []],
      ]),
      formulations: [],
      resolveCandidates: [],
    })

    const { out } = await runMenu(AGGREGATE)

    // One row per entityKind + the pinned mint row — not a page of 5 identical rows.
    expect(out).toHaveLength(3)
    expect(out.map((s) => s.key)).toEqual([
      'material-spec:MSP-DRAFT-EVG_MV7Q7F5I_1',
      'material:MAT-thermo-dmem-1vq1',
      `mint:${AGGREGATE}`,
    ])
    // Dedup is PRESENTATION only: the surviving row keeps its real recordId.
    expect(out[0]?.mention).toMatchObject({
      type: 'material',
      entityKind: 'material-spec',
      id: 'MSP-DRAFT-EVG_MV7Q7F5I_1',
      label: AGGREGATE,
    })
    // L2-TERM-1 (UC-D4): the surviving row's label IS the multi-part
    // composite aggregate — the resolver's structural signal reads it as a
    // composition, so it badges Composition, never Ontology.
    expect(out[1]?.badge).toBe('Composition')
    // Mint stays the pinned floor — last, never replaced by an invented aggregate term.
    expect(out[2]).toMatchObject({ key: `mint:${AGGREGATE}`, badge: 'New', pinBottom: true })
  })

  it('Fix B: an aggregate query additionally fires one search per component token and streams the per-component records in via onUpdate', async () => {
    // Every /materials/search is routed by its own decoded q: the direct
    // aggregate needle returns the degenerate aggregate page, and EACH
    // component token's search returns ITS OWN record. Tokens with no store
    // hit are mapped to [] explicitly — nothing falls through to an unmocked
    // fetch (advc D2).
    const router = mockMenuFetch({
      search: new Map<string, FixtureRow[]>([
        [AGGREGATE, [
          aggregateRow('MSP-DRAFT-EVG_MV7Q7F5I_1', 'material-spec'),
          aggregateRow('MSP-DRAFT-EVG_MV7Q7F5I_2', 'material-spec'),
          aggregateRow('MAT-thermo-aggregate-9z9z', 'material'),
        ]],
        ['Thermo trypsin-EDTA', [componentRow('MAT-thermo-trypsin-edta-1fqu', 'Thermo trypsin-EDTA')]],
        ['Thermo DMEM', [componentRow('MAT-thermo-dmem-1vq1', 'Thermo DMEM')]],
        // The 'Thermo FBS' search also re-surfaces the aggregate row already
        // on screen — it must be collapsed by the SAME ledger, not re-shown.
        ['Thermo FBS', [
          componentRow('MAT-thermo-fbs-1qbj', 'Thermo FBS'),
          aggregateRow('MAT-thermo-aggregate-9z9z', 'material'),
        ]],
        ['HepG2 cells', [{ recordId: 'MINST-HEPG2-CELLS', kind: 'material-instance', title: 'HepG2 cells', category: 'prepared-material' }]],
      ]),
      formulations: [],
      resolveCandidates: [],
    })

    const { out, additions } = await runMenu(AGGREGATE)

    // First paint unchanged in shape: collapsed direct hits + mint floor.
    expect(out.map((s) => s.key)).toEqual([
      'material-spec:MSP-DRAFT-EVG_MV7Q7F5I_1',
      'material:MAT-thermo-aggregate-9z9z',
      `mint:${AGGREGATE}`,
    ])

    // The aggregate query fired exactly one extra /materials/search per
    // component token — asserted on the DECODED q param (URLSearchParams
    // encodes spaces as '+'), by exact equality: the direct aggregate
    // search's own q contains every token as a substring, so substring
    // matching would be vacuous.
    const tokens = ['Thermo trypsin-EDTA', 'Thermo DMEM', 'Thermo FBS', 'HepG2 cells']
    const searchQueries = searchQueriesSeen(router)
    expect(searchQueries).toEqual([AGGREGATE, ...tokens])
    const componentQueries = searchQueries.filter((q) => q !== AGGREGATE)
    expect(componentQueries).toHaveLength(tokens.length)

    // PER-TOKEN ATTRIBUTION (advc D2): each token's own search surfaced its
    // own record, in token order. The payload is derived from `q`, so a body
    // attached to the wrong token cannot satisfy these rows.
    expect(additions.map((s) => s.key)).toEqual([
      'material:MAT-thermo-trypsin-edta-1fqu',
      'material:MAT-thermo-dmem-1vq1',
      'material:MAT-thermo-fbs-1qbj',
      'material-instance:MINST-HEPG2-CELLS',
    ])
    expect(additions.map((s) => s.label)).toEqual(tokens)
    expect(additions.map((s) => s.mention.label === s.label)).toEqual([true, true, true, true])
    // L2-TERM-1 (UC-D4): the per-component records are workspace records of
    // this lab (single-token labels — not compositions), so they badge Local,
    // never Ontology.
    expect(additions[0]).toMatchObject({
      label: 'Thermo trypsin-EDTA',
      badge: 'Local',
      mention: { type: 'material', entityKind: 'material', id: 'MAT-thermo-trypsin-edta-1fqu' },
    })
    expect(additions[2]).toMatchObject({
      label: 'Thermo FBS',
      badge: 'Local',
      mention: { type: 'material', entityKind: 'material', id: 'MAT-thermo-fbs-1qbj' },
    })
    // The SAME label-collapse applies to streamed hits: the 'Thermo FBS'
    // search's same-titled aggregate row does NOT re-surface as a duplicate.
    expect(additions.some((s) => s.label === AGGREGATE)).toBe(false)
    // Mint remains the last row after the picker's merge (pinBottom floor).
    expect(out[2]?.pinBottom).toBe(true)
  })

  it('Fix B: the comma-joined aggregate shape (fraction-sum label) also expands per component', async () => {
    const router = mockMenuFetch({
      search: new Map<string, FixtureRow[]>([
        ['Thermo DMEM, Thermo FBS', [aggregateRow('MAT-thermo-aggregate-9z9z', 'material')]],
        ['Thermo DMEM', [componentRow('MAT-thermo-dmem-1vq1', 'Thermo DMEM')]],
        ['Thermo FBS', [componentRow('MAT-thermo-fbs-1qbj', 'Thermo FBS')]],
      ]),
      formulations: [],
      resolveCandidates: [],
    })

    const { additions } = await runMenu('Thermo DMEM, Thermo FBS')

    const searchQueries = searchQueriesSeen(router)
    expect(searchQueries).toEqual(['Thermo DMEM, Thermo FBS', 'Thermo DMEM', 'Thermo FBS'])
    // Each token's own search returned its own record — the 'Thermo FBS' row
    // is NOT a row the 'Thermo DMEM' search was made to carry (advc D2).
    expect(additions.map((s) => s.key)).toEqual([
      'material:MAT-thermo-dmem-1vq1',
      'material:MAT-thermo-fbs-1qbj',
    ])
    expect(additions.map((s) => s.label)).toEqual(['Thermo DMEM', 'Thermo FBS'])
  })

  it('byte-stability pin: a delimiter-free query is byte-identical to the pre-fix resolver (no component search fires)', async () => {
    // Expected values captured from the resolver at the pre-fix base tip
    // (154746ef) with the identical mock fixtures — the whole serialized row
    // list must not change by a single byte for delimiter-free queries.
    // L2-TERM-1 (UC-D4): the 'Tris' row's badge/subtitle were deliberately
    // corrected 'Ontology'/'Ontology term' → 'Local'/'Local record' — a bare
    // workspace material record is a LOCAL record of this lab, never an
    // ontology term. (The other bytes are unchanged.)
    // L2-CLARIFY-CARD-1 (Change 2): the mint floor's label is the ONE-SOURCE
    // sentence (mintLocalTermLabel, resolvers.ts) — 'Create local term "<q>"'
    // became 'Create material record "<q>" in the lab (new record)'. The floor
    // row and the card row now say the same thing; these two label bytes are
    // the ONLY change to this byte-stability pin.
    const EXPECTED_TRIS =
      '[{"key":"material-instance:MINST-HEPG2","label":"HepG2 P12","badge":"Instance","subtitle":"Existing prepared material","detail":{"source":"Workspace record (this lab)","ontology":"local","id":"MINST-HEPG2","definition":"Existing prepared material","extra":[{"label":"Kind","value":"material-instance"},{"label":"Category","value":"prepared-material"}]},"mention":{"type":"material","entityKind":"material-instance","id":"MINST-HEPG2","label":"HepG2 P12"}},{"key":"material:MAT-TRIS","label":"Tris","badge":"Local","subtitle":"Local record","detail":{"source":"Workspace record (this lab)","ontology":"local","id":"MAT-TRIS","extra":[{"label":"Kind","value":"material"},{"label":"Category","value":"concept-only"}]},"mention":{"type":"material","entityKind":"material","id":"MAT-TRIS","label":"Tris"}},{"key":"mint:tris","label":"Create material record \\"tris\\" in the lab (new record)","badge":"New","subtitle":"mint a draft term into the lab namespace","detail":{"source":"New local term (tier 5 — last resort)","ontology":"local","definition":"Creates a draft material record named \\"tris\\" in the lab\'s local namespace. Prefer an existing workspace record or ontology term above when one matches."},"pinBottom":true,"mention":{"type":"material","entityKind":"material","id":"","label":"tris"}}]'
    const EXPECTED_DMEM =
      '[{"key":"mint:dmem","label":"Create material record \\"dmem\\" in the lab (new record)","badge":"New","subtitle":"mint a draft term into the lab namespace","detail":{"source":"New local term (tier 5 — last resort)","ontology":"local","definition":"Creates a draft material record named \\"dmem\\" in the lab\'s local namespace. Prefer an existing workspace record or ontology term above when one matches."},"pinBottom":true,"mention":{"type":"material","entityKind":"material","id":"","label":"dmem"}}]'

    mockMaterialsSearch([
      { recordId: 'MINST-HEPG2', kind: 'material-instance', title: 'HepG2 P12', category: 'prepared-material', subtitle: 'Existing prepared material' },
      { recordId: 'MAT-TRIS', kind: 'material', title: 'Tris', category: 'concept-only' },
    ])
    mockEmptyFormulations()
    mockEmptyResolves()
    fetchSpy.mockResolvedValueOnce({ ok: true, json: async () => ({ items: [] }) } as Response)

    const { out, additions } = await runMenu('tris')
    expect(JSON.stringify(out)).toBe(EXPECTED_TRIS)
    expect(additions).toEqual([])

    mockMaterialsSearch([])
    mockEmptyFormulations()
    mockEmptyResolves()
    fetchSpy.mockResolvedValueOnce({ ok: true, json: async () => ({ items: [] }) } as Response)

    const dmem = await runMenu('dmem')
    expect(JSON.stringify(dmem.out)).toBe(EXPECTED_DMEM)
    expect(dmem.additions).toEqual([])

    // No component expansion fired for delimiter-free queries: exactly the
    // pre-fix request shape (search + formulations + 2 resolves + vendor).
    const searchCalls = fetchSpy.mock.calls
      .map((c) => String(c[0]))
      .filter((u) => u.includes('/materials/search')).length
    expect(searchCalls).toBe(2)
  })

  it('L2-CLARIFY-PICKER-1 (RED): the exact-match concept DMEM is the first + defaultable workspace row, NOT the W1 row-0 composition', async () => {
    // The 18-row DMEM card's WORKSPACE page (formulations + material search):
    // today (pre-item) the /m comparator sorted by the hardcoded per-category
    // rank table, so the
    // COMPOSITION formulation `DMEM + FBS` (saved-stock, rank 0) is the
    // keyboard default and the plain `DMEM` the prompt named is buried.
    // The new intent-ranking comparator (data-declared candidate_ranking)
    // puts the equality-band concept first and never-defaults a composition.
    __setCandidateRankingPolicy(DECLARED)
    mockMenuFetch({
      search: new Map<string, FixtureRow[]>([
        ['DMEM', [
          { recordId: 'MAT-dmem-ykg0', kind: 'material', title: 'DMEM', category: 'concept-only' },
          { recordId: 'MAT-dmem-fbs-9z9z', kind: 'material', title: 'DMEM + FBS', category: 'concept-only' },
          { recordId: 'MAT-dmemhepg2-1a2b', kind: 'material', title: 'DMEMHepG2', category: 'concept-only' },
          { recordId: 'MAT-thermo-dmem-1vq1', kind: 'material', title: 'Thermo DMEM', category: 'concept-only' },
          { recordId: 'MAT-trypan-blue-7f2a', kind: 'material', title: 'Trypan blue', category: 'vendor-reagent' },
        ]],
      ]),
      formulations: [
        {
          recipeId: 'REC-DMEM-FBS', recipeName: 'dmem fbs', recipeTags: [],
          outputSpec: { id: 'MSP-DRAFT-EVG_CELLROX-01', name: 'DMEM + FBS' },
          inputRoles: [], steps: [], availableInstances: [],
        },
        {
          recipeId: 'REC-AGGR', recipeName: 'aggregate', recipeTags: [],
          outputSpec: { id: 'MSP-DRAFT-EVG_CELLROX-02', name: 'Thermo trypsin-EDTA + Thermo DMEM + Thermo FBS + HepG2 cells' },
          inputRoles: [], steps: [], availableInstances: [],
        },
      ],
      resolveCandidates: [],
      vendorItems: [],
    })

    const { out } = await runMenu('DMEM')

    // P1: the row the prompt NAMED (exact label match) is first — not the
    // composition. (RED: today out[0] is the `DMEM + FBS` composition, rank 0.)
    expect(out[0]).toMatchObject({ key: 'material:MAT-dmem-ykg0', label: 'DMEM' })
    // advc-c1 DEFECT 8: the DOC-EDITOR /m path (pickerRows absent) carries NO
    // P2 chrome — the consequence line + focus-default flag are PICKER-
    // constructed rows only (the editor stays byte-stable; bait 6). The
    // comparison still reorders (equality-band concept first).
    expect(out[0]?.consequence).toBeUndefined()
    expect(out[0]?.canBeDefault).toBeUndefined()
    const firstComposition = out.find((r) => r.badge === 'Composition')
    expect(firstComposition).toBeTruthy()
    // …and the composition row is STILL not the first row (the comparator is
    // applied; only the chrome is absent).
    expect(out.findIndex((r) => r.badge === 'Composition')).toBeGreaterThan(0)
  })

  it('L2-CLARIFY-PICKER-1 (advc-c1 DEFECT 8): a picker-constructed pass (pickerRows:true) carries the P2 chrome — consequence + the data-flag focus-default', async () => {
    // The clarification picker's resolver pass sets ctx.pickerRows:true. ONLY
    // then do the per-row P2 fields attach (advc-c1 DEFECT 8: the consequence
    // must NOT leak into the doc-editor /m). The data flag drives
    // canBeDefault (composition => false, the never-default row); consequence
    // is generated from the row's own record.
    __setCandidateRankingPolicy(DECLARED)
    mockMenuFetch({
      search: new Map<string, FixtureRow[]>([
        ['DMEM', [
          { recordId: 'MAT-dmem-ykg0', kind: 'material', title: 'DMEM', category: 'concept-only' },
          { recordId: 'MAT-dmem-fbs-9z9z', kind: 'material', title: 'DMEM + FBS', category: 'concept-only' },
          { recordId: 'MAT-thermo-dmem-1vq1', kind: 'material', title: 'Thermo DMEM', category: 'concept-only' },
        ]],
      ]),
      formulations: [
        {
          recipeId: 'REC-DMEM-FBS', recipeName: 'dmem fbs', recipeTags: [],
          outputSpec: { id: 'MSP-DRAFT-EVG_CELLROX-01', name: 'DMEM + FBS' },
          inputRoles: [], steps: [], availableInstances: [],
        },
      ],
      resolveCandidates: [],
      vendorItems: [],
    })

    const { out } = await runMenu('DMEM', { pickerRows: true })

    // The concept row (the one the prompt named) is first and carries its
    // commit-consequence line.
    expect(out[0]).toMatchObject({ key: 'material:MAT-dmem-ykg0', label: 'DMEM' })
    expect(out[0]?.consequence).toBe('binds material record MAT-dmem-ykg0 "DMEM" (concept)')
    expect(out[0]?.canBeDefault).toBe(true) // defaultable => the data flag (true)
    // The composition row carries the composition consequence + the
    // never-default flag (the data flag: composition can_be_default: false).
    const firstComposition = out.find((r) => r.badge === 'Composition')
    expect(firstComposition).toBeTruthy()
    expect(firstComposition!.consequence).toMatch(/composition of \d+ components/)
    expect(firstComposition!.canBeDefault).toBe(false)
  })
});

/**
 * L2-CLARIFY-PICKER-1 — P1 source-pin (spec RED-plan item 3; the idiom
 * precedent is receivingMintPin.test.ts:134 — readFileSync the source and
 * pin the DELETION). The old hardcoded per-category rank table is gone from
 * resolvers.ts: no rank integer survives in TS (the data is the authority —
 * the registry `candidate_ranking` block). The pattern is split so this
 * assertion file itself never carries the full identifier (the spec's
 * `git grep` gate for the deleted table must come back empty).
 */
describe('L2-CLARIFY-PICKER-1 — P1 source-pin: the hardcoded rank table is deleted (grep-clean)', () => {
  const resolversSrc = readFileSync('src/shared/taptab/slashMenu/resolvers.ts', 'utf8')
  const DELETED = ['MATERIAL', 'CATEGORY', 'RANK'].join('_')

  it('resolvers.ts carries no copy of the deleted hardcoded rank table', () => {
    expect(resolversSrc).not.toContain(DELETED)
  })
})
