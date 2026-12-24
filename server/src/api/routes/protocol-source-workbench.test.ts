import {readFileSync} from 'node:fs'
import {parse} from 'yaml'
import Fastify from 'fastify';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { recordHarness, create } from '../../contracts/recordHarness.js';
import { registerProtocolSourceWorkbenchRoutes } from './protocol-source-workbench.js';
import type { VendorSearchHandlers } from '../handlers/VendorSearchHandlers.js';
import type { AppContext } from '../../server.js';
import { candidate, family, pages } from '../../ingestion/__fixtures__/sourceFamily.js';
import { loadExtractionPrompt } from '../../extract/prompts/loader.js';

let h: Awaited<ReturnType<typeof recordHarness>>;
let app: ReturnType<typeof Fastify>;
let download: ReturnType<typeof vi.fn>;
let extract: ReturnType<typeof vi.fn>;
let semantic: ReturnType<typeof vi.fn>;
beforeEach(async () => {
  h = await recordHarness();
  const run = await create(h.ctx, 'run', { kind: 'run', recordId: 'RUN-ONE', title: 'Target run', status: 'planned' });
  await h.ctx.authorizationService.ensureOwnerPolicy(run, 'USR-CONTRACT');
  h.ctx.localIdentityService = { resolveRequestUser: async (request: { headers: Record<string, string> }) => ({ userId: request.headers['x-user-id'] ?? null, isSystem: false }) } as unknown as AppContext['localIdentityService'];
  download = vi.fn(async () => {
    const source = await create(h.ctx, 'vendor-pdf', { kind: 'vendor-pdf', recordId: 'VPDF-ONE', title: 'Source', state: 'ingested', source: { engine: 'exa', url: 'https://vendor.example/doc.pdf', ingestedAt: '2026-11-18T00:00:00Z' }, extractedText: pages });
    return { recordedArtifact: { recordId: source.recordId } };
  });
  extract = vi.fn(async () => JSON.parse(JSON.stringify(candidate).replaceAll('VPDF-TEST', 'VPDF-ONE')));
  semantic = vi.fn(async (_candidateId: string, draftId: string) => {
    const saved = await h.ctx.store.create({ envelope: { recordId: draftId, schemaId: 'https://computable-lab.com/schema/computable-lab/workflow/extraction-draft.schema.yaml', payload: { kind: 'extraction-draft', recordId: draftId, source_artifact: { kind: 'file', id: 'VPDF-ONE' }, status: 'pending_review', candidates: [{ target_kind: 'protocol', draft: structuredClone(family), confidence: 1 }] } } });
    if (!saved.success) throw new Error(JSON.stringify(saved));
    return draftId;
  });
  app = Fastify();
  registerProtocolSourceWorkbenchRoutes(app, h.ctx, { acquireGraphLemurPdfSource: download, ingestGraphLemurPdfUpload: download } as unknown as VendorSearchHandlers, { extractionVersion: loadExtractionPrompt('protocol-source-family').metadata.version, extract, semantic });
});
afterEach(async () => { await app.close(); await h.close(); });
const headers = { 'x-user-id': 'USR-CONTRACT' };
const payload = { method: 'url', url: 'https://vendor.example/doc.pdf' };
it('validates the source request through Ajv before acquisition', async () => {
  for (const body of [{ method: 'url', url: 'file:///etc/passwd' }, { method: 'upload', fileName: 'x.pdf' }, { ...payload, runId: 'RUN-OTHER' }]) {
    expect((await app.inject({ method: 'POST', url: '/runs/RUN-ONE/protocol-source', headers, payload: body })).statusCode).toBe(400);
  }
  expect(download).not.toHaveBeenCalled();
});
it('requires a resolved actor and a visible real run', async () => {
  expect((await app.inject({ method: 'POST', url: '/runs/RUN-ONE/protocol-source', payload })).statusCode).toBe(401);
  expect((await app.inject({ method: 'POST', url: '/runs/MISSING/protocol-source', headers, payload })).statusCode).toBe(404);
  expect((await app.inject({ method: 'POST', url: '/runs/RUN-ONE/protocol-source', headers: { 'x-user-id': 'USR-OTHER' }, payload })).statusCode).toBe(404);
  expect(download).not.toHaveBeenCalled();
});
it('persists and replays the selected source without modifying the run or creating a protocol', async () => {
  const before = await h.ctx.store.get('RUN-ONE');
  const response = await app.inject({ method: 'POST', url: '/runs/RUN-ONE/protocol-source', headers, payload });
  expect(response.statusCode).toBe(200);
  expect(response.json().workbench).toMatchObject({ runId: 'RUN-ONE', status: 'ready', sourceId: 'VPDF-ONE' });
  expect((await app.inject({ method: 'GET', url: '/runs/RUN-ONE/protocol-source', headers })).json().workbench.sourceId).toBe('VPDF-ONE');
  expect((await app.inject({ method: 'POST', url: '/runs/RUN-ONE/protocol-source', headers, payload })).statusCode).toBe(200);
  expect(download).toHaveBeenCalledTimes(1);
  expect((await h.ctx.store.get('RUN-ONE'))?.payload).toEqual(before?.payload);
  expect(await h.ctx.store.list({ kind: 'protocol' })).toEqual([]);
});

