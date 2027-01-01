import { afterAll, beforeAll, expect, it } from 'vitest';
import { readFile, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join, isAbsolute } from 'node:path';
import { parse } from 'yaml';
import { recordHarness } from '../contracts/recordHarness.js';
import {readComponentDeclarationData} from '../agent-runtime/InteractionAdapters.js';

const base = fileURLToPath(new URL('../../../', import.meta.url));
const schemaId = 'https://computable-lab.com/schema/computable-lab/workflow/genomics-adoption-audit.schema.yaml';
const auditPath = 'specifications/cc11-genomics-audit.yaml';
const read = (path: string) => readFile(join(base, path), 'utf8');
type Anchor = { path: string; contains: string[] };
type Verification = { implementation: string; browser: string; status: string; receipts: string[] };
type Audit = {
  contract: string; plan: string; status: string; workflow_verified: boolean; located_workflow_verified?: boolean;
  sources: Array<{ id: string; path: string; availability: string; sha256?: string }>;
  requirements: Array<{ id: string }>;
  layers: Array<{ id: string; kind: string; schema: string }>;
  components: Array<{ id: string; sources: Anchor[]; tests: string[] }>;
  operations: Array<{ id: string; schema: string; owner: string; state: string }>;
  gaps: Array<{ id: string; requirements: string[]; owners: string[]; status: string; sources: Anchor[]; receipts?: string[] }>;
  scenarios: Array<{ id: string; requirements: string[]; gaps: string[]; owners: string[]; verification: Verification }>;
  checks: Array<{ id: string; suites: string[]; result: string; receipt: string }>;
};
let audit: Audit;
let h: Awaited<ReturnType<typeof recordHarness>>;
beforeAll(async () => {
  audit = parse(await read(auditPath));
  h = await recordHarness();
});
afterAll(async () => { await h?.close(); });

it('registers a strict audit schema and refuses invented availability or runtime claims', () => {
  expect(h.ctx.validator.validate(audit, schemaId).errors).toEqual([]);
  for (const change of [{ status: 'all-done' }, { runtime_changes: 'implemented' }, { workflow_verified: 'yes' }, { surprise: true }]) {
    expect(h.ctx.validator.validate({ ...audit, ...change }, schemaId).valid).toBe(false);
  }
  const copy = structuredClone(audit);
  copy.operations[0]!.state = 'installed-engine-therefore-workflow-done';
  expect(h.ctx.validator.validate(copy, schemaId).valid).toBe(false);
});

it('cannot certify a workflow by closing audit metadata without scientific and browser evidence', () => {
  expect(audit.status).toBe('audited');
  expect(audit.workflow_verified).toBe(false);
  expect(h.ctx.validator.validate({ ...audit, status: 'workflow_verified', workflow_verified: true }, schemaId).valid).toBe(false);
  const scenario = structuredClone(audit);
  scenario.scenarios[0]!.verification.browser = 'not_run';
  expect(h.ctx.validator.validate(scenario, schemaId).valid).toBe(false);
  const gap = structuredClone(audit);
  gap.gaps.find(item => item.status === 'open' && !item.receipts?.length)!.status = 'verified';
  expect(h.ctx.validator.validate(gap, schemaId).valid).toBe(false);
  // Closing gap metadata cannot bypass the remaining owning runtime slices.
  const closed = structuredClone(audit);
  closed.status = 'workflow_verified'; closed.workflow_verified = true;
  for (const item of closed.gaps) { item.status = 'verified'; item.receipts = ['synthetic']; }
  for (const item of closed.scenarios) item.verification = { implementation: 'implemented', browser: 'verified', status: 'verified', receipts: ['synthetic'] };
  expect(h.ctx.validator.validate(closed, schemaId).valid).toBe(false);
});

it('links every scientific requirement and open gap to concrete acceptance scenarios and rollout owners', async () => {
  for (const items of [audit.sources, audit.requirements, audit.layers, audit.components, audit.operations, audit.gaps, audit.scenarios, audit.checks]) {
    expect(new Set(items.map(item => item.id)).size).toBe(items.length);
  }
  expect(audit.requirements.map(item => item.id).sort()).toEqual(['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8']);
  const requirements = new Set(audit.requirements.map(item => item.id));
  const gaps = new Set(audit.gaps.map(item => item.id));
  for (const requirement of requirements) expect(audit.scenarios.some(item => item.requirements.includes(requirement)), requirement).toBe(true);
  for (const gap of audit.gaps) expect(audit.scenarios.some(item => item.gaps.includes(gap.id)), gap.id).toBe(true);
  const plan = await read(audit.plan);
  for (const item of [...audit.gaps, ...audit.scenarios]) {
    for (const requirement of item.requirements) expect(requirements.has(requirement), item.id).toBe(true);
    for (const owner of item.owners) expect(plan, `${item.id}: ${owner}`).toContain(`${owner} —`);
  }
  for (const scenario of audit.scenarios) for (const gap of scenario.gaps) expect(gaps.has(gap), scenario.id).toBe(true);
  expect(audit.scenarios.some(item => item.requirements.length === 8)).toBe(true);
});

