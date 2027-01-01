/**
 * PB-CH-1 — the workspace-action compiler (RED-first suite).
 *
 * Contract under test (the task's acceptance criteria, verbatim):
 *  - resolvable term -> ok:true with a REAL REF (target.id = the resolved
 *    record id / CURIE — never the term);
 *  - unresolved term -> UNRESOLVED_TERM diagnostic, ok:false;
 *  - ambiguous term (two same-tier exact hits) -> AMBIGUOUS_TERM;
 *  - invented record id -> UNKNOWN_RECORD (Ajv-validity is NOT resolution:
 *    the schema permits `protocolId: "PRT-made-up"`; the store check kills it);
 *  - unsupported surface id -> UNSUPPORTED_SURFACE (registry membership only,
 *    no TS allow-list — surfaces.ts:64 convention);
 *  - malformed envelope -> MALFORMED_ENVELOPE naming the offending path
 *    (validated through the repo's OWN registration pipeline against the
 *    REGISTERED agent-action $id, per the protocolEditValidation precedent);
 *  - THE MINT-AFFORDANCE LEAK: ResolveSpine ALWAYS appends a tier-5 curie:''
 *    mint candidate (ResolveSpine.ts:218). A spine that returns ONLY the mint
 *    is NOT a resolution -> UNRESOLVED_TERM.
 *
 * Harness: fake spine + stub store (mutation tripwires — the compiler reads,
 * it never writes) + the REAL SurfacesRegistry loaded from the repo schema dir.
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  AGENT_ACTION_SCHEMA_ID,
  compileWorkspaceAction,
  type WorkspaceActionCompilerDeps,
} from './compileWorkspaceAction.js';
import type { RankedCandidate } from '../resolve/types.js';
import { loadDefaultSurfacesRegistry } from '../surfaces/surfaces.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCHEMA_DIR = resolve(__dirname, '../../../schema');

/** A spine stub returning fixed candidates (always with the real spine's
 *  tier-5 mint affordance appended — the leak this suite pins). */
function fakeSpine(candidates: RankedCandidate[]) {
  const resolveFn = vi.fn(async () => [
    ...candidates,
    // Exactly what ResolveSpine.mintAffordance appends on EVERY call.
    {
      curie: '',
      label: 'Create local term',
      namespace: 'local',
      tier: 5 as const,
      level: 'concept' as const,
      score: 0.05,
      source: 'mint' as const,
      mint: { label: 'x' },
    },
  ]);
  return { resolve: resolveFn };
}

/** A store whose every write side is a tripwire (compile reads, never writes). */
function stubStore(records: Record<string, { kind: string; payload: Record<string, unknown> }> = {}) {
  return {
    get: vi.fn(async (id: string) => {
      const hit = records[id];
      if (!hit) return null;
      return { recordId: id, schemaId: `schema/${hit.kind}`, payload: hit.payload };
    }),
    list: vi.fn(async () => []),
    exists: vi.fn(async () => false),
    create: vi.fn(async () => {
      throw new Error('compileWorkspaceAction must NEVER reach store.create');
    }),
    update: vi.fn(async () => {
      throw new Error('compileWorkspaceAction must NEVER reach store.update');
    }),
    delete: vi.fn(async () => {
      throw new Error('compileWorkspaceAction must NEVER reach store.delete');
    }),
    validate: vi.fn(),
    lint: vi.fn(),
    getByPath: vi.fn(),
    getWithValidation: vi.fn(),
  };
}

function deps(overrides: Partial<WorkspaceActionCompilerDeps> = {}): WorkspaceActionCompilerDeps {
  return {
    resolveSpine: fakeSpine([]) as never,
    surfaces: loadDefaultSurfacesRegistry(SCHEMA_DIR),
    store: stubStore() as never,
    ...overrides,
  };
}

const hepG2Record = {
  kind: 'material',
  payload: { recordId: 'MAT-000001', kind: 'material', name: 'HepG2 Cell' },
};