async function authoring() {
  await app.inject({ method: 'POST', url: '/runs/RUN-ONE/protocol-source', headers, payload });
  return (await app.inject({ method: 'GET', url: '/runs/RUN-ONE/protocol-authoring', headers })).json();
}
function requestFor(view: any, operation: string, extra = {}) {
  return { operation, sourceId: view.source.id, sourceToken: view.sourceToken, expectedToken: view.token, ...extra };
}
async function update(body: unknown) {
  return app.inject({ method: 'POST', url: '/runs/RUN-ONE/protocol-authoring', headers, payload: body });
}
it('authorizes drafting and rejects malformed requests before inference', async () => {
  const view = await authoring();
  expect((await app.inject({ method: 'GET', url: '/runs/RUN-ONE/protocol-authoring' })).statusCode).toBe(401);
  expect((await app.inject({ method: 'POST', url: '/runs/RUN-ONE/protocol-authoring', headers: { 'x-user-id': 'USR-OTHER' }, payload: requestFor(view, 'extract') })).statusCode).toBe(404);
  expect((await update({ ...requestFor(view, 'extract'), invented: true })).statusCode).toBe(400);
  expect((await update(requestFor(view, 'accept'))).statusCode).toBe(400);
  expect(extract).not.toHaveBeenCalled();
});
it('uses optimistic versions and refuses another source or incomplete choices', async () => {
  const initial = await authoring();
  const extracted = await update(requestFor(initial, 'extract'));
  expect(extracted.statusCode).toBe(200);
  expect((await update(requestFor(initial, 'choose', { choices: {} }))).statusCode).toBe(409);
  expect((await update({ ...requestFor(extracted.json(), 'choose', { choices: {} }), sourceId: 'VPDF-OTHER' })).statusCode).toBe(409);
  expect((await update(requestFor(extracted.json(), 'draft'))).statusCode).toBe(409);
  expect(semantic).not.toHaveBeenCalled();
});
it('persists a private editable branch and replays requests without acceptance or run writes', async () => {
  const before = (await h.ctx.store.get('RUN-ONE'))!.payload;
  let view = await authoring();
  const extraction = requestFor(view, 'extract');
  view = (await update(extraction)).json();
  expect((await update(extraction)).statusCode).toBe(200);
  expect(extract).toHaveBeenCalledTimes(1);
  view = (await update(requestFor(view, 'choose', { choices: { 'cell-type': 'adherent', 'cell-state': 'live' } }))).json();
  const drafted = await update(requestFor(view, 'draft'));
  expect(drafted.statusCode, drafted.body).toBe(200);
  view = drafted.json();
  expect(view.preview.draft.steps).toHaveLength(2);
  expect(view.family.steps).toHaveLength(4);
  const draft = structuredClone(view.preview.draft);
  draft.title = 'Native edit';
  draft.steps.push({ stepId: 'manual-step', label: 'User note', kind: 'other', description: 'User note' });
  const edited = await update(requestFor(view, 'edit', { draft }));
  expect(edited.statusCode, edited.body).toBe(200);
  expect(edited.json().preview.draft.steps[2].ordinal).toBe(3);
  const reloaded = (await app.inject({ method: 'GET', url: '/runs/RUN-ONE/protocol-authoring', headers })).json();
  expect(reloaded.preview.draft.title).toBe('Native edit');
  expect(reloaded.family.steps).toHaveLength(4);
  for (const id of [reloaded.authoring.candidateId, reloaded.authoring.familyDraftId]) {
    const record = (await h.ctx.store.get(id))!;
    expect(await h.ctx.authorizationService.canAccess('USR-CONTRACT', 'read', record)).toBe(true);
    expect(await h.ctx.authorizationService.canAccess('USR-OTHER', 'read', record)).toBe(false);
  }
  expect(semantic).toHaveBeenCalledTimes(1);
  expect((await h.ctx.store.get('RUN-ONE'))!.payload).toEqual(before);
  expect(await h.ctx.store.list({ kind: 'protocol' })).toEqual([]);
});
it('validates save review requests and prevents cross-actor acceptance', async () => {
  await authoring();
  for (const payload of [{ operation: 'compile', workbenchToken: 'x', reviewedSourceContext: false }, { operation: 'accept' }, { operation: 'attach', draftId: 'x', revision: 1, reviewHash: 'a'.repeat(64) }, { operation: 'compile', workbenchToken: 'x', reviewedSourceContext: true, procedureId: 'SPOOF' }]) {
    expect((await app.inject({ method: 'POST', url: '/runs/RUN-ONE/protocol-acceptance', headers, payload })).statusCode).toBe(400);
  }
  expect((await app.inject({ method: 'GET', url: '/runs/RUN-ONE/protocol-acceptance' })).statusCode).toBe(401);
  expect((await app.inject({ method: 'GET', url: '/runs/RUN-ONE/protocol-acceptance', headers: { 'x-user-id': 'USR-OTHER' } })).statusCode).toBe(404);
  expect(await h.ctx.store.list({ kind: 'protocol' })).toEqual([]);
});
it('separates HTTP compile, accept and pinned attachment and retains the source draft', async () => {
  let view = await authoring();
  view = (await update(requestFor(view, 'extract'))).json();
  view = (await update(requestFor(view, 'choose', { choices: { 'cell-type': 'adherent', 'cell-state': 'live' } }))).json();
  view = (await update(requestFor(view, 'draft'))).json();
  const before = (await h.ctx.store.get('RUN-ONE'))!.payload;
  const save = async (payload: unknown) => app.inject({ method: 'POST', url: '/runs/RUN-ONE/protocol-acceptance', headers, payload });
  const response = await save({ operation: 'compile', workbenchToken: view.token, reviewedSourceContext: true });
  expect(response.statusCode, response.body).toBe(200);
  const compiled = response.json().compiled;
  expect(compiled.canAccept, JSON.stringify(compiled.diagnostics)).toBe(true);
  expect(await h.ctx.store.list({ kind: 'protocol' })).toEqual([]);
  const tuple = { draftId: compiled.draftId, revision: compiled.revision, reviewHash: compiled.reviewHash };
  const accepted = await save({ operation: 'accept', ...tuple });
  expect(accepted.statusCode, accepted.body).toBe(200);
  expect((await h.ctx.store.get('RUN-ONE'))!.payload).toEqual(before);
  const attached = await save({ operation: 'attach', ...tuple, expectedRunToken: accepted.json().runToken });
  expect(attached.statusCode, attached.body).toBe(200);
  expect(attached.json().attached).toBe(true);
  expect((await h.ctx.store.get(view.authoring.familyDraftId))!.payload).toMatchObject({ status: 'pending_review' });
  expect(semantic).toHaveBeenCalledTimes(1);
  // Reuse the reviewed family, never the other run's branch or attachment.
  const run=await create(h.ctx,'run',{kind:'run',recordId:'RUN-TWO',title:'New run',status:'planned'})
  await h.ctx.authorizationService.ensureOwnerPolicy(run,'USR-CONTRACT')
  const {workbench,engine}=h.ctx.protocolAuthoring!
  const actor='USR-CONTRACT',id='RUN-TWO'
  const checkpoint=await workbench.acquire(actor,id,{method:'existing',existingId:'VPDF-ONE'},download as any)
  await h.ctx.authorizationService.ensureOwnerPolicy((await h.ctx.store.get(checkpoint.recordId))!,actor)
  let next=await engine.get(actor,id)
  next=await engine.run(actor,id,requestFor(next,'extract') as any)
  expect(next.choices).toEqual({})
  next=await engine.run(actor,id,requestFor(next,'choose',{choices:{'cell-type':'suspension'}}) as any)
  next=await engine.run(actor,id,requestFor(next,'draft') as any)
  expect(next.authoring?.familyDraftId).toBe(view.authoring.familyDraftId)
  expect(semantic).toHaveBeenCalledTimes(1)
  expect((await h.ctx.store.get(id))?.payload).toEqual(run.payload)
});

