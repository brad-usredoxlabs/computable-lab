import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { recordHarness, create } from '../contracts/recordHarness.js';
import { ProtocolSourceWorkbench } from './ProtocolSourceWorkbench.js';
import { ProtocolWorkbenchDrafting } from './ProtocolWorkbenchDrafting.js';
import { candidate, family, pages } from './__fixtures__/sourceFamily.js';
let h: Awaited<ReturnType<typeof recordHarness>>;
let sourceWorkbench: ProtocolSourceWorkbench;
beforeEach(async () => {
  h = await recordHarness(); sourceWorkbench = new ProtocolSourceWorkbench(h.ctx.store);
  await sourceWorkbench.acquire('USR-CONTRACT', 'RUN-ONE', { method: 'url', url: 'https://example.test/manual.pdf' }, async () => {
    await create(h.ctx, 'vendor-pdf', { kind: 'vendor-pdf', recordId: 'VPDF-TEST', title: 'Source family', state: 'ingested', source: { engine: 'exa', url: 'https://example.test/manual.pdf', ingestedAt: '2026-11-18T00:00:00Z' }, extractedText: pages });
    return { recordedArtifact: { recordId: 'VPDF-TEST' } };
  });
});
afterEach(async () => h.close());
function setup(familyDraft = family) {
  const extract = vi.fn(async () => structuredClone(candidate));
  const semantic = vi.fn(async (_candidateId: string, id: string) => {
    const result = await h.ctx.store.create({ envelope: { recordId: id, schemaId: 'https://computable-lab.com/schema/computable-lab/workflow/extraction-draft.schema.yaml', payload: { kind: 'extraction-draft', recordId: id, source_artifact: { kind: 'file', id: 'VPDF-TEST' }, status: 'pending_review', candidates: [{ target_kind: 'protocol', draft: familyDraft, confidence: 1 }] } } });
    if (!result.success) throw new Error(JSON.stringify(result));
    return id;
  });
  const deps = { extractionVersion: 'fixture-1', store: h.ctx.store, sourceWorkbench, validate: h.ctx.validator.validate.bind(h.ctx.validator), extract, semantic, visible: async () => true };
  return { engine: new ProtocolWorkbenchDrafting(deps), deps, extract, semantic };
}
async function request(engine: ProtocolWorkbenchDrafting, operation: 'extract' | 'choose' | 'draft' | 'edit', extra = {}) {
  const view = await engine.get('USR-CONTRACT', 'RUN-ONE');
  return engine.run('USR-CONTRACT', 'RUN-ONE', { operation, sourceId: 'VPDF-TEST', sourceToken: view.sourceToken, expectedToken: view.token, ...extra });
}
it('extracts once, retains choices on reload and drafts a selected branch without creating a protocol', async () => {
  const { engine, deps, extract, semantic } = setup();
  await request(engine, 'extract');
  await request(engine, 'choose', { choices: { 'cell-type': 'adherent', 'cell-state': 'live' } });
  const view = await request(engine, 'draft');
  expect(view.preview?.draft.steps.map(step => step.stepId)).toEqual(['step-1', 'step-2']);
  expect(view.family?.steps).toHaveLength(4);
  const reloaded = new ProtocolWorkbenchDrafting(deps);
  expect((await reloaded.get('USR-CONTRACT', 'RUN-ONE')).preview?.draft.steps).toHaveLength(2);
  await request(reloaded, 'extract'); await request(reloaded, 'draft');
  expect(extract).toHaveBeenCalledTimes(1); expect(semantic).toHaveBeenCalledTimes(1);
  expect(await h.ctx.store.list({ kind: 'protocol' })).toEqual([]);
});
it('reprojects changed answers without inference and keeps all family alternatives', async () => {
  const { engine, semantic } = setup();
  await request(engine, 'extract');
  await request(engine, 'choose', { choices: { 'cell-type': 'adherent', 'cell-state': 'live' } });
  await request(engine, 'draft');
  const view = await request(engine, 'choose', { choices: { 'cell-type': 'adherent', 'cell-state': 'fixed' } });
  expect(view.preview?.draft.steps).toHaveLength(3); expect(view.family?.steps).toHaveLength(4); expect(semantic).toHaveBeenCalledTimes(1);
});
it('blocks stale versions, unsupported choices and drafting before all questions are answered', async () => {
  const { engine, semantic } = setup();
  const original = await engine.get('USR-CONTRACT', 'RUN-ONE');
  await request(engine, 'extract');
  await expect(engine.run('USR-CONTRACT', 'RUN-ONE', { operation: 'choose', sourceId: 'VPDF-TEST', sourceToken: original.sourceToken, expectedToken: original.token, choices: {} })).rejects.toThrow('changed');
  await expect(request(engine, 'choose', { choices: { 'cell-type': 'made-up' } })).rejects.toThrow();
  await expect(request(engine, 'draft')).rejects.toThrow();
  expect(semantic).not.toHaveBeenCalled();
});
it('validates edits against the native protocol schema and never mutates the family', async () => {
  const { engine } = setup();
  await request(engine, 'extract'); await request(engine, 'choose', { choices: { 'cell-type': 'adherent', 'cell-state': 'live' } });
  const first = await request(engine, 'draft');
  const edited = structuredClone(first.preview!.draft); edited.title = 'Reviewed branch';
  const saved = await request(engine, 'edit', { draft: edited });
  expect(saved.preview?.draft.title).toBe('Reviewed branch'); expect(saved.family?.title).toBe('Source family');
  const withManualStep = structuredClone(saved.preview!.draft);
  withManualStep.steps.push({ stepId: 'user-note', label: 'User instruction', kind: 'other', description: 'User instruction' });
  const manual = await request(engine, 'edit', { draft: withManualStep });
  expect(manual.preview?.draft.steps[2]?.ordinal).toBe(3);
  expect(manual.authoring?.edited).toBe(true);
  expect(manual.family?.steps).toHaveLength(4);
  edited.steps.push(family.steps[2]!);
  await expect(request(engine, 'edit', { draft: edited })).rejects.toThrow();
  expect(await h.ctx.store.list({ kind: 'protocol' })).toEqual([]);
});