describe('compileWorkspaceAction — term resolution', () => {
  it('keeps source intake separate from protocol attachment', async () => {
    const store = stubStore({ 'RUN-ONE': { kind: 'run', payload: { kind: 'run', title: 'Original run' } } });
    const result = await compileWorkspaceAction({ action: 'open-surface', surface: 'ingestion' }, deps({ store: store as never, scopeValues: { runId: 'RUN-ONE' } }));
    expect(result).toMatchObject({ ok: true, action: { surface: 'ingestion' } });
    const blocked = await compileWorkspaceAction({ action: 'open-surface', surface: 'protocol-workbench' }, deps({ store: store as never, scopeValues: { runId: 'RUN-ONE' } }));
    expect(blocked).toMatchObject({ ok: false, diagnostics: [{ code: 'UNSUPPORTED_SURFACE' }] });
  });

  it('keeps an unscoped generic door unchanged outside a run', async () => {
    const result = await compileWorkspaceAction({ action: 'open-surface', surface: 'ingestion' }, deps());
    expect(result).toMatchObject({ ok: true, action: { surface: 'ingestion' } });
    if (result.ok) expect(result.action.target).toBeUndefined();
  });

  it('binds a declared implicit scope to the current real run, without writes', async () => {
    const store = stubStore({ 'RUN-ONE': { kind: 'run', payload: { kind: 'run', title: 'Original run' } } });
    const result = await compileWorkspaceAction({ action: 'open-surface', surface: 'gc-review' }, deps({ store: store as never, scopeValues: { runId: 'RUN-ONE' } }));
    expect(result).toMatchObject({ ok: true, action: { target: { kind: 'record', id: 'RUN-ONE', label: 'Original run' } } });
    expect(store.create).not.toHaveBeenCalled();
  });

  it('refuses implicit review navigation when there is no current run', async () => {
    const result = await compileWorkspaceAction({ action: 'open-surface', surface: 'gc-review' }, deps());
    expect(result).toMatchObject({ ok: false, diagnostics: [expect.objectContaining({ code: 'MISSING_TARGET' })] });
  });

  it('refuses a missing or unreadable implicit run through the normal resolution door', async () => {
    const proposal = { action: 'open-surface', surface: 'gc-review' };
    const missing = await compileWorkspaceAction(proposal, deps({ scopeValues: { runId: 'RUN-MISSING' } }));
    expect(missing).toMatchObject({ ok: false, diagnostics: [expect.objectContaining({ code: 'UNKNOWN_RECORD' })] });
    const store = stubStore({ 'RUN-ONE': { kind: 'run', payload: { kind: 'run', title: 'Private run' } } });
    const denied = await compileWorkspaceAction(proposal, deps({ store: store as never, scopeValues: { runId: 'RUN-ONE' }, visibility: async () => false }));
    expect(denied).toMatchObject({ ok: false, diagnostics: [expect.objectContaining({ code: 'TARGET_NOT_VISIBLE' })] });
  });

  it('a resolvable term compiles to ok:true with a REAL REF, not the term', async () => {
    const store = stubStore({ 'MAT-000001': hepG2Record });
    const spine = fakeSpine([
      {
        curie: 'local:MAT-000001',
        label: 'HepG2 Cell',
        namespace: 'local',
        tier: 1,
        level: 'concept',
        score: 1.15,
        source: 'local-record',
      },
    ]);
    const result = await compileWorkspaceAction(
      { action: 'focus', target: { kind: 'record', label: 'HepG2 cells' } },
      deps({ resolveSpine: spine as never, store: store as never }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // The gate: target.id is the RESOLVED record id — a ref, never the term.
    expect(result.action.target).toMatchObject({
      kind: 'record',
      id: 'MAT-000001',
      type: 'material',
      label: 'HepG2 Cell',
    });
    // Compile never writes.
    expect(store.create).not.toHaveBeenCalled();
    expect(store.update).not.toHaveBeenCalled();
    expect(store.delete).not.toHaveBeenCalled();
  });

  it('a canonical tier-0 term binds an ONTOLOGY ref (CURIE, namespace, label)', async () => {
    const spine = fakeSpine([
      {
        curie: 'CL:0001860',
        label: 'HepG2 cell line',
        namespace: 'CL',
        tier: 0,
        level: 'concept',
        score: 1.35,
        source: 'canonical-term',
      },
    ]);
    const result = await compileWorkspaceAction(
      { action: 'focus', target: { kind: 'ontology', label: 'HepG2' } },
      deps({ resolveSpine: spine as never }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.action.target).toMatchObject({
      kind: 'ontology',
      id: 'CL:0001860',
      namespace: 'CL',
      label: 'HepG2 cell line',
    });
  });

  it('an unresolved term -> UNRESOLVED_TERM, ok:false', async () => {
    const result = await compileWorkspaceAction(
      { action: 'focus', target: { kind: 'record', label: 'unobtainium' } },
      deps({ resolveSpine: fakeSpine([]) as never }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]!.code).toBe('UNRESOLVED_TERM');
    expect(result.diagnostics[0]!.term).toBe('unobtainium');
  });

  it('THE MINT-AFFORDANCE LEAK: a spine returning ONLY the tier-5 mint is NOT a resolution', async () => {
    // fakeSpine always appends the mint; with no real candidates the ONLY
    // candidate is tier-5 curie:'' — a naive candidates[0] would "resolve" it.
    const result = await compileWorkspaceAction(
      { action: 'focus', target: { kind: 'record', label: 'brand-new-thing' } },
      deps({ resolveSpine: fakeSpine([]) as never }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]!.code).toBe('UNRESOLVED_TERM');
    // And defensively: nothing with an empty id ever compiles ok.
    expect(JSON.stringify(result)).not.toContain('"id":""');
  });

  it('ambiguous term (two same-tier exact hits at the top) -> AMBIGUOUS_TERM naming the candidates', async () => {
    const spine = fakeSpine([
      { curie: 'local:MAT-000001', label: 'DMEM', namespace: 'local', tier: 1, level: 'concept', score: 1.15, source: 'local-record' },
      { curie: 'local:MAT-000002', label: 'DMEM', namespace: 'local', tier: 1, level: 'concept', score: 1.15, source: 'local-record' },
    ]);
    const result = await compileWorkspaceAction(
      { action: 'focus', target: { kind: 'record', label: 'DMEM' } },
      deps({ resolveSpine: spine as never }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]!.code).toBe('AMBIGUOUS_TERM');
    expect(result.diagnostics[0]!.message).toContain('DMEM');
  });

  it('remote-tier candidates (2-4) are not bound — local tiers [0,1] only', async () => {
    const spine = fakeSpine([
      { curie: 'CHEBI:16236', label: 'DMEM', namespace: 'CHEBI', tier: 3, level: 'concept', score: 0.75, source: 'ols4' },
    ]);
    const result = await compileWorkspaceAction(
      { action: 'focus', target: { kind: 'record', label: 'DMEM' } },
      deps({ resolveSpine: spine as never }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]!.code).toBe('UNRESOLVED_TERM');
  });
});

describe('compileWorkspaceAction — store-verified targets (the schema-valid shortcut dies here)', () => {
  it('an invented record id is REJECTED (UNKNOWN_RECORD) even though the envelope is Ajv-valid', async () => {
    const store = stubStore();
    const result = await compileWorkspaceAction(
      { action: 'focus', target: { kind: 'record', id: 'MAT-made-up', type: 'material', label: 'Invented' } },
      deps({ store: store as never }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]!.code).toBe('UNKNOWN_RECORD');
    expect(store.create).not.toHaveBeenCalled();
  });

  it('a real record id compiles with the AUTHORITATIVE label from the record (the model label is overwritten)', async () => {
    const store = stubStore({ 'MAT-000001': hepG2Record });
    const result = await compileWorkspaceAction(
      { action: 'focus', target: { kind: 'record', id: 'MAT-000001', type: 'material', label: 'the green cells lol' } },
      deps({ store: store as never }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.action.target).toMatchObject({ kind: 'record', id: 'MAT-000001', type: 'material', label: 'HepG2 Cell' });
  });

  it('protocol-step target: store-verified, resolved label = the record step label', async () => {
    const store = stubStore({
      'PRT-000042': {
        kind: 'protocol',
        payload: {
          recordId: 'PRT-000042',
          kind: 'protocol',
          title: 'CellROX assay',
          steps: [
            { stepId: 'step-1', label: 'Seed cells', ordinal: 1, kind: 'add_material' },
            { stepId: 'step-3', label: 'Read plate', ordinal: 3, kind: 'read' },
          ],
        },
      },
    });
    const result = await compileWorkspaceAction(
      { action: 'focus', target: { kind: 'protocol-step', protocolId: 'PRT-000042', stepId: 'step-3', label: 'the read' } },
      deps({ store: store as never }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.action.target).toMatchObject({
      kind: 'protocol-step',
      protocolId: 'PRT-000042',
      stepId: 'step-3',
      label: 'Read plate',
    });
  });

  it('protocol-step with an unknown protocolId -> UNKNOWN_RECORD (invented protocol never passes)', async () => {
    const result = await compileWorkspaceAction(
      { action: 'focus', target: { kind: 'protocol-step', protocolId: 'PRT-made-up', stepId: 'step-3' } },
      deps({ store: stubStore() as never }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]!.code).toBe('UNKNOWN_RECORD');
  });

  it('protocol-step with a stepId not in the record -> UNKNOWN_STEP', async () => {
    const store = stubStore({
      'PRT-000042': {
        kind: 'protocol',
        payload: {
          recordId: 'PRT-000042',
          kind: 'protocol',
          title: 'CellROX assay',
          steps: [{ stepId: 'step-1', label: 'Seed cells', ordinal: 1, kind: 'add_material' }],
        },
      },
    });
    const result = await compileWorkspaceAction(
      { action: 'focus', target: { kind: 'protocol-step', protocolId: 'PRT-000042', stepId: 'step-99' } },
      deps({ store: store as never }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]!.code).toBe('UNKNOWN_STEP');
  });
});

describe('compileWorkspaceAction — surface check (registry membership only)', () => {
  it('an unregistered surface id -> UNSUPPORTED_SURFACE', async () => {
    const result = await compileWorkspaceAction(
      { action: 'open-surface', surface: 'dashboard' },
      deps(),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]!.code).toBe('UNSUPPORTED_SURFACE');
  });

  it('same-surface target-less open-surface -> MISSING_TARGET naming declared tabs', async () => {
    const result = await compileWorkspaceAction(
      { action: 'open-surface', surface: 'sequences' },
      { ...deps(), requestingSurface: 'sequences' },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]!.code).toBe('MISSING_TARGET');
    // Message names the surface and every declared tab (dynamic, not hardcoded).
    const tabs = deps().surfaces.get('sequences')!.tabs;
    for (const tab of tabs) {
      expect(result.diagnostics[0]!.message).toContain(tab);
    }
    // Actionable sentence, not an Ajv dump.
    expect(result.diagnostics[0]!.message).not.toContain('Ajv');
    expect(result.diagnostics[0]!.message).not.toContain('must have required property');
  });

  it('same-surface open-surface WITH target -> ok:true (target-aware guard)', async () => {
    const result = await compileWorkspaceAction(
      { action: 'open-surface', surface: 'sequences', target: { kind: 'sequence-tab', tab: 'Analysis' } },
      { ...deps(), requestingSurface: 'sequences' },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.action.target).toMatchObject({ kind: 'sequence-tab', tab: 'Analysis' });
  });

  it('a registered surface id compiles open-surface with no target', async () => {
    const result = await compileWorkspaceAction(
      { action: 'open-surface', surface: 'analysis', contextNote: 'open the analysis surface' },
      deps(),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.action).toMatchObject({ action: 'open-surface', surface: 'analysis' });
    expect(result.action.contextNote).toBe('open the analysis surface');
  });

  it('different-surface target-less open-surface -> ok:true (not MISSING_TARGET)', async () => {
    const result = await compileWorkspaceAction(
      { action: 'open-surface', surface: 'analysis' },
      { ...deps(), requestingSurface: 'sequences' },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.action.surface).toBe('analysis');
  });

  it('no requestingSurface -> no MISSING_TARGET (PB-CH-1 stubbed callers)', async () => {
    const result = await compileWorkspaceAction(
      { action: 'open-surface', surface: 'analysis' },
      deps(),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.action.surface).toBe('analysis');
  });

  it('open-surface with NO surface -> diagnostic, not an action', async () => {
    const result = await compileWorkspaceAction({ action: 'open-surface' }, deps());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]!.code).toBe('UNSUPPORTED_SURFACE');
  });

  it('focus with NO target -> MISSING_TARGET', async () => {
    const result = await compileWorkspaceAction({ action: 'focus' }, deps());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]!.code).toBe('MISSING_TARGET');
  });
});