const hosts = parse(readFileSync(new URL('../../../../config/chat/chat-hosts.yaml',import.meta.url),'utf8')).hosts as Array<{id:string,route:string,surface:import('../../ai/systemPrompt.js').AiSurface}>
it.each([...hosts,{id:'restored-workbench',surface:'analysis' as const,route:'/runs/:runId/protocol?prefillName=&agentConversation=prior'}])('uses a saved Markdown source from $id without navigation or upload',async({id,surface,route})=>{
  const {ChatTaskService}=await import('../../agent-runtime/ChatTaskService.js')
  const actor='USR-CONTRACT',runId='RUN-ONE',recordId='VPDF-ONE',title='examplelabs-sample-prep.md'
  const source=await create(h.ctx,'vendor-pdf',{kind:'vendor-pdf',recordId,title,state:'ingested',source:{engine:'upload',mediaKind:'text',originalFileName:title,url:'https://example.org/example.md',ingestedAt:'2026-11-18T00:00:00Z'},extractedText:pages})
  await h.ctx.authorizationService.ensureOwnerPolicy(source,actor)
  const docs=[{recordId,kind:'vendor-pdf',title},{recordId:'VPDF-TWO',kind:'vendor-pdf',title:'other.md'}]
  h.ctx.sourceReads={view:async()=>({ids:new Set([recordId]),entries:new Map(docs.map(d=>[d.recordId,d]))})} as unknown as NonNullable<AppContext['sourceReads']>
  const original=await h.ctx.store.get(runId)
  const service=new ChatTaskService(h.ctx,h.root+'/var/ai-threads')
  const execute=vi.fn(async()=>({success:true}))
  const originRoute=route.split(' ')[0]!.replace(':runId',runId).replace(/:[a-zA-Z]+/g,'fixture')
  const send=(messageId:string)=>service.run(actor,'attach the example labs sample prep protocol\n\n',surface,{
    ...(id==='restored-workbench'?{}:{runId}),labwares:[],availableVerbs:[],eventSummary:'',journeyThread:{...(route.includes(':runId')?{endpoint:'event-editor' as const,scope:runId}:{endpoint:'browser' as const}),threadId:'run-docs',messageId,originRoute}
  },execute,vi.fn())
  const result=await send('initial')
  expect(result.procedureDraft).toMatchObject({sourceId:recordId,runId})
  expect(result.notes?.[0]).toContain('conditions')
  expect(execute).not.toHaveBeenCalled()
  expect(download).not.toHaveBeenCalled()
  const view=await h.ctx.protocolAuthoring!.engine.get(actor,runId)
  expect(view.questions[0]?.axisId).toBe('cell-type')
  await update(requestFor(view,'choose',{choices:{'cell-type':'suspension'}}))
  expect((await send('second')).notes?.[0]).toContain('draft steps')
  expect((await send('again')).notes?.[0]).toContain('draft steps')
  expect(extract).toHaveBeenCalledTimes(1)
  expect(semantic).toHaveBeenCalledTimes(1)
  expect((await h.ctx.store.get(runId))?.payload).toEqual(original?.payload)
})