it('retains a named manual result across reload without defaulting it or changing the source family',async()=>{
 const {engine,deps}=setup();
 await request(engine,'extract');await request(engine,'choose',{choices:{'cell-type':'adherent','cell-state':'live'}});
 const first=await request(engine,'draft'),draft=structuredClone(first.preview!.draft);
 draft.parameters=[{name:'manual_density',type:'number',unit:'cells/uL',description:'Scientist-entered counting result; no default.'}];
 await request(engine,'edit',{draft});
 const recovered=await new ProtocolWorkbenchDrafting(deps).get('USR-CONTRACT','RUN-ONE');
 expect(recovered.preview!.draft.parameters).toEqual(draft.parameters);
 expect(recovered.preview!.draft.parameters![0]).not.toHaveProperty('default');
 expect(recovered.family!.parameters).toBeUndefined();
 expect(recovered.authoring!.edited).toBe(true);
 expect(await h.ctx.store.list({kind:'protocol'})).toEqual([]);
});

it('joins concurrent extraction and rejects a competing operation', async () => {
  const { deps, extract } = setup();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  extract.mockImplementation(async () => { await gate; return structuredClone(candidate); });
  const engine = new ProtocolWorkbenchDrafting(deps), view = await engine.get('USR-CONTRACT', 'RUN-ONE');
  const input = { operation: 'extract' as const, sourceId: view.source.id, sourceToken: view.sourceToken, expectedToken: view.token };
  const first = engine.run('USR-CONTRACT', 'RUN-ONE', input), second = engine.run('USR-CONTRACT', 'RUN-ONE', input);
  await expect(engine.run('USR-CONTRACT', 'RUN-ONE', { ...input, operation: 'draft' })).rejects.toThrow('in progress');
  release(); await first; await second;
  expect(extract).toHaveBeenCalledTimes(1);
});

// The active store rolls back the entire transaction on a callback failure.
// Preserve the original lost-checkpoint regression by independently committing
// the captured orphan, as would be present after a legacy interrupted save.
async function commitOrphan(operation: 'extract' | 'draft', deps: ReturnType<typeof setup>['deps']) {
  let orphan: import('../store/types.js').RecordEnvelope | undefined;
  const broken = new ProtocolWorkbenchDrafting({ ...deps, onCreated: async (_actor, record) => {
    orphan = structuredClone(record);
    throw new Error('Interrupted before checkpoint');
  } });
  await expect(request(broken, operation)).rejects.toThrow('Interrupted');
  expect(orphan).toBeDefined();
  expect(await h.ctx.store.get(orphan!.recordId)).toBeFalsy();
  const { recordId, schemaId, payload } = orphan!;
  // The reader adds the envelope ID to the candidate projection.
  if (operation === 'extract') Reflect.deleteProperty(payload as object, 'recordId');
  const saved = await h.ctx.store.create({ envelope: { recordId, schemaId, payload } });
  expect(saved.success, JSON.stringify(saved)).toBe(true);
}

