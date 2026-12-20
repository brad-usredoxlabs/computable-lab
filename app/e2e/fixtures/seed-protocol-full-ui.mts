/** Protocol full-UI walkthrough — BASE prerequisite seed ONLY.
 *
 * This seed exists so the browser test starts from a realistic-but-empty lab:
 * a test actor, one study, two empty planned runs (each with its own 96-well
 * deck event-graph), the four lab materials the localization/reuse stages
 * substitute, and the SpectraMax plate-reader equipment record.
 *
 * It MUST NOT create ANY protocol-lifecycle record: no PRT-*, no LPR-*, no
 * vendor-protocol-candidate, no extraction-draft, no protocol-library
 * publication, no execution actuals. Stages (a)-(g) of
 * app/e2e/protocol-full-ui-walkthrough.spec.ts create every one of those
 * through the real browser UI. The inverse assertion at the end proves the
 * slate is clean before the UI takes over.
 *
 * usage: node --import tsx seed-protocol-full-ui.mts '{"root":"...","suffix":"..."}'
 */
import assert from 'node:assert/strict'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BASE } from '../../../server/src/contracts/recordHarness.ts'
import { createSchemaRegistry } from '../../../server/src/schema/SchemaRegistry.ts'
import { loadAllSchemas } from '../../../server/src/schema/SchemaLoader.ts'
import { createValidator } from '../../../server/src/validation/AjvValidator.ts'
import { LintEngine } from '../../../server/src/lint/LintEngine.ts'
import { loadAllLintSpecs } from '../../../server/src/lint/LintSpecLoader.ts'
import { createUISpecLoader, loadAllUISpecs } from '../../../server/src/ui/UISpecLoader.ts'
import { PolicyBundleService } from '../../../server/src/policy/PolicyBundleService.ts'
import { AuthorizationService } from '../../../server/src/security/AuthorizationService.ts'
import { SessionStore } from '../../../server/src/security/SessionStore.ts'
import { createRecordStore } from '../../../server/src/store/RecordStoreImpl.ts'
import { createEmbeddedGitRepoAdapter } from '../../../server/src/repo/EmbeddedGitRepoAdapter.ts'
import type { AppContext } from '../../../server/src/server.ts'

const { root, suffix } = JSON.parse(process.argv[2]!)
assert(/^[A-Z0-9]+$/.test(suffix))
// root is the running server's embedded-git worktree; the seed commits into the
// SAME bare repository so the server reads these records through its own adapter.
const DATA_DIR = resolve(root, '../..')
assert(root.includes('computable-lab-protocol-full-ui'), 'seed only inside the protocol-full-ui private stack data root: ' + root)
const actor = 'USR-PUA-' + suffix
const studyId = 'STU-PUA-' + suffix
const run1 = 'RUN-PUA-1-' + suffix, run2 = 'RUN-PUA-2-' + suffix
const deck1 = 'EVG-PUA-DECK1-' + suffix, deck2 = 'EVG-PUA-DECK2-' + suffix
const plate1 = 'plate-p1', plate2 = 'plate-p2'
const rotenone = 'MAT-PUA-ROTE-' + suffix
// The well picker only offers ADDABLE materials: a bare `material` concept is
// category "concept-only" and hidden by design (concept ≠ platable substance).
// A `material-spec` classifies as "saved-stock" and IS offered. Stage (e) must
// reference the treatment through a PUBLISHABLE material field: the reusable
// recipe contract refuses physical kinds (material-instance is one — physical
// bindings belong to run instantiation, not the reusable recipe), while
// `material_spec_ref` is a declared publication resource path (role-assignable
// at publication, so Run 2 can bind Clofibrate through the same role). Hence
// the rotenone concept + the 10 µM working-solution spec the picker offers.
const rotenoneSpec = 'MSP-PUA-ROTE-' + suffix
const clofibrate = 'MAT-PUA-CLOF-' + suffix
const cellrox = 'MAT-PUA-CELLROX-' + suffix
// Same saved-stock rule for the probe reagent: the well picker hides bare
// concepts, so the CellROX concept gets a 5 µM working-solution spec (the PDF's
// final concentration) that stage (e)'s probe load adds to the wells.
const cellroxSpec = 'MSP-PUA-CELLROX-' + suffix
const dpbs = 'MAT-PUA-DPBS-' + suffix
// Same saved-stock rule for the wash buffer: the well picker hides bare
// concepts, so the DPBS concept gets a 1× wash-buffer spec the hand
// realization adds when a wash step is bound.
const dpbsSpec = 'MSP-PUA-DPBS-' + suffix
const spectraMax = 'EQP-PUA-SPECTRAMAX-' + suffix

