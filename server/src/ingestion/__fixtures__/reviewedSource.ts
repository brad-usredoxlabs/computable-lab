import type { AppContext } from '../../server.js';
import { create } from '../../contracts/recordHarness.js';
import { ProtocolWorkbenchDrafting } from '../ProtocolWorkbenchDrafting.js';
import { ProtocolSourceWorkbench } from '../ProtocolSourceWorkbench.js';
import { ProtocolWorkbenchAcceptance } from '../ProtocolWorkbenchAcceptance.js';
import { loadExtractionPrompt } from '../../extract/prompts/loader.js';
import { candidate, family, pages } from './sourceFamily.js';

export async function draftSource(ctx: AppContext, actor: string, runId: string, sourceId = 'VPDF-TEST') {
  const wb = new ProtocolSourceWorkbench(ctx.store);
  await wb.acquire(actor, runId, { method: 'url', url: 'https://example.test/protocol.pdf' }, async () => {
    const record = await create(ctx, 'vendor-pdf', { kind: 'vendor-pdf', recordId: sourceId, title: 'Source family', state: 'ingested', source: { engine: 'exa', url: 'https://example.test/protocol.pdf', ingestedAt: '2026-11-18T00:00:00Z' }, extractedText: pages });
    await ctx.authorizationService.ensureOwnerPolicy(record, actor);
    return { recordedArtifact: { recordId: record.recordId } };
  });
  const engine = new ProtocolWorkbenchDrafting({ extractionVersion: loadExtractionPrompt('protocol-source-family').metadata.version,
    store: ctx.store, sourceWorkbench: wb, validate: ctx.validator.validate.bind(ctx.validator), visible: async () => true,
    onCreated: async (who, record) => { await ctx.authorizationService.ensureOwnerPolicy(record, who); },
    extract: async () => JSON.parse(JSON.stringify(candidate).replaceAll('VPDF-TEST',sourceId)), semantic: async (candidateId, id) => {
      const draft = structuredClone(family);
      for (const step of draft.steps) step.intent.provenance[0]!.id = candidateId;
      const saved = await ctx.store.create({ envelope: { recordId: id, schemaId: 'https://computable-lab.com/schema/computable-lab/workflow/extraction-draft.schema.yaml', payload: { kind: 'extraction-draft', recordId: id, source_artifact: { kind: 'file', id: sourceId }, status: 'pending_review', candidates: [{ target_kind: 'protocol', draft, confidence: 1 }] } } });
      if (!saved.success) throw Error(JSON.stringify(saved));
      return id;
    } });
  for (const operation of ['extract', 'choose', 'draft'] as const) {
    const view = await engine.get(actor, runId);
    await engine.run(actor, runId, { operation, sourceId: view.source.id, sourceToken: view.sourceToken, expectedToken: view.token,
      ...(operation === 'choose' ? { choices: { 'cell-type': 'adherent', 'cell-state': 'live' } } : {}),
    });
  }
  return { engine, view: await engine.get(actor, runId) };
}
export async function reviewedSource(ctx: AppContext, actor: string, runId: string) {
  const {engine, view} = await draftSource(ctx, actor, runId), service = new ProtocolWorkbenchAcceptance(ctx, actor, runId);
  const compiled = await service.compile(view.token, true);
  const saved = await service.accept({ draftId: compiled.draftId, revision: compiled.revision, reviewHash: compiled.reviewHash });
  return { engine, service, compiled, saved };
}