describe('compileWorkspaceAction — envelope validation through the REGISTERED schema', () => {
  it('a missing action verb -> MALFORMED_ENVELOPE naming the offending path', async () => {
    const result = await compileWorkspaceAction({ target: { kind: 'record', id: 'MAT-000001', type: 'material' } }, deps());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]!.code).toBe('MALFORMED_ENVELOPE');
    expect(result.diagnostics[0]!.message).toContain('action');
  });

  it('an unknown verb -> MALFORMED_ENVELOPE (the schema enum is the verb authority)', async () => {
    const result = await compileWorkspaceAction({ action: 'teleport', target: 'anything' }, deps());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]!.code).toBe('MALFORMED_ENVELOPE');
    expect(result.diagnostics[0]!.message).toContain('action');
  });

  it('a non-object proposal -> MALFORMED_ENVELOPE', async () => {
    const result = await compileWorkspaceAction('focus on step 3', deps());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]!.code).toBe('MALFORMED_ENVELOPE');
  });

  it('a forbidden extra property -> MALFORMED_ENVELOPE naming the path', async () => {
    const result = await compileWorkspaceAction(
      { action: 'focus', target: { kind: 'record', id: 'MAT-000001', type: 'material' }, tier: 1 },
      deps(),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]!.code).toBe('MALFORMED_ENVELOPE');
    expect(result.diagnostics[0]!.message).toContain('tier');
  });

  it('the RESOLVED action re-validates against the same registered $id', async () => {
    const store = stubStore({ 'MAT-000001': hepG2Record });
    const spine = fakeSpine([
      { curie: 'local:MAT-000001', label: 'HepG2 Cell', namespace: 'local', tier: 1, level: 'concept', score: 1.15, source: 'local-record' },
    ]);
    const result = await compileWorkspaceAction(
      { action: 'focus', target: { kind: 'record', label: 'HepG2 cells' }, supportedBy: [{ kind: 'record', id: 'MAT-000001', type: 'material' }] },
      deps({ resolveSpine: spine as never, store: store as never }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // Import the validator the same way the schema contract test builds it.
    const { loadSchemasFromContent } = await import('../schema/SchemaLoader.js');
    const { createSchemaRegistry } = await import('../schema/SchemaRegistry.js');
    const { createValidator } = await import('../validation/AjvValidator.js');
    const { readFile } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const contents = new Map<string, string>();
    for (const p of ['core/datatypes/ref.schema.yaml', 'workflow/agent-action.schema.yaml']) {
      contents.set(p, await readFile(join(SCHEMA_DIR, p), 'utf8'));
    }
    const loaded = loadSchemasFromContent(contents);
    const registry = createSchemaRegistry();
    registry.addSchemas(loaded.entries);
    const validator = createValidator();
    for (const id of registry.getTopologicalOrder()) {
      const entry = registry.getById(id);
      if (entry) validator.addSchema(entry.schema as never, entry.id);
    }
    const out = validator.validate(result.action, AGENT_ACTION_SCHEMA_ID);
    expect(out.valid).toBe(true);
  });
});