it('recovers a candidate saved before its checkpoint without another model call', async () => {
  const { deps, extract } = setup();
  await commitOrphan('extract', deps);
  expect(await h.ctx.store.list({ kind: 'vendor-protocol-candidate' })).toHaveLength(1);
  const recovered = await request(new ProtocolWorkbenchDrafting(deps), 'extract');
  expect(recovered.candidate?.steps).toHaveLength(4);
  expect(extract).toHaveBeenCalledTimes(1);
});

it('recovers a saved full family after interruption without another semantic pass', async () => {
  const { engine, deps, semantic } = setup();
  await request(engine, 'extract');
  await request(engine, 'choose', { choices: { 'cell-type': 'adherent', 'cell-state': 'live' } });
  await commitOrphan('draft', deps);
  expect(await h.ctx.store.list({ kind: 'extraction-draft' })).toHaveLength(1);
  const recovered = await request(new ProtocolWorkbenchDrafting(deps), 'draft');
  expect(recovered.preview?.draft.steps).toHaveLength(2);
  expect(recovered.family?.steps).toHaveLength(4);
  expect(semantic).toHaveBeenCalledTimes(1);
});

it('refuses an extraction attributed to another source before writing a candidate', async () => {
  const { engine, extract } = setup();
  extract.mockResolvedValue({ ...structuredClone(candidate), source: { ...candidate.source, documentId: 'VPDF-OTHER' } });
  await expect(request(engine, 'extract')).rejects.toThrow('another source');
  expect(await h.ctx.store.list({ kind: 'vendor-protocol-candidate' })).toEqual([]);
});
it('previews an AI working-draft edit through native schema gates without persisting, and rejects a stale preview',async()=>{
 const {engine,extract,semantic}=setup();await request(engine,'extract');await request(engine,'choose',{choices:{'cell-type':'adherent','cell-state':'live'}});const view=await request(engine,'draft');
 const draft=structuredClone(view.preview!.draft);draft.steps[0]!.description='Reviewed procedure revision';
 const input={operation:'preview-edit' as const,sourceId:view.source.id,sourceToken:view.sourceToken,expectedToken:view.token,draft};const before=await h.ctx.store.get(view.checkpoint.recordId),preview=await engine.run('USR-CONTRACT','RUN-ONE',input);
 expect(preview.preview!.draft.steps[0]!.description).toBe('Reviewed procedure revision');expect(await h.ctx.store.get(view.checkpoint.recordId)).toEqual(before);expect((await engine.get('USR-CONTRACT','RUN-ONE')).preview!.draft).toEqual(view.preview!.draft);
 await request(engine,'edit',{draft});await expect(engine.run('USR-CONTRACT','RUN-ONE',input)).rejects.toThrow(/changed/i);expect(extract).toHaveBeenCalledTimes(1);expect(semantic).toHaveBeenCalledTimes(1);expect(await h.ctx.store.list({kind:'protocol'})).toEqual([]);
});

it('previews formatted description edits on source intent steps without admitting execution fields',async()=>{
 const intentFamily=structuredClone(family);intentFamily.steps[0]!.kind='add_material';const {engine}=setup(intentFamily);
 await request(engine,'extract');await request(engine,'choose',{choices:{'cell-type':'adherent','cell-state':'live'}});const view=await request(engine,'draft');
 const draft=structuredClone(view.preview!.draft);Object.assign(draft.steps[0]!,{description:'Reviewed buffer preparation',descriptionRichText:{plainText:'Reviewed buffer preparation',document:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'Reviewed buffer preparation'}]}]}}});
 const input={operation:'preview-edit' as const,sourceId:view.source.id,sourceToken:view.sourceToken,expectedToken:view.token,draft};expect((await engine.run('USR-CONTRACT','RUN-ONE',input)).preview!.draft.steps[0]).toMatchObject({description:'Reviewed buffer preparation',intent:expect.any(Object)});
 draft.steps[0]!.volume_uL=1;await expect(engine.run('USR-CONTRACT','RUN-ONE',input)).rejects.toThrow(/schema/i);
});
