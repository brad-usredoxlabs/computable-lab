import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSchemaRegistry } from '../schema/SchemaRegistry.js';
import { loadAllSchemas } from '../schema/SchemaLoader.js';
import { createValidator } from '../validation/AjvValidator.js';
import { LintEngine } from '../lint/LintEngine.js';
import { loadAllLintSpecs } from '../lint/LintSpecLoader.js';
import { createUISpecLoader, loadAllUISpecs } from '../ui/UISpecLoader.js';
import { createTestGitRepoAdapter } from '../test-support/transactionFixtures.js';
import { createLocalRepoAdapter } from '../repo/LocalRepoAdapter.js';
import { createRecordStore } from '../store/RecordStoreImpl.js';
import { PolicyBundleService } from '../policy/PolicyBundleService.js';
import { AuthorizationService } from '../security/AuthorizationService.js';
import type { AppContext } from '../server.js';
import { token } from '../revisions/RecordRevisionService.js';
export const BASE = 'https://computable-lab.com/schema/computable-lab/';
let corpus: Promise<Awaited<ReturnType<typeof loadCorpus>>> | undefined;
async function loadCorpus() {
    const schemaDir = fileURLToPath(new URL('../../../schema', import.meta.url));
    const schemaRegistry = createSchemaRegistry(), validator = createValidator(), lintEngine = new LintEngine();
    const schemas = await loadAllSchemas({ basePath: schemaDir, recursive: true });
    if (schemas.errors.length)
        throw new Error(JSON.stringify(schemas.errors));
    schemaRegistry.addSchemas(schemas.entries);
    for (const id of schemaRegistry.getTopologicalOrder())
        validator.addSchema(schemaRegistry.getById(id)!.schema, id);
    for (const { name, spec } of (await loadAllLintSpecs({ basePath: schemaDir, recursive: true })).specs)
        lintEngine.addSpec(name, spec);
    const uiSpecLoader = createUISpecLoader();
    await loadAllUISpecs(uiSpecLoader, schemaDir);
    const policyBundleService = new PolicyBundleService();
    policyBundleService.loadFromDir(join(schemaDir, 'core/policy-bundles'));
    return { schemaDir, schemaRegistry, validator, lintEngine, uiSpecLoader, policyBundleService };
}
export async function recordHarness(existingRoot?: string, backend: 'git'|'local' = 'git') {
    const definitions = await (corpus ??= loadCorpus());
    const root = existingRoot ?? await mkdtemp(join(tmpdir(), 'cl-shared-contract-'));
    const repoAdapter = backend === 'local' ? createLocalRepoAdapter({ basePath: root }) : await createTestGitRepoAdapter(root);
    const store = createRecordStore(repoAdapter, definitions.validator, definitions.lintEngine, {cascadePolicyPath: join(definitions.schemaDir,'store/reference-cascade.yaml')});
    // Services exercised here use the real store, schema/UI registries and policy
    // bundle; unrelated HTTP, index and integration services are not booted.
    const ctx = { ...definitions, store, repoAdapter, authorizationService: new AuthorizationService(store), workspaceRoot: root, recordsDir: root, dataDir: root } as unknown as AppContext;
    if (!existingRoot)
        await create(ctx, 'user', { kind: 'user', recordId: 'USR-CONTRACT', username: 'shared-contract', displayName: 'Shared contract test', email: 'contract@example.test', status: 'active' });
    return { root, ctx, async close() { if (!existingRoot)
            await rm(root, { recursive: true, force: true }); } };
}
export async function create(ctx: AppContext, schema: string, payload: Record<string, unknown>) {
    const id = String(payload.id ?? payload.recordId);
    const result = await ctx.store.create({ envelope: { recordId: id, schemaId: BASE + schema + '.schema.yaml', payload } });
    if (!result.success)
        throw new Error(JSON.stringify(result));
    return (await ctx.store.get(id))!;
}
export async function revision(ctx: AppContext, id: string) {
    const record = await ctx.store.get(id), value = record && token(record);
    if (!value)
        throw new Error(`Missing saved revision ${id}`);
    return value;
}
