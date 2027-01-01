/** Protocol spine seams browser-test scaffold: seeds the records the seams
 * e2e (app/e2e/protocol-spine-seams.spec.ts) drives through the real UI —
 *
 *  - a universal protocol (PRT-*) whose three steps carry the three
 *    realization states the rail badges: documentation-only (declared),
 *    bound (pinned subGraphRef to a real event-graph) and unbound;
 *  - a run (RUN-*) following that protocol through the canonical
 *    `localProtocolRefs` list (no revision pin, not local) so the run rail
 *    reads its steps through the verified steps endpoint;
 *  - the actor user the browser context authenticates as.
 *
 * Mirrors scripts/golden-lifecycle-private-stack.sh's data layout: root is
 * the running server's embedded-git worktree; the seed commits into the SAME
 * bare repository so the server reads these records through its own adapter.
 *
 * usage: node --import tsx seed-protocol-spine-seams.mts '{"root":"...","suffix":"..."}'
 */
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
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

const { root, suffix } = JSON.parse(process.argv[2]!)
assert(/^[A-Z0-9]+$/.test(suffix))
// root is the running server's embedded-git worktree; the seed commits into the
// SAME bare repository so the server reads these records through its own adapter.
const DATA_DIR = resolve(root, '../..')
assert(root.includes('computable-lab-protocol-spine-seams'), 'seed only inside the protocol-spine-seams private stack data root: ' + root)
const actor = 'USR-SEAMS-' + suffix
const runId = 'RUN-SEAMS-' + suffix
const prtId = 'PRT-SEAMS-' + suffix
const graphId = 'EVG-SEAMS-' + suffix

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
const repoAdapter = await createEmbeddedGitRepoAdapter({ repoId: 'protocol-spine-seams', dataDir: DATA_DIR, branch: 'main', recordsDir: 'records', authorName: 'Protocol spine seams seed', authorEmail: 'seams@example.test' })
await repoAdapter.initialize()
const store = createRecordStore(repoAdapter, validator0, lintEngine, { cascadePolicyPath: join(schemaDir, 'store/reference-cascade.yaml') })
const ctx = { schemaDir, schemaRegistry, validator: validator0, lintEngine, uiSpecLoader, policyBundleService, store, repoAdapter, authorizationService: new AuthorizationService(store), workspaceRoot: DATA_DIR, recordsDir: DATA_DIR, dataDir: DATA_DIR } as unknown as AppContext

const ids: string[] = []
const create = async (schema: string, payload: Record<string, unknown>) => {
  const id = String(payload.id ?? payload.recordId)
  const result = await ctx.store.create({ envelope: { recordId: id, schemaId: BASE + schema + '.schema.yaml', payload } })
  if (!result.success) throw new Error(JSON.stringify(result))
  ids.push(id)
  return (await ctx.store.get(id))!
}

// The actor the browser context authenticates as.
await create('user', { kind: 'user', recordId: actor, username: 'seams-' + suffix.toLowerCase(), displayName: 'BROWSER TEST SEAMS', email: 'seams-' + suffix.toLowerCase() + '@example.test', status: 'active' })
// The real event-graph the bound step pins (no invented references).
await create('event-graph', { kind: 'event-graph', id: graphId, name: 'Seams bound realization', status: 'draft', events: [], labwares: [] })
// The universal protocol: three steps, three realization states. Newly
// authored protocols must be intent-bearing (lint legacy-literal-bounded), so
// every step carries the intent arm with a real seed verb-definition ref.
await create('protocol', {
  kind: 'protocol', recordId: prtId, title: 'Spine seams assay', createdBy: actor, state: 'draft',
  steps: [
    { stepId: 'step-doc', label: 'Read the background', ordinal: 1, kind: 'other', description: 'Review the assay background before touching anything.', realizationMode: 'documentation-only', intent: { semanticVerb: { ref: { kind: 'record', type: 'verb-definition', id: 'VERB-READ' }, canonical: 'read' } } },
    { stepId: 'step-bound', label: 'Plate the cells', ordinal: 2, kind: 'other', description: 'Seed the plate with the cell suspension.', subGraphRef: { kind: 'record', type: 'event-graph', id: graphId }, intent: { semanticVerb: { ref: { kind: 'record', type: 'verb-definition', id: 'VERB-SET' }, canonical: 'set' } } },
    { stepId: 'step-free', label: 'Treat with compound', ordinal: 3, kind: 'other', description: 'Apply the compound treatment to the plated cells.', intent: { semanticVerb: { ref: { kind: 'record', type: 'verb-definition', id: 'VERB-INCUBATE' }, canonical: 'incubate' } } },
  ],
})
// The run following the protocol through the canonical refs list — no revision
// pin and not local, so the rail reads steps through the verified steps read.
await create('run', { kind: 'run', recordId: runId, title: 'Spine seams run', status: 'planned', createdBy: actor, localProtocolRefs: [{ kind: 'record', type: 'protocol', id: prtId }] })

console.log(JSON.stringify({ actor, runId, protocolId: prtId, graphId, ids }))