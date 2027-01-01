import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyReply } from 'fastify';
import type { RecordStore } from '../store/types.js';
import { readFile, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { parse } from 'yaml';
import { loadAllSchemas } from './SchemaLoader.js';
import { createSchemaRegistry } from './SchemaRegistry.js';
import { createValidator } from '../validation/AjvValidator.js';
import { loadAllLintSpecs } from '../lint/LintSpecLoader.js';
import { createLintEngine } from '../lint/LintEngine.js';
import { createUISpecLoader } from '../ui/UISpecLoader.js';
import { createRecordHandlers } from '../api/handlers/RecordHandlers.js';
import { readComponentDeclarationData } from '../agent-runtime/InteractionAdapters.js';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const schemaDir = join(root, 'schema');
const id = (name: string) => 'https://computable-lab.com/schema/computable-lab/' + name;
const requestSchema = id('action-request.schema.yaml');
const provenanceSchema = id('workflow/action-provenance.schema.yaml');
const auditSchema = id('audit-event.schema.yaml');
const querySchema = id('query/source-retrieval.schema.yaml');
const policySchema = id('workflow/provenance-retrieval-policy.schema.yaml');
const inventorySchema = id('workflow/provenance-retrieval-adoption.schema.yaml');
const yaml = async (path: string) => parse(await readFile(join(root, path), 'utf8'));
let validator: ReturnType<typeof createValidator>, fixtures: any, policy: any;
const schemaIds = new Set<string>();
beforeAll(async () => {
  const loaded = await loadAllSchemas({basePath: schemaDir, recursive: true});
  const registry = createSchemaRegistry(); registry.addSchemas(loaded.entries);
  validator = createValidator();
  for (const schemaId of registry.getTopologicalOrder()) {
    schemaIds.add(schemaId);
    const entry = registry.getById(schemaId);
    if (entry) validator.addSchema(entry.schema as never, schemaId);
  }
  fixtures = await yaml('test-prompts/provenance-retrieval-contracts.yaml');
  policy = await yaml('config/agent/provenance-retrieval.yaml');
}, 90000);
const valid = (value: unknown, schemaId: string) => {
  const result = validator.validate(value, schemaId);
  expect(result.errors ?? []).toEqual([]); expect(result.valid).toBe(true);
};
const invalid = (value: unknown, schemaId: string) => expect(validator.validate(value, schemaId).valid).toBe(false);

describe('action request contracts', () => {
  for (const name of ['chat', 'corrected', 'directUi', 'api', 'import', 'background', 'redacted']) {
    it('accepts the explicit ' + name + ' origin without fabricating another kind of intent', () => valid(fixtures.requests[name], requestSchema));
  }
  it('preserves the submitted text and hashes the captured representation', () => {
    for (const request of Object.values(fixtures.requests) as any[]) {
      if (request.content) expect(request.content.contentHash).toBe(createHash('sha256').update(request.content.value).digest('hex'));
    }
    expect(fixtures.requests.chat.content.value).toContain('4.22');
    expect(fixtures.requests.corrected.relations[0].relation).toBe('supersedes');
  });
  it('rejects a chat origin without an actual message or captured request', () => {
    const request = structuredClone(fixtures.requests.chat); delete request.origin.messageId;
    invalid(request, requestSchema);
    const noText = structuredClone(fixtures.requests.chat); delete noText.content; invalid(noText, requestSchema);
  });
  it('rejects a fabricated prompt on direct controls and unsigned parent references', () => {
    invalid({...fixtures.requests.directUi, content: fixtures.requests.chat.content}, requestSchema);
    const request = structuredClone(fixtures.requests.corrected); delete request.relations[0].requestRef.revisionRef;
    invalid(request, requestSchema);
  });
  it('requires honest redaction metadata and disallows a verbatim claim for redacted text', () => {
    const request = structuredClone(fixtures.requests.redacted); request.content.redactions = [];
    invalid(request, requestSchema);
    request.content.mode = 'verbatim'; request.content.redactions = fixtures.requests.redacted.content.redactions;
    invalid(request, requestSchema);
  });
  it('rejects unknown authority and scientific assertion fields', () => {
    invalid({...fixtures.requests.chat, approved: true}, requestSchema);
    invalid({...fixtures.requests.chat, claimRef: {id: 'CLM-invented'}}, requestSchema);
  });
  it('loads its read-only UI and declarative lint triplet through the real loaders', async () => {
    const ui = createUISpecLoader().load(await readFile(join(schemaDir, 'workflow/action-request.ui.yaml'), 'utf8'));
    expect(ui.success).toBe(true);
    const fields = ui.spec!.form!.sections.flatMap(section => section.fields);
    expect(fields.every(field => field.readonly === true)).toBe(true);
    const loaded = await loadAllLintSpecs({basePath: schemaDir, recursive: true});
    expect(loaded.errors.filter(error => error.path.includes('action-request.lint.yaml'))).toEqual([]);
    const spec = loaded.specs.find(item => item.spec.schemaId === requestSchema)!;
    expect(spec).toBeDefined();
    const engine = createLintEngine(); engine.addSpec(spec.name, spec.spec);
    expect(engine.lint(fixtures.requests.chat, requestSchema).violations).toEqual([]);
    expect(engine.lint({...fixtures.requests.chat, title: ''}, requestSchema).violations.length).toBeGreaterThan(0);
  });
  it('denies manual creation through the existing HTTP authoring gate while capture is not admitted', async () => {
    const loaded = await loadAllLintSpecs({basePath: schemaDir, recursive: true});
    const engine = createLintEngine();
    for (const spec of loaded.specs) engine.addSpec(spec.name, spec.spec);
    const create = vi.fn();
    const handlers = createRecordHandlers({create} as unknown as RecordStore,
      undefined, undefined, undefined, undefined, undefined, {
        identityService: {resolveRequestUser: async () => ({userId: 'USR-TEST', isSystem: false})},
        getAuthoringPolicy: schemaId => engine.authoringPolicyForSchema(schemaId),
      });
    let status = 200;
    const reply = {status: (code: number) => {status = code; return reply;}} as unknown as FastifyReply;
    const result = await handlers.createRecord({body: {schemaId: requestSchema, payload: fixtures.requests.chat}} as never, reply);
    expect(status).toBe(403);
    expect(result).toMatchObject({error: 'ACTION_REQUEST_CAPTURE_NOT_ADMITTED'});
    expect(create).not.toHaveBeenCalled();
  });
});

describe('typed action audit payloads', () => {
  for (const name of ['requested', 'proposed', 'compiled', 'queued', 'started', 'succeeded', 'failed', 'cancelled', 'superseded', 'outcome_unknown', 'scientific_saved', 'user_confirmed', 'signed']) {
    it('accepts the factual ' + name + ' milestone', () => valid(fixtures.events[name], auditSchema));
  }
  it('keeps existing unrelated audit records compatible', () => valid(fixtures.legacyAudit, auditSchema));
  it('requires execution evidence for success and keeps an unknown outcome explicit', () => {
    const event = structuredClone(fixtures.events.succeeded); delete event.data.execution;
    invalid(event, auditSchema);
    const unknown = structuredClone(fixtures.events.outcome_unknown); delete unknown.data.recovery;
    invalid(unknown, auditSchema);
  });
  it('cannot turn compilation or successful execution into a confirmation or signature', () => {
    invalid({...fixtures.events.compiled, data: {...fixtures.events.compiled.data, confirmation: fixtures.events.user_confirmed.data.confirmation}}, auditSchema);
    invalid({...fixtures.events.succeeded, data: {...fixtures.events.succeeded.data, signature: fixtures.events.signed.data.signature}}, auditSchema);
    for (const name of ['user_confirmed', 'signed']) {
      const event = structuredClone(fixtures.events[name]); delete event.data[name === 'signed' ? 'signature' : 'confirmation'];
      invalid(event, auditSchema);
    }
  });
  it('rejects an unknown reserved milestone and unversioned input/output references', () => {
    invalid({...fixtures.events.started, action: 'provenance_imagined'}, auditSchema);
    const event = structuredClone(fixtures.events.succeeded); delete event.data.outputs[0].revisionRef;
    invalid(event, auditSchema);
  });
  it('binds execution proof to its declared kind and requires actual action and actor identities', () => {
    const event = structuredClone(fixtures.events.succeeded);
    event.data.execution = {kind: 'transaction-receipt', resultHash: 'a'.repeat(64)};
    invalid(event, auditSchema);
    invalid({...fixtures.events.requested, actor: ''}, auditSchema);
    invalid({...fixtures.events.requested, subjectId: ''}, auditSchema);
  });
  it('cannot attach a scientific decision to mere compilation', () => {
    invalid({...fixtures.events.compiled, data: {...fixtures.events.compiled.data, decision: fixtures.events.scientific_saved.data.decision}}, auditSchema);
  });
  it('records inference inputs and native linkage without admitting hidden reasoning', () => {
    const inference = {
      provider: 'synthetic-provider', model: 'synthetic-model',
      template: {id: 'synthetic-template', version: '1', contentHash: 'a'.repeat(64)},
      retrievalRefs: fixtures.events.compiled.data.inputs,
    };
    const event = {...fixtures.events.compiled, data: {...fixtures.events.compiled.data,
      parentActionId: 'ACTION-parent', attemptId: 'ATTEMPT-test', inference}};
    valid(event, auditSchema);
    invalid({...event, data: {...event.data, inference: {...inference, hiddenReasoning: 'Not retained'}}}, auditSchema);
    const linkage = {schemaVersion: 1, requestRefs: event.data.requestRefs, actionIds: [event.subjectId]};
    valid(linkage, provenanceSchema + '#/$defs/nativeLinkage');
    invalid({...linkage, confirmed: true}, provenanceSchema + '#/$defs/nativeLinkage');
  });
});

describe('source and retrieval contracts', () => {
  for (const name of ['current', 'actionBound', 'explicitVersions']) {
    it('accepts the ' + name + ' version selection', () => valid(fixtures.queries[name], querySchema));
  }
  for (const name of ['message', 'page', 'section', 'textRange', 'document', 'repository']) {
    it('pins the source and observed anchor for ' + name, () => valid(fixtures.locators[name], querySchema + '#/$defs/sourceLocator'));
  }
  it('rejects client actor/permission overrides and unbound historical requests', () => {
    invalid({...fixtures.queries.current, actorId: 'USR-ANOTHER'}, querySchema);
    invalid({...fixtures.queries.current, permissions: ['read-all']}, querySchema);
    invalid({...fixtures.queries.current, version: {mode: 'action-bound'}}, querySchema);
  });
  it('does not accept a guessed page number, missing version, or unrestricted filesystem source', () => {
    const page = structuredClone(fixtures.locators.page); page.anchor.quality = 'document-only';
    invalid(page, querySchema + '#/$defs/sourceLocator');
    const source = structuredClone(fixtures.locators.message); delete source.ref.revisionRef;
    invalid(source, querySchema + '#/$defs/sourceLocator');
    invalid({...fixtures.locators.repository, absolutePath: '/etc/passwd'}, querySchema + '#/$defs/sourceLocator');
  });
  it('represents a shared result with an unavailable private prompt without disclosing that source', () => {
    valid(fixtures.results.sharedResult, querySchema + '#/$defs/searchResult');
    const result = structuredClone(fixtures.results.sharedResult); result.gaps[0].sourceText = 'Private prompt';
    invalid(result, querySchema + '#/$defs/searchResult');
  });
  it('reports missing historical linkage without a fabricated author or request', () => {
    valid(fixtures.results.missingHistory, querySchema + '#/$defs/historyResult');
    const result = structuredClone(fixtures.results.missingHistory); result.gaps[0].actorId = 'USR-GUESSED';
    invalid(result, querySchema + '#/$defs/historyResult');
    invalid({...fixtures.results.sharedResult, completeness: 'complete'}, querySchema + '#/$defs/searchResult');
  });
});

describe('declarative policy and adoption inventory', () => {
  it('validates disabled admission, automatic capture, private ownership and bounded retrieval', () => {
    valid(policy, policySchema);
    expect(policy.admission.captureEnabled).toBe(false); expect(policy.admission.retrievalEnabled).toBe(false);expect(policy.admission.readToolsEnabled).toBe(true);
    expect(policy.capture.additionalConfirmation).toBe(false); expect(policy.capture.preserveLiveThread).toBe(true);
    expect(policy.ownership.rule.owner).toBe('creator'); expect(policy.ownership.rule.visibility).toBe('private');
    expect(policy.ownership.inheritResultSharing).toBe(false);
    expect(policy.measurements.status).toBe('not-measured');
  });
  it('rejects premature activation, new confirmation gates, inherited sharing and unbounded reads', () => {
    const reads = structuredClone(policy);reads.admission.gates.trustedActor='pending';invalid(reads,policySchema);
    const enabled = structuredClone(policy); enabled.admission.captureEnabled = true; invalid(enabled, policySchema);
    const approvals = structuredClone(policy); approvals.capture.additionalConfirmation = true; invalid(approvals, policySchema);
    const sharing = structuredClone(policy); sharing.ownership.inheritResultSharing = true; invalid(sharing, policySchema);
    const quota = structuredClone(policy); quota.budgets.maxHits = 0; invalid(quota, policySchema);
    const meaning = structuredClone(policy); meaning.relationships.requested.authority = 'native-signature'; invalid(meaning, policySchema);
  });
  it('declares syntactically usable secret redaction rules and explicit repository source admission', () => {
    const text = 'Authorization: Bearer synthetic-example\npassword=synthetic-example';
    for (const rule of policy.redaction.rules.filter((rule: any) => rule.pattern)) {
      const pattern = new RegExp(rule.pattern, rule.flags); expect(pattern.test(text)).toBe(true);
      expect(rule.replacement).toContain('REDACTED');
    }
    expect(policy.sourceAdapters['repository-markdown'].enabled).toBe(false);
    expect(policy.sourceAdapters['repository-markdown'].roots).toEqual([]);
    expect(policy.capabilities.map((tool: any) => tool.name)).toEqual(['lab.search', 'lab.read_source', 'lab.action_history','lab.query','lab.query_capabilities']);
    expect(policy.capabilities.every((tool: any) => tool.advertised && tool.readOnly && !tool.additionalConfirmation)).toBe(true);
  });
  it('binds source adapters and capabilities to installed schema definitions', async () => {
    for (const adapter of Object.values(policy.sourceAdapters) as any[]) {
      for (const schemaId of adapter.schemaIds) expect(schemaIds.has(schemaId), schemaId).toBe(true);
    }
    for (const capability of policy.capabilities) {
      for (const schemaId of [capability.inputSchema, capability.resultSchema]) {
        expect(() => validator.validate({}, schemaId)).not.toThrow();
      }
    }
    expect(policy.sourceAdapters['protocol-text'].fields).not.toContain('$.steps');
    expect(policy.sourceAdapters['protocol-text'].fields).toContain('$.steps[*].description');
    const native = await yaml('config/drafting/adapters.yaml');
    for(const binding of policy.journal.nativeInputBindings) expect(native.adapters[binding.adapter]).toBeDefined();
    for(const [adapter,operations] of Object.entries(policy.journal.scientificOperations)) {
      for(const operation of operations as string[]) expect(native.adapters[adapter].operations).toContain(operation);
    }
    for(const schemaId of policy.journal.nativeLinkageSchemas) expect(schemaIds.has(schemaId)).toBe(true);
  });
  it('accounts for every installed/unimplemented controller family and recorded writer owner', async () => {
    const inventory = await yaml('specifications/provenance-retrieval-adoption.yaml'); valid(inventory, inventorySchema);
    // Component declarations are authored one per file at components/<id>/native.yaml.
    const adapters = await readComponentDeclarationData();
    expect(inventory.adapters.map((item: any) => item.id).sort()).toEqual(Object.keys(adapters).sort());
    for (const adapter of inventory.adapters) expect(adapter.installed).toBe((adapters[adapter.id] as { implemented: boolean }).implemented);
    const bytes = await readFile(join(root, inventory.writeInventory.path));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(inventory.writeInventory.contentHash);
    const writers = JSON.parse(bytes.toString()).sites.filter((site: any) => inventory.writeInventory.kinds.includes(site.kind));
    expect(inventory.writerGroups.map((group: any) => group.owner).sort()).toEqual([...new Set(writers.map((site: any) => site.owner))].sort());
    for (const group of inventory.writerGroups) {
      const sites = writers.filter((site: any) => site.owner === group.owner);
      expect(group.siteCount).toBe(sites.length);
      expect(group.files.slice().sort()).toEqual([...new Set(sites.map((site: any) => site.file))].sort());
    }
    for (const family of inventory.families) {
      for (const path of [...family.entryPoints, ...family.tests]) await access(join(root, path));
      for (const key of ['actorResolver', 'transactionBoundary', 'executionBoundary', 'sourceIdentity']) expect(family[key].length).toBeGreaterThan(0);
    }
    for(const coverage of inventory.sharedCoverage??[])for(const path of coverage.tests)await access(join(root,path));
    expect(inventory.adoptionComplete).toBe(false);
    invalid({...inventory, adoptionComplete: true}, inventorySchema);
  });
});
