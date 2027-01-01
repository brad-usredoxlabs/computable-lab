/** Golden lifecycle browser-test scaffold: stages 1-3 of the continuous protocol
 * lifecycle, driven through the REAL native services (no mocks, no fake PDF):
 *
 *  1. Ingest   — the real fixture PDF through the real pdftotext seam
 *                (importProtocolPdf), promoted with the same CandidatePromoter
 *                the source workbench uses into an immutable PRT-* record.
 *  2. Localize — a reviewed lab-material substitution produces an LPR-* that
 *                pins the PRT revision; the global PRT stays byte-identical.
 *  3. Bind     — reviewed pinned event-graph subGraphRefs on the two executable
 *                steps via the native local-method edit op, attached to Run 1.
 *
 * Everything after this (publication, fresh-run instantiation, execution) is
 * driven through the actual UI by protocol-golden-lifecycle.spec.ts.
 * usage: node --import tsx seed-golden-lifecycle.mts '{"root":"...","suffix":"..."}'
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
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
import { createRecordStore } from '../../../server/src/store/RecordStoreImpl.ts'
import { createEmbeddedGitRepoAdapter } from '../../../server/src/repo/EmbeddedGitRepoAdapter.ts'
import type { AppContext } from '../../../server/src/server.ts'
import { RecordRevisionService, revisionRef, object } from '../../../server/src/revisions/RecordRevisionService.ts'
import { FormDraftService } from '../../../server/src/drafts/FormDraftService.ts'
import { promoteCandidate } from '../../../server/src/extract/CandidatePromoter.ts'
import { importProtocolPdf } from '../../../server/src/protocol/ProtocolImportService.ts'

const { root, suffix } = JSON.parse(process.argv[2]!)
assert(/^[A-Z0-9]+$/.test(suffix))
// root is the running server's embedded-git worktree; the seed commits into the
// SAME bare repository so the server reads these records through its own adapter.
const DATA_DIR = resolve(root, '../..')
assert(root.includes('computable-lab-golden-lifecycle'), 'seed only inside the golden-lifecycle private stack data root: ' + root)
const actor = 'USR-GOLDEN-' + suffix
const run1 = 'RUN-GOLDEN-1-' + suffix, run2 = 'RUN-GOLDEN-2-' + suffix
const deck1 = 'EVG-G-DECK1-' + suffix, deck2 = 'EVG-G-DECK2-' + suffix
const prtId = 'PRT-GOLDEN-' + suffix
const plate1 = 'plate-g1', plate2 = 'plate-g2'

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
const repoAdapter = await createEmbeddedGitRepoAdapter({ repoId: 'golden-lifecycle', dataDir: DATA_DIR, branch: 'main', recordsDir: 'records', authorName: 'Golden lifecycle seed', authorEmail: 'golden@example.test' })
await repoAdapter.initialize()
const store = createRecordStore(repoAdapter, validator0, lintEngine, { cascadePolicyPath: join(schemaDir, 'store/reference-cascade.yaml') })
const ctx = { schemaDir, schemaRegistry, validator: validator0, lintEngine, uiSpecLoader, policyBundleService, store, repoAdapter, authorizationService: new AuthorizationService(store), workspaceRoot: DATA_DIR, recordsDir: DATA_DIR, dataDir: DATA_DIR } as unknown as AppContext
const ids: string[] = []
const create = async (schema: string, payload: Record<string, unknown>) => {
  const id = String(payload.id ?? payload.recordId)
  const result = await ctx.store.create({ envelope: { recordId: id, schemaId: BASE + schema + '.schema.yaml', payload } })
  if (!result.success) throw new Error(JSON.stringify(result))
  return (await ctx.store.get(id))!
}
{
  const h = { ctx }
  await main(h)
}

async function main(h: { ctx: AppContext }) {
  assert.equal(await h.ctx.store.get(actor), null)
  const save = async (schema: string, payload: Record<string, unknown>) => {
    const record = await create(schema, payload); ids.push(record.recordId)
    await h.ctx.authorizationService.ensureOwnerPolicy(record, actor); return record
  }
  await save('user', { kind: 'user', recordId: actor, username: 'golden-' + suffix.toLowerCase(), displayName: 'BROWSER TEST GOLDEN', email: 'golden-' + suffix.toLowerCase() + '@example.test', status: 'active' })
  const plate = (id: string) => ({ labwareId: id, labwareType: 'plate_96', name: id, addressing: { type: 'grid', rows: 8, columns: 12, rowLabels: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], columnLabels: Array.from({ length: 12 }, (_, i) => String(i + 1)) }, geometry: { maxVolume_uL: 300, minVolume_uL: 10, wellShape: 'round' } })
  await save('material', { kind: 'material', id: 'MAT-VENDOR-COMPOUND-' + suffix, name: 'Vendor test compound', domain: 'reagent' })
  await save('material', { kind: 'material', id: 'MAT-LAB-COMPOUND-' + suffix, name: 'In-house test compound ' + suffix, domain: 'reagent' })
  // Run scaffolding: each run owns its concrete deck graph.
  await save('event-graph', { kind: 'event-graph', id: deck1, name: 'Golden lifecycle Run 1 deck', runId: run1, status: 'draft', events: [], labwares: [plate(plate1)], methodContext: { runId: run1, vocabId: 'liquid-handling/v1', platform: 'manual', deckVariant: 'manual_freeform', locked: false }, editorLayout: { surface: 'event-editor/v1', placements: [{ placementId: 'pl-g1', labwareId: plate1, location: { kind: 'lawn', xMm: 16, yMm: 16 }, orientation: 'landscape' }] } })
  await save('event-graph', { kind: 'event-graph', id: deck2, name: 'Golden lifecycle Run 2 deck', runId: run2, status: 'draft', events: [], labwares: [plate(plate2)], methodContext: { runId: run2, vocabId: 'liquid-handling/v1', platform: 'manual', deckVariant: 'manual_freeform', locked: false }, editorLayout: { surface: 'event-editor/v1', placements: [{ placementId: 'pl-g2', labwareId: plate2, location: { kind: 'lawn', xMm: 16, yMm: 16 }, orientation: 'landscape' }] } })
  await save('run', { kind: 'run', recordId: run1, title: 'Golden lifecycle Run 1', status: 'planned', createdBy: actor, methodEventGraphId: deck1 })
  await save('run', { kind: 'run', recordId: run2, title: 'Golden lifecycle Run 2', status: 'planned', createdBy: actor, methodEventGraphId: deck2 })

  // ---- stage 1: REAL PDF ingest through the REAL pdftotext seam.
  const pdf = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../../server/src/protocol/fixtures/golden-lifecycle-protocol.pdf'))
  const imported = await importProtocolPdf({ fileName: 'golden-lifecycle-protocol.pdf', mediaType: 'application/pdf', sizeBytes: pdf.byteLength, contentBase64: pdf.toString('base64') })
  assert.equal(imported.extraction.method, 'pdf_text', 'the real pdftotext extraction must run')
  assert.equal(imported.document.steps.length, 4)
  const validator = { validate(draft: unknown, schema: string) { const result = h.ctx.validator.validate(draft, schema); return result.valid ? { ok: true as const } : { ok: false as const, errors: (result.errors ?? []).map(error => `${error.path}: ${error.message}`) }; } }
  const promoted = promoteCandidate({
    candidate: { target_kind: 'protocol', draft: {
      kind: 'protocol', recordId: prtId, title: imported.document.title, createdBy: actor,
      description: imported.document.objective,
      roles: { labwareRoles: [{ roleId: 'sample-plate', description: 'Assay sample plate' }], materialRoles: [{ roleId: 'test-compound', description: 'Vendor test compound' }] },
      parameters: [
        { name: 'transfer_volume', type: 'number', default: 100, unit: 'uL', required: true, constraints: { minimum: 1, maximum: 500 } },
        { name: 'incubation_minutes', type: 'string', default: '10', unit: 'min', required: true },
      ],
      steps: imported.document.steps.map((step, index) => ({
        stepId: ['add-compound', 'incubate-plate', 'record-lot', 'file-worksheet'][index]!,
        ordinal: index + 1,
        kind: ['add_material', 'incubate', 'other', 'other'][index]!,
        label: step.title, description: step.instruction,
        realizationMode: index < 2 ? 'executable' : 'documentation-only',
        intent: { semanticVerb: { canonical: 'prepare' }, ...(index === 0 ? { materialNeeds: [{ need: 'test-compound' }] } : {}) },
      })),
    }, confidence: 1, ambiguity_spans: [] },
    draftRecordId: 'XDR-GOLDEN-' + suffix, candidatePath: 'candidates[0]',
    sourceArtifactRef: { kind: 'file', id: 'VDR-GOLDEN-' + suffix },
    targetRecordId: prtId, promotionRecordId: 'XPR-GOLDEN-' + suffix,
    targetSchemaIdByKind: new Map([['protocol', BASE + 'protocol.schema.yaml']]), validator,
    now: () => new Date('2026-11-20T00:00:00Z'),
  })
  assert.ok(promoted.ok, JSON.stringify(promoted))
  const savedPrt = await save('protocol', object(promoted.record))
  const revisions = new RecordRevisionService(h.ctx.store)
  await revisions.capture(savedPrt, actor, 'derivation')

  // ---- stage 2: localize with a lab-specific material substitution.
  const native = new FormDraftService(h.ctx, actor)
  const tuple = (d: { draftId: string; revision: number; reviewHash: string }) => ({ draftId: d.draftId, revision: d.revision, reviewHash: d.reviewHash })
  const substitution = { role: 'test-compound', material_ref: { kind: 'record', type: 'material', id: 'MAT-LAB-COMPOUND-' + suffix }, rationale: 'This lab uses its in-house compound', compatibility: { status: 'scientist-reviewed', assumptions: ['Equivalent activity reviewed by the scientist'] } }
  const local = await native.compile({ adapter: 'local-method', intent: { operation: 'save-local-method', runId: run1, sourceId: prtId, edits: [], review: { rationale: 'Localize the vendor recipe with the in-house compound', substitutions: [substitution] } } })
  assert(local.canAccept, JSON.stringify(local.diagnostics))
  const localized = await native.accept(tuple(local))
  const lprLocalized = String(localized.localProtocolId)

  // ---- stage 3: bind reviewed pinned step graphs to the executable steps.
  const addGraph = await save('event-graph', { kind: 'event-graph', id: 'EVG-G-ADD-' + suffix, events: [{ eventId: 'effect', event_type: 'add_material', details: { labwareId: plate1, wells: ['A1', 'A2'], volume: { value: 100, unit: 'uL' }, material_ref: { kind: 'record', type: 'material', id: 'MAT-VENDOR-COMPOUND-' + suffix } } }], labwares: [] })
  const incGraph = await save('event-graph', { kind: 'event-graph', id: 'EVG-G-INC-' + suffix, events: [{ eventId: 'incubate-effect', event_type: 'incubate', details: { labwareId: plate1, duration: '10' } }], labwares: [] })
  const addPin = revisionRef((await revisions.capture(addGraph, actor, 'derivation')).recordId)
  const incPin = revisionRef((await revisions.capture(incGraph, actor, 'derivation')).recordId)
  const source = object(savedPrt.payload)
  const bind = (stepId: string, subGraphRef: Record<string, unknown>) => {
    const step = (source.steps as Array<Record<string, unknown>>).find(s => s.stepId === stepId)!
    return { op: 'step_replace', stepId, replacement: { ...step, subGraphRef } }
  }
  const bound = await native.compile({ adapter: 'local-method', intent: { operation: 'save-local-method', runId: run1, sourceId: prtId, edits: [bind('add-compound', { kind: 'record', type: 'event-graph', id: addGraph.recordId, revisionRef: addPin }), bind('incubate-plate', { kind: 'record', type: 'event-graph', id: incGraph.recordId, revisionRef: incPin })], review: { rationale: 'Bind the reviewed step realizations', substitutions: [substitution] } } })
  assert(bound.canAccept, JSON.stringify(bound.diagnostics))
  const boundSaved = await native.accept(tuple(bound))
  const lprBound = String(boundSaved.localProtocolId)
  // Attach the bound local method to Run 1 through the real workstate handoff.
  const attach = await native.compile({ adapter: 'workstate', intent: { operation: 'compose-workstate', tabs: [{ surface: 'run-plan', target: { recordId: run1 }, protocol: { savedReviewId: bound.draftId, attach: true } }], activeTab: { index: 0 } } })
  assert(attach.canAccept, JSON.stringify(attach.diagnostics))
  await native.accept(tuple(attach))
  console.log(JSON.stringify({ actor, run1, run2, deck1, deck2, prtId, lprLocalized, lprBound, plate1, plate2, materialVendor: 'MAT-VENDOR-COMPOUND-' + suffix, materialLab: 'MAT-LAB-COMPOUND-' + suffix, addGraphId: addGraph.recordId, incGraphId: incGraph.recordId, ids }))
}