it('asks for an ambiguous source before starting work and accepts only a choice from the held question',async()=>{
  const {ChatTaskService}=await import('../../agent-runtime/ChatTaskService.js')
  const actor='USR-CONTRACT',runId='RUN-ONE'
  const docs=[{recordId:'VPDF-ONE',title:'lab-sample-prep.md'},{recordId:'VPDF-TWO',title:'other-sample-prep.pdf'}].map(d=>({...d,kind:'vendor-pdf'}))
  for(const d of docs) {
    const source=await create(h.ctx,'vendor-pdf',{...d,state:'ingested',source:{engine:'exa',url:'https://example.org/a.pdf',ingestedAt:'2026-11-18T00:00:00Z'},extractedText:pages})
    await h.ctx.authorizationService.ensureOwnerPolicy(source,actor)
  }
  h.ctx.sourceReads={view:async()=>({ids:new Set(docs.map(d=>d.recordId)),entries:new Map(docs.map(d=>[d.recordId,d]))})} as unknown as NonNullable<AppContext['sourceReads']>
  const service=new ChatTaskService(h.ctx,h.root+'/var/ai-threads')
  const binding={endpoint:'event-editor' as const,scope:runId,threadId:'pick-docs'}
  const context={runId,labwares:[],availableVerbs:[],eventSummary:'',journeyThread:{...binding,messageId:'one',originRoute:'/runs/'+runId}}
  const execute=vi.fn(async()=>({success:true}))
  const result=await service.run(actor,'Use the sample prep protocol','run-workspace',context,execute,vi.fn())
  const q=result.clarificationRequests![0]!
  expect(q.options).toHaveLength(2)
  expect(await h.ctx.protocolAuthoring!.workbench.get(actor,runId)).toBeNull()
  const {state}=(await service.attach(actor,binding))!
  const selected=q.options![0]!
  const next=await service.run(actor,'Use this source','run-workspace',{...context,journeyThread:{...context.journeyThread,messageId:'two'},agentTaskTurn:{conversationId:state.conversationId,taskId:state.activeTaskId!,expectedRevision:state.revision,purpose:'revise'}},execute,vi.fn(),[{requestId:q.id,optionId:selected.id,label:selected.label}])
  expect(next.procedureDraft?.sourceId, JSON.stringify(next).slice(0,500)).toBe(selected.id)
  expect(execute).not.toHaveBeenCalled()
})

