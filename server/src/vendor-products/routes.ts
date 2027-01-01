import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../server.js';
import { resolveAiProfile } from '../config/types.js';
import { createInferenceClient } from '../ai/InferenceClient.js';
import { ProductJobs } from './ProductJobs.js';
import { catalogChoices } from './CatalogChoices.js';
import { contentHash, object } from '../revisions/RecordRevisionService.js';
import { productIntakePolicy } from './policy.js';
import { fetchDocument, acquireProductSources, captureProductSelection, sourceView, type ProductIntakeRequest } from './ProductSources.js';
import { extractProductCandidate } from './ProductExtraction.js';
import { INTAKE_SCHEMA, type ProductSource, type StoredProductExtraction, type ProductFact, type ProductReview } from './types.js';
import { FormDraftService } from '../drafts/FormDraftService.js';
import { MaterialTaskService, agentTaskRoot } from '../agent-runtime/MaterialTaskService.js';

export function registerVendorProductIntakeRoutes(app: FastifyInstance, ctx: AppContext) {
  const jobs=new ProductJobs((id,job)=>{
    const output=object(job.result).extractionId
    ctx.scientificWorkspace?.jobs.observe(job.actor,id,'Product intake',!job.finished?'running':job.error!==undefined?'failed':'completed',
      !job.finished?job.stage:job.error!==undefined?'Intake failed':'Review ready',typeof output==='string'?output:undefined)
  });
  app.get<{Params:{id:string}}>('/vendor-product-intake/jobs/:id',async(request,reply)=>{
    const {userId}=await ctx.localIdentityService.resolveRequestUser(request);
    const job=userId && jobs.status(userId,request.params.id);
    reply.header('Cache-Control','no-store');
    return job || reply.code(404).send({error:'INTAKE_UNAVAILABLE',message:'This intake is unavailable or expired. Reopen the saved review or try again.'});
  });
  app.get<{Params:{path:string}}>('/vendor-product-intake/catalog/:path',async(request,reply)=>{
    const {userId}=await ctx.localIdentityService.resolveRequestUser(request);
    if(!userId)return reply.code(401).send({error:'UNAUTHENTICATED'});
    const path=request.params.path;
    if(!/^[a-z]{2}-[a-z]{2}-[0-9]{1,20}$/u.test(path))return reply.code(400).send({error:'INVALID_CATEGORY'});
    try{
      const page=await fetchDocument('https://www.thermofisher.com/search/browse/category/'+path.replaceAll('-','/'));
      return {choices:catalogChoices(page.bytes.toString('utf8'))};
    }catch{return reply.code(422).send({error:'CATALOG_UNAVAILABLE',message:'Could not read the vendor listing.'})}
  });
  app.get('/vendor-product-intake/policy', async () => productIntakePolicy());
  app.post<{ Body: ProductIntakeRequest }>('/vendor-product-intake', { bodyLimit: productIntakePolicy().source.maxBytes * 2 }, async (request, reply) => {
    const actor = await ctx.localIdentityService.resolveRequestUser(request);
    if (!actor.userId) return reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Select or sign in as a user.' });
    const actorId=actor.userId;
    const valid = ctx.validator.validate(request.body, INTAKE_SCHEMA + '#/$defs/request');
    if (!valid.valid) return reply.code(400).send({ error: 'INVALID_PRODUCT_SOURCE', message: JSON.stringify(valid.errors) });
    try {
      const taskService=request.body.task?new MaterialTaskService(ctx,agentTaskRoot(ctx),actor.userId):null;
      if(request.body.task){
        const state=await taskService!.runtime.get(request.body.task.conversationId);
        const task=state.tasks.find(task=>task.taskId===request.body.task!.taskId);
        if(task?.taskId!==state.activeTaskId||task?.currentActionId!==request.body.task.actionId)throw new Error('The material intake no longer belongs to the active task');
      }
      const run=async(stage?:(value:string)=>void,jobId?:string)=>{
        const perform=async()=>{
          const inference = ctx.appConfig?.ai ? resolveAiProfile(ctx.appConfig.ai)?.inference : undefined;
          if (!inference?.baseUrl) throw new Error('Configure AI inference before extracting a vendor product.');
          const previous: ProductSource[] = [];
          let previousFacts: ProductFact[] = [];
          let reviewedMappings: ProductReview['mappings'] | undefined;
          let vendorCandidate: Record<string, unknown> = {};
          if (request.body.task) {
            const state = await taskService!.runtime.get(request.body.task.conversationId);
            const action = state.tasks.find(task => task.taskId === request.body.task!.taskId)?.actions.find(action => action.actionId === request.body.task!.actionId);
            vendorCandidate = object(action?.workingValues.vendorCandidate);
            const heldId = action?.workingValues.extractionId;
            if (vendorCandidate.url === request.body.url && typeof heldId === 'string' && Array.isArray(action?.workingValues.mappings)) {
              const held = await ctx.store.get(heldId);
              const draft = (object(held?.payload).candidates as Array<{draft: StoredProductExtraction}> | undefined)?.[0]?.draft;
              if (held && draft?.actor === actorId && draft.productUrl === request.body.url && await ctx.authorizationService.canAccess(actorId, 'read', held)) {
                reviewedMappings = action.workingValues.mappings as ProductReview['mappings'];
                previousFacts = draft.candidate.facts;
              }
            }
          }
          if (request.body.priorExtractionId) {
            const record = await ctx.store.get(request.body.priorExtractionId);
            const draft = (object(record?.payload).candidates as Array<{ draft: StoredProductExtraction }> | undefined)?.[0]?.draft;
            if (!record || !draft || draft.actor !== actor.userId || draft.productUrl !== request.body.url || !await ctx.authorizationService.canAccess(actor.userId, 'read', record)) throw new Error('Previous extraction is unavailable for this product');
            if (!reviewedMappings) {
              previousFacts = draft.candidate.facts;
              reviewedMappings = draft.suggestedMappings;
            }
            for (const ref of draft.sources) {
              const source = await ctx.store.get(ref.id);
              if (!source || !await ctx.authorizationService.canAccess(actor.userId, 'read', source) || (object(object(source.payload).file).sha256 ?? null) !== ref.sha256) throw new Error('An earlier source changed or is unavailable');
              previous.push(sourceView(ref.id, object(source.payload), ref.documentKind ?? 'product_sheet'));
            }
          }
          const acquired = await acquireProductSources(ctx, actorId, request.body, previous, stage);
          const snippet = typeof request.body.snippet === 'string' ? request.body.snippet
            : vendorCandidate.url === request.body.url && typeof vendorCandidate.snippet === 'string' ? vendorCandidate.snippet : undefined;
          const selection = await captureProductSelection(ctx, actorId, {...request.body, ...(snippet !== undefined ? {snippet} : {})});
          acquired.sources = [...new Map([...acquired.sources, selection].map(source => [`${source.id}:${source.documentKind}`, source])).values()];
          stage?.('Extracting facts from '+acquired.sources.length+' sources');
          const extract = () => extractProductCandidate(ctx, actorId, request.body, acquired.sources, { client: createInferenceClient({ ...inference, streamMaxMs:inference.streamMaxMs??300_000 }), inference }, reviewedMappings ? { mappings: reviewedMappings, facts: previousFacts } : undefined);
          const extracted=jobId && ctx.scientificWorkspace
            ? await ctx.scientificWorkspace.jobs.diagnostics.run(actorId,jobId,1,acquired.sources.map(s=>s.id),extract)
            : await extract();
          // Labware owns its definition-backed save. Never stage a second,
          // material-backed product for the same catalog selection.
          if(request.body.labwareDraft)return {...extracted,requiresReview:true,warnings:acquired.warnings};
          stage?.('Checking the draft');
          const compiled = await new FormDraftService(ctx, actorId).compile({adapter:'vendor-product-ingestion',intent:{operation:'ingest-vendor-product',extractionId:extracted.extractionId,mappings:extracted.suggestedMappings,ontologyLinks:extracted.ontologyLinks}});
          if(request.body.task)await taskService!.linkReview(request.body.task.conversationId,request.body.task.taskId,request.body.task.actionId,compiled,{extractionId:extracted.extractionId,mappings:extracted.suggestedMappings,ontologyLinks:extracted.ontologyLinks,vendorCandidate:{...vendorCandidate,url:request.body.url,title:request.body.title,id:request.body.url,category:'catalog',source:'exa'},...(request.body.pastedSource||request.body.documentUrl||request.body.upload?{pastedSource:null,pastedDocumentKind:null}:{}),...(request.body.pastedSource?{paused:true}:{})});
          return { ...extracted, compiled, ...(compiled.result.intakeKind === 'material' ? {requiresReview:true} : {}), warnings: acquired.warnings };
        };
        return request.body.task?await taskService!.acquire(request.body.task.conversationId,request.body.task.taskId,request.body.task.actionId,!request.body.priorExtractionId&&!request.body.documentUrl&&!request.body.upload&&!request.body.pastedSource,perform):await perform();
      };
      if(request.headers.prefer==='respond-async'){
        const jobId=jobs.start(actorId,contentHash(request.body),run);
        return reply.code(202).send({jobId});
      }
      return await run();
    } catch (error) { return reply.code(422).send({ error: 'PRODUCT_INTAKE_FAILED', message: error instanceof Error ? error.message : 'Product intake failed' }); }
  });
  app.get<{ Params: { sourceId: string } }>('/vendor-product-intake/sources/:sourceId/content', async (request, reply) => {
    const actor = await ctx.localIdentityService.resolveRequestUser(request);
    if (!actor.userId) return reply.code(401).send({ error: 'UNAUTHENTICATED' });
    const source = await ctx.store.get(request.params.sourceId);
    if (!source || object(source.payload).kind !== 'vendor-pdf' || !await ctx.authorizationService.canAccess(actor.userId, 'read', source)) return reply.code(404).send({ error: 'SOURCE_UNAVAILABLE' });
    const payload = object(source.payload), refId = object(payload.dataReferenceRef).id;
    const ref = typeof refId === 'string' ? await ctx.store.get(refId) : null;
    if (!ref || object(ref.payload).kind !== 'data-reference' || !await ctx.authorizationService.canAccess(actor.userId, 'read', ref)) return reply.code(404).send({ error: 'FILE_UNAVAILABLE' });
    const pointer = object(ref.payload), file = object(payload.file);
    if (pointer.contentHash !== file.sha256) return reply.code(409).send({ error: 'SOURCE_CHANGED' });
    const stream = await ctx.storageService.getProvider(String(pointer.storageDeviceId)).read(String(pointer.path));
    reply.header('Content-Type', String(file.media_type));
    const fileName = String(file.file_name);
    const asciiName = fileName.replace(/[^\x20-\x7e]|["\\]/gu, '_');
    const encodedName = encodeURIComponent(fileName).replace(/['()*]/gu, character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
    reply.header('Content-Disposition', `attachment; filename="${asciiName}"; filename*=UTF-8''${encodedName}`);
    reply.header('Content-Security-Policy', 'sandbox');
    reply.header('X-Content-Type-Options', 'nosniff');
    return reply.send(stream);
  });
}