// Mirror recordHarness's corpus, but on the server's own embedded repository.
const schemaDir = fileURLToPath(new URL('../../../schema', import.meta.url))
const schemaRegistry = createSchemaRegistry(), validator0 = createValidator(), lintEngine = new LintEngine()
const schemas = await loadAllSchemas({ basePath: schemaDir, recursive: true })
assert.equal(schemas.errors.length, 0, JSON.stringify(schemas.errors))
schemaRegistry.addSchemas(schemas.entries)
for (const id of schemaRegistry.getTopologicalOrder()) validator0.addSchema(schemaRegistry.getById(id)!.schema, id)
for (const { name, spec } of (await loadAllLintSpecs({ basePath: schemaDir, recursive: true })).specs) lintEngine.addSpec(name, spec)
const uiSpecLoader = createUISpecLoader()
await loadAllUISpecs(uiSpecLoader, schemaDir)
const policyBundleService = new PolicyBundleService()
policyBundleService.loadFromDir(join(schemaDir, 'core/policy-bundles'))
const repoAdapter = await createEmbeddedGitRepoAdapter({ repoId: 'protocol-full-ui', dataDir: DATA_DIR, branch: 'main', recordsDir: 'records', authorName: 'Protocol full-UI seed', authorEmail: 'full-ui@example.test' })
await repoAdapter.initialize()
const store = createRecordStore(repoAdapter, validator0, lintEngine, { cascadePolicyPath: join(schemaDir, 'store/reference-cascade.yaml') })
const ctx = { schemaDir, schemaRegistry, validator: validator0, lintEngine, uiSpecLoader, policyBundleService, store, repoAdapter, authorizationService: new AuthorizationService(store), workspaceRoot: DATA_DIR, recordsDir: DATA_DIR, dataDir: DATA_DIR } as unknown as AppContext

const create = async (schema: string, payload: Record<string, unknown>) => {
  const id = String(payload.id ?? payload.recordId)
  const result = await ctx.store.create({ envelope: { recordId: id, schemaId: BASE + schema + '.schema.yaml', payload } })
  if (!result.success) throw new Error(JSON.stringify(result))
  const record = (await ctx.store.get(id))!
  await ctx.authorizationService.ensureOwnerPolicy(record, actor)
  return record
}

await create('user', { kind: 'user', recordId: actor, username: 'full-ui-' + suffix.toLowerCase(), displayName: 'BROWSER TEST FULL-UI', email: 'full-ui-' + suffix.toLowerCase() + '@example.test', status: 'active' })
await create('study', { kind: 'study', recordId: studyId, title: 'CellROX oxidative stress walkthrough study', shortSlug: 'cellrox-full-ui-' + suffix.toLowerCase() })

// Run scaffolding: each run owns its concrete deck graph with one 96-well plate.
const plate = (id: string) => ({ labwareId: id, labwareType: 'plate_96', name: id, addressing: { type: 'grid', rows: 8, columns: 12, rowLabels: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], columnLabels: Array.from({ length: 12 }, (_, i) => String(i + 1)) }, geometry: { maxVolume_uL: 300, minVolume_uL: 10, wellShape: 'round' } })
await create('event-graph', { kind: 'event-graph', id: deck1, name: 'Full-UI Run 1 deck', runId: run1, status: 'draft', events: [], labwares: [plate(plate1)], methodContext: { runId: run1, vocabId: 'liquid-handling/v1', platform: 'manual', deckVariant: 'manual_freeform', locked: false }, editorLayout: { surface: 'event-editor/v1', placements: [{ placementId: 'pl-p1', labwareId: plate1, location: { kind: 'lawn', xMm: 16, yMm: 16 }, orientation: 'landscape' }] } })
await create('event-graph', { kind: 'event-graph', id: deck2, name: 'Full-UI Run 2 deck', runId: run2, status: 'draft', events: [], labwares: [plate(plate2)], methodContext: { runId: run2, vocabId: 'liquid-handling/v1', platform: 'manual', deckVariant: 'manual_freeform', locked: false }, editorLayout: { surface: 'event-editor/v1', placements: [{ placementId: 'pl-p2', labwareId: plate2, location: { kind: 'lawn', xMm: 16, yMm: 16 }, orientation: 'landscape' }] } })
await create('run', { kind: 'run', recordId: run1, title: 'CellROX oxidative stress Run 1', status: 'planned', createdBy: actor, studyId, methodEventGraphId: deck1 })
await create('run', { kind: 'run', recordId: run2, title: 'CellROX oxidative stress Run 2', status: 'planned', createdBy: actor, studyId, methodEventGraphId: deck2 })