it('holds a saved document through run selection and restores the choice on another surface',async()=>{
  const {ChatTaskService}=await import('../../agent-runtime/ChatTaskService.js')
  const actor='USR-CONTRACT', recordId='VPDF-ONE', title='examplelabs-sample-prep.md'
  const source=await create(h.ctx,'vendor-pdf',{kind:'vendor-pdf',recordId,title,state:'ingested',source:{engine:'upload',mediaKind:'text',originalFileName:title,url:'https://example.org/example.md',ingestedAt:'2026-11-18T00:00:00Z'},extractedText:pages})
  await h.ctx.authorizationService.ensureOwnerPolicy(source,actor)
  h.ctx.sourceReads={view:async()=>({ids:new Set([recordId]),entries:new Map([[recordId,{recordId,kind:'vendor-pdf',title}]])})} as unknown as NonNullable<AppContext['sourceReads']>
  const service=new ChatTaskService(h.ctx,h.root+'/var/ai-threads')
  const binding={endpoint:'browser' as const,threadId:'pick-run'}
  const context={labwares:[],availableVerbs:[],eventSummary:'',journeyThread:{...binding,messageId:'one',originRoute:'/splash'}}
  const execute=vi.fn(async()=>({success:true}))
  const result=await service.run(actor,'Use the sample prep protocol','analysis',context,execute,vi.fn())
  expect(result.clarificationNeeded).toContain(title)
  const q=result.clarificationRequests![0]!
  expect(q.options?.map(o=>o.id)).toEqual(['RUN-ONE'])
  expect(extract).not.toHaveBeenCalled()
  const {state}=(await service.attach(actor,binding))!
  expect(state.tasks[0]?.chatTurn?.sources.map(s=>s.recordId)).toContain(recordId)
  const selected=q.options![0]!
  const next=await new ChatTaskService(h.ctx,h.root+'/var/ai-threads').run(actor,'Use this run','ingestion',{...context,journeyThread:{...context.journeyThread,messageId:'two',originRoute:'/ingestion'},agentTaskTurn:{conversationId:state.conversationId,taskId:state.activeTaskId!,expectedRevision:state.revision,purpose:'revise'}},execute,vi.fn(),[{requestId:q.id,optionId:selected.id,label:selected.label}])
  expect(next.procedureDraft, JSON.stringify(next).slice(0,500)).toMatchObject({sourceId:recordId,runId:selected.id})
  expect(execute).not.toHaveBeenCalled()
})