it('anchors current capability findings to code, schemas and native test owners', async () => {
  for (const item of [...audit.components, ...audit.gaps]) for (const anchor of item.sources) {
    const source = await read(anchor.path);
    for (const text of anchor.contains) expect(source, `${item.id}: ${anchor.path}`).toContain(text);
  }
  for (const layer of audit.layers) {
    const entry = h.ctx.schemaRegistry.getById(layer.schema);
    expect(entry, layer.id).toBeTruthy();
    expect((entry!.schema as { properties: { kind: { const: string } } }).properties.kind.const).toBe(layer.kind);
  }
  for (const path of new Set([...audit.components.flatMap(item => item.tests), ...audit.checks.flatMap(item => item.suites), ...audit.checks.map(item => item.receipt), audit.contract])) {
    expect((await read(path)).length, path).toBeGreaterThan(0);
  }
});

it('distinguishes native region dispatch from remaining full design adoption', async () => {
  for (const operation of audit.operations) {
    const schema = parse(await read(operation.schema));
    expect(schema.oneOf.some((variant: { properties: { operation?: { const?: string } } }) => variant.properties.operation?.const === operation.id), operation.id).toBe(true);
    const dispatched = (await read(operation.owner)).includes(`case '${operation.id}':`);
    expect(dispatched, operation.id).toBe(operation.state === 'native_dispatch');
  }
  expect(audit.operations.find(item => item.id === 'save_conservation_intervals')?.state).toBe('native_dispatch');
  const adapters = await readComponentDeclarationData();
  for (const id of ['oligo-comparison', 'oligo-intake', 'sequence-regions', 'primer-design', 'sequence-specificity', 'genomics-design']) {
    expect(adapters[id].implemented, id).toBe(id !== 'genomics-design');
    expect(adapters[id].owner, id).toBe('CC-11');
  }
});

it('fingerprints located local acceptance sources without requiring the author’s external filesystem in CI', async () => {
  for (const source of audit.sources.filter(item => item.availability !== 'missing')) {
    if (source.availability === 'located_external') {
      expect(isAbsolute(source.path)).toBe(true);
      try { await access(source.path); } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
        throw error;
      }
    }
    const content = await readFile(isAbsolute(source.path) ? source.path : join(base, source.path));
    expect(createHash('sha256').update(content).digest('hex'), source.id).toBe(source.sha256);
  }
  expect(audit.sources.find(item => item.id === 'longer-vignette')?.availability).toBe('located_external');
  expect(audit.sources.find(item => item.id === 'original-dna-prompt')?.availability).toBe('missing');
});

it('keeps audit completion separate from controller/full-corpus completion', async () => {
  const ledger = parse(await read('test-prompts/conversation-controller-rollout.yaml'));
  expect(ledger.genomics_contract).toEqual({ contract: audit.contract, audit: auditPath, required_for_completion: true });
  expect(ledger.corpus_complete).toBe(false);
  for (const id of ['dna-oligo-comparison', 'dna-regions-primers-specificity']) {
    const item = ledger.cases.find((entry: { id: string }) => entry.id === id);
    expect(item.acceptance_state).toBe('scientific_contract_audited');
    expect(item.verification.implementation).toBe('implemented');
    expect(item.verification.browser).toBe('verified');
    expect(item.verification.full_case).toBe(id === 'dna-oligo-comparison' ? 'verified' : 'blocked_source');
  }
  expect(ledger.inventory_gaps.find((item: { id: string }) => item.id === 'original-dna-prompt').status).toBe('blocked');
});


it('qualifies the located workflow only with every native/browser adoption while retaining the CC-16 wording gap',()=>{
 expect(audit.located_workflow_verified).toBe(true);expect(audit.workflow_verified).toBe(false);expect(audit.gaps.find(g=>g.id==='GG-12')?.status).toBe('open');
 const missing=structuredClone(audit) as Audit & {adoptions:Array<{slice:string}>};missing.adoptions=missing.adoptions.filter(a=>a.slice!=='CC-11f');expect(h.ctx.validator.validate(missing,schemaId).valid).toBe(false);
 const failed=structuredClone(audit);failed.checks.find(c=>c.id==='cc11f-continuous-native-browser')!.result='known_failure';expect(h.ctx.validator.validate(failed,schemaId).valid).toBe(false);
 const unfinished=structuredClone(audit);unfinished.gaps.find(g=>g.id==='GG-11')!.status='open';expect(h.ctx.validator.validate(unfinished,schemaId).valid).toBe(false);
 const source=structuredClone(audit);source.gaps.find(g=>g.id==='GG-12')!.status='verified';expect(h.ctx.validator.validate(source,schemaId).valid).toBe(false);
});