// ============================================================================
// HARNESS-SEQ-2 — the sequences target arms (RED-first)
// ============================================================================

describe('compileWorkspaceAction — sequences target arms', () => {
  it('a sequence-tab target the registry DECLARES compiles (validated against the DECLARED tabs list)', async () => {
    const result = await compileWorkspaceAction(
      { action: 'open-surface', surface: 'sequences', target: { kind: 'sequence-tab', tab: 'Analysis' } },
      deps(),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.action.target).toMatchObject({ kind: 'sequence-tab', tab: 'Analysis' });
  });

  it('a tab the registry does NOT declare is UNSUPPORTED_TARGET with zero action (registry data is the authority)', async () => {
    const result = await compileWorkspaceAction(
      { action: 'open-surface', surface: 'sequences', target: { kind: 'sequence-tab', tab: 'Settings' } },
      deps(),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]!.code).toBe('UNSUPPORTED_TARGET');
    expect(result.diagnostics[0]!.message).toContain('Settings');
  });

  it('a sequence-record target store-verifies and carries the AUTHORITATIVE label', async () => {
    const store = stubStore({ 'SEQ-PUC19': { kind: 'sequence', payload: { recordId: 'SEQ-PUC19', kind: 'sequence', label: 'pUC19', length: 2686 } } });
    const result = await compileWorkspaceAction(
      { action: 'focus', surface: 'sequences', target: { kind: 'sequence-record', recordId: 'SEQ-PUC19', label: 'the plasmid' } },
      deps({ store: store as never }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.action.target).toMatchObject({ kind: 'sequence-record', recordId: 'SEQ-PUC19', label: 'pUC19' });
    expect(store.create).not.toHaveBeenCalled();
    expect(store.update).not.toHaveBeenCalled();
  });

  it('an invented sequence-record id is UNKNOWN_RECORD (Ajv-validity is not resolution)', async () => {
    const result = await compileWorkspaceAction(
      { action: 'focus', surface: 'sequences', target: { kind: 'sequence-record', recordId: 'SEQ-made-up' } },
      deps(),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]!.code).toBe('UNKNOWN_RECORD');
  });

  it('a sequence-tab target on a surface WITHOUT declared tabs is UNSUPPORTED_TARGET (no invented vocabulary)', async () => {
    const result = await compileWorkspaceAction(
      { action: 'open-surface', surface: 'analysis', target: { kind: 'sequence-tab', tab: 'Analysis' } },
      deps(),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]!.code).toBe('UNSUPPORTED_TARGET');
  });

  it('visibility hook (OQ2): a record the actor cannot read is TARGET_NOT_VISIBLE with zero action', async () => {
    const store = stubStore({ 'SEQ-PUC19': { kind: 'sequence', payload: { recordId: 'SEQ-PUC19', kind: 'sequence', label: 'pUC19' } } });
    const visibility = vi.fn(async () => false);
    const result = await compileWorkspaceAction(
      { action: 'focus', surface: 'sequences', target: { kind: 'sequence-record', recordId: 'SEQ-PUC19' } },
      deps({ store: store as never, visibility: visibility as never }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]!.code).toBe('TARGET_NOT_VISIBLE');
    expect(result.diagnostics[0]!.message).toContain('SEQ-PUC19');
    expect(visibility).toHaveBeenCalledWith(expect.objectContaining({ recordId: 'SEQ-PUC19' }));
  });

  it('visibility hook (OQ2): a readable record passes the door', async () => {
    const store = stubStore({ 'SEQ-PUC19': { kind: 'sequence', payload: { recordId: 'SEQ-PUC19', kind: 'sequence', label: 'pUC19' } } });
    const visibility = vi.fn(async () => true);
    const result = await compileWorkspaceAction(
      { action: 'focus', surface: 'sequences', target: { kind: 'sequence-record', recordId: 'SEQ-PUC19' } },
      deps({ store: store as never, visibility: visibility as never }),
    );
    expect(result.ok).toBe(true);
  });

  it('visibility hook ABSENT skips the check (existing stubbed callers unchanged)', async () => {
    const store = stubStore({ 'SEQ-PUC19': { kind: 'sequence', payload: { recordId: 'SEQ-PUC19', kind: 'sequence', label: 'pUC19' } } });
    const result = await compileWorkspaceAction(
      { action: 'focus', surface: 'sequences', target: { kind: 'sequence-record', recordId: 'SEQ-PUC19' } },
      deps({ store: store as never }),
    );
    expect(result.ok).toBe(true);
  });

  it('the RESOLVED sequence-tab action re-validates against the same registered $id', async () => {
    const result = await compileWorkspaceAction(
      { action: 'open-surface', surface: 'sequences', target: { kind: 'sequence-tab', tab: 'Knowledge' } },
      deps(),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { loadSchemasFromContent } = await import('../schema/SchemaLoader.js');
    const { createSchemaRegistry } = await import('../schema/SchemaRegistry.js');
    const { createValidator } = await import('../validation/AjvValidator.js');
    const { readFile } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const contents = new Map<string, string>();
    for (const p of ['core/datatypes/ref.schema.yaml', 'workflow/agent-action.schema.yaml']) {
      contents.set(p, await readFile(join(SCHEMA_DIR, p), 'utf8'));
    }
    const loaded = loadSchemasFromContent(contents);
    const registry = createSchemaRegistry();
    registry.addSchemas(loaded.entries);
    const validator = createValidator();
    for (const id of registry.getTopologicalOrder()) {
      const entry = registry.getById(id);
      if (entry) validator.addSchema(entry.schema as never, entry.id);
    }
    const out = validator.validate(result.action, AGENT_ACTION_SCHEMA_ID);
    expect(out.valid).toBe(true);
  });
});