it('offers the same discovery, inspection and draft capabilities across chat hosts without granting project authority',async()=>{
  const {ChatTaskService}=await import('../../agent-runtime/ChatTaskService.js')
  const {committedChat}=await import('../../ai/warm/ChatWarmup.js')
  const {projectUse}=await import('../../agent-runtime/ScientificIntent.js')
  const service=new ChatTaskService(h.ctx,h.root+'/var/ai-threads')
  h.ctx.sourceReads={view:async()=>({ids:new Set(),entries:new Map()})} as unknown as NonNullable<AppContext['sourceReads']>
  h.ctx.sourceRetrieval={} as NonNullable<AppContext['sourceRetrieval']>
  const plate={id:'sample',name:'Plate',rows:8,columns:12,wells:[{well:'C3',volume_uL:80,materials:[]}]}
  for(const {id,surface,route} of hosts){
    const result=await service.run('USR-CONTRACT','What is in C3?',surface,{
      labwares:[{...plate,labwareId:plate.id,labwareType:'plate'}],availableVerbs:[],eventSummary:'',
      deckInspection:{plates:[plate]},
      journeyThread:{endpoint:'browser',threadId:'inspect-'+id,messageId:'inspect',originRoute:route.split(' ')[0]!}
    },async(_,__,effective)=>{
      const scope=effective![committedChat]!
      expect(effective![projectUse]?.projectId).toBeUndefined()
      expect((await scope.reads!.search_library!('How many documents are in my library?')).evidence.inventoryAnswer).toContain('0 saved documents')
      expect(scope.controller?.capabilities).toMatchObject({library:'ready',inspection:'ready',design:'ready',procedure:'needs-run'})
      expect(scope.controller?.inspection?.read('inspect_well',{well:'C3'})).toMatchObject({well:'C3',volume_uL:80})
      return {success:true,notes:['Inspected.']}
    },vi.fn())
    expect(result.notes,id).toContain('Inspected.')
  }
})