// The lab materials the UI stages substitute / reuse (concept identities only —
// no formulations, instances or aliquots: those are run bindings, not seeds).
await create('material', { kind: 'material', id: rotenone, name: 'Rotenone', domain: 'chemical', description: 'Complex I inhibitor test compound for the oxidative-stress assay.' })
// The addable 10 µM working-solution specification the well picker offers for
// stage (e); its display name is what the walkthrough's "Rotenone 10 µM" row
// resolves to. Publication templates the spec through the material role so Run
// 2 binds Clofibrate through the same role at instantiation.
await create('material-spec', { kind: 'material-spec', id: rotenoneSpec, name: 'Rotenone 10 µM', material_ref: { kind: 'record', type: 'material', id: rotenone }, description: 'Prepared 10 µM rotenone working solution specification for the oxidative-stress assay treatment.' })
await create('material', { kind: 'material', id: clofibrate, name: 'Clofibrate 1 mM', domain: 'chemical', description: 'PPARα agonist test compound reused on Run 2.' })
await create('material', { kind: 'material', id: cellrox, name: 'CellROX Deep Red (C10422)', domain: 'reagent', description: 'CellROX Deep Red oxidative-stress reagent, Ex 640 / Em 665 nm.' })
await create('material-spec', { kind: 'material-spec', id: cellroxSpec, name: 'CellROX Deep Red 5 µM (working)', material_ref: { kind: 'record', type: 'material', id: cellrox }, description: 'Prepared 5 µM CellROX Deep Red working solution specification for probe loading.' })
await create('material', { kind: 'material', id: dpbs, name: 'Lab 1× DPBS', domain: 'media', description: 'Ca²⁺/Mg²⁺-free DPBS prepared in-house for washes.' })
await create('material-spec', { kind: 'material-spec', id: dpbsSpec, name: 'Lab 1× DPBS (wash buffer)', material_ref: { kind: 'record', type: 'material', id: dpbs }, description: 'Prepared 1× DPBS wash-buffer working solution specification for wash cycles.' })
// The plate reader the readout step localizes to.
await create('equipment', { kind: 'equipment', id: spectraMax, name: 'SpectraMax Plate Reader', manufacturer: 'Molecular Devices' })

// ---- the inverse golden-seed assertion: the lifecycle slate is EMPTY.
for (const kind of ['protocol', 'local-protocol', 'vendor-protocol-candidate', 'extraction-draft', 'execution-run', 'execution-attempt', 'execution-deviation']) {
  const rows = await ctx.store.list({ kind })
  assert.equal(rows.length, 0, `seed must not create ${kind} records before the UI drives the lifecycle`)
}
const library = (await ctx.store.list({ kind: 'protocol' })).filter(record => (record.payload as { publication?: unknown }).publication)
assert.equal(library.length, 0, 'seed must not create protocol-library publications')

// POL-REGULATED fail-closes GOVERNED record writes (PUT/POST /records/*) behind
// a verified x-cl-session: a bare x-user-id answers 401 IDENTITY_REQUIRED.
// The walkthrough's browser therefore needs a REAL session for the seeded
// actor — auth is an environment prerequisite (like the actor record itself),
// not a protocol-stage record. Minted through the SAME file-backed SessionStore
// the running server reads (server.dataDir/auth/sessions.json), so the browser
// logs in through the product's own identity plumbing — nothing hardcoded.
const sessionToken = await new SessionStore(join(DATA_DIR, 'auth')).create(actor)

console.log(JSON.stringify({ actor, studyId, run1, run2, deck1, deck2, plate1, plate2, rotenone, rotenoneSpec, clofibrate, cellrox, cellroxSpec, dpbs, dpbsSpec, spectraMax, sessionToken }))