it('compiles a navigation intent against the current run and rejects unknown views and inaccessible targets', async () => {
  const { parseAgentIntentArgs, buildAgentIntentToolDef, interactiveIntentTool } = await import('./submitSuggestionTool.js')
  const store = stubStore({ 'RUN-ONE': { kind:'run', payload:{kind:'run',title:'Original run'} } })
  const options = deps({store:store as never,scopeValues:{runId:'RUN-ONE'}})
  const surfaces = options.surfaces.list()
  const tool = interactiveIntentTool(buildAgentIntentToolDef(surfaces.map(s=>s.id),surfaces))
  expect(JSON.stringify(tool)).toContain('plate view')
  const args = {intent:'navigate',surface:'run-design',view:'plate',target:'current-run'}
  const proposal = parseAgentIntentArgs(args).action
  expect(await compileWorkspaceAction(proposal,options)).toMatchObject({
    ok:true,action:{action:'open-surface',surface:'run-design',view:'plate',target:{id:'RUN-ONE'}}
  })
  expect(await compileWorkspaceAction({...proposal,view:'made-up'},options)).toMatchObject({ok:false})
  expect(await compileWorkspaceAction(proposal,{...options,visibility:async()=>false})).toMatchObject({ok:false})
  expect(parseAgentIntentArgs({...args,path:'/arbitrary'}).intent).toBe('unknown')
})
