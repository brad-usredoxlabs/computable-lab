import { liveModelSink } from '../handlers/liveModelSink.js';
import { withInferenceDiagnostics } from '../../ai/inferenceDiagnostics.js';
import { formulaBrief, proposeFormula } from '../../knowledge/FormulaProposal.js';
import {FormulaRecords} from '../../knowledge/FormulaRecords.js';
import {calculateRequest,publishRequest,definition,validateFormula,quantity} from '../../knowledge/Formula.js';
import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AppContext } from '../../server.js';
import {
  RunKnowledge,
  predictionRequest,
  resultRequest,
  runKnowledgeView,
} from '../../knowledge/RunKnowledge.js';
import { KnowledgeDataset, datasetRequest } from '../../analysis/KnowledgeDataset.js';
import { SourceUnavailable } from '../../retrieval/types.js';
import { object } from '../../revisions/RecordRevisionService.js';

export function registerKnowledgeLoop(app: FastifyInstance, ctx: AppContext) {
  app.register(
    async (routes) => {
      const actors = new WeakMap<FastifyRequest, string>();
      const actor = (req: FastifyRequest) => actors.get(req)!;
      routes.addHook('onRequest', async (req, reply) => {
        reply.header('Cache-Control', 'private, no-store');
        const user = await ctx.localIdentityService.resolveRequestUser(req, {
          requireExplicitIdentity: true,
        });
        if (!user?.userId) return reply.code(401).send({ error: 'Choose a lab user.' });
        actors.set(req, user.userId);
      });
      routes.setErrorHandler((err, req, reply) => {
        const e = err as Error & { status?: number; statusCode?: number };
        const code = err instanceof z.ZodError ? 400 : (e.status ?? e.statusCode ?? 500);
        if (code >= 500) req.log.error(err);
        return reply.code(code).send({
          error:
            code === 404
              ? 'Knowledge source unavailable.'
              : code >= 500
                ? 'Knowledge operation unavailable.'
                : e.message,
        });
      });
      routes.get<{ Params: { id: string }; Querystring: { mechanism?: string } }>('/runs/:id', (req) =>
        runKnowledgeView(ctx, actor(req), req.params.id, req.query.mechanism),
      );
      routes.get<{ Params: { id: string } }>('/mechanisms/:id', (req) =>
        runKnowledgeView(ctx, actor(req), undefined, req.params.id),
      );
      routes.get<{ Params: { run: string } }>('/formulas/:run', (req) => {
        const { unit } = z.object({unit: z.string().max(40).optional()}).parse(req.query);
        return new FormulaRecords(ctx,actor(req)).list(req.params.run,unit);
      });
      routes.get<{Params:{run:string}}>('/formulas/:run/capabilities',async req=>{
        const {discoverFormulaCapabilities}=await import('../../knowledge/FormulaCatalog.js');
        return discoverFormulaCapabilities(ctx,actor(req),req.params.run,'');
      });
      routes.post('/formulas/validate', req=>{
        const {formula,unit}=z.object({formula:definition,unit:formulaBrief.shape.unit}).strict().parse(req.body);
        validateFormula(formula);
        if(unit)quantity({value:1,unit:formula.output.unit},unit);
        return {valid:true,output:formula.output};
      });
      routes.post('/formulas/bindings', req => new FormulaRecords(ctx,actor(req)).bindings(
        calculateRequest.pick({run:true,formula:true,step:true}).parse(req.body)));
      routes.post('/formulas/draft', async (req, reply) => {
        const input = z.union([formulaBrief.extend({run:calculateRequest.shape.run.optional()}), calculateRequest.pick({run:true,target:true,step:true})
          .required({step:true}).partial({target:true}).extend({unit:formulaBrief.shape.unit})]).parse(req.body);
        const ai = ctx.formulaModel?.();
        if (!ai) return reply.code(503).send({error:'Formula drafting is unavailable.'});
        const draft = async (brief: Parameters<typeof proposeFormula>[1]) => {
          if (req.headers.accept !== 'text/event-stream' || req.headers['x-cl-live-model'] !== '1')
            return proposeFormula(ai, brief);
          reply.hijack();
          for (const [key, value] of Object.entries(reply.getHeaders())) {
            if (value !== undefined) reply.raw.setHeader(key, value);
          }
          reply.raw.writeHead(200, { 'Content-Type': 'text/event-stream',
            'Cache-Control': 'private, no-store', 'X-Accel-Buffering': 'no' });
          const controller = new AbortController();
          reply.raw.once('close', () => controller.abort());
          try {
            const result = await withInferenceDiagnostics(liveModelSink(req, reply, actor(req)), 'Formula editor',
              () => proposeFormula(ai, brief, controller.signal));
            reply.raw.end('data: ' + JSON.stringify({type:'done', result}) + '\n\n');
          } catch {
            if (!reply.raw.destroyed) reply.raw.end('data: {"type":"error","message":"Formula drafting failed."}\n\n');
          }
          return reply;
        };
        const {discoverFormulaCapabilities} = await import('../../knowledge/FormulaCatalog.js');
        const capabilities = async (description:string) => input.run
          ? discoverFormulaCapabilities(ctx,actor(req),input.run,description) : {};
        if ('description' in input) return draft({description:input.description,...(input.unit?{unit:input.unit}:{}),...await capabilities(input.description)});
        const { pinnedFormulaSource } = await import('../../ai/protocolEquipment.js');
        const { run, step, target, unit } = input;
        const description = await pinnedFormulaSource(ctx, actor(req), run, step);
        if (!description) return reply.code(422).send({error:'The pinned step text is unavailable. Describe the calculation instead.'});
        return draft({ ...await capabilities(description.slice(0,3000)), description:description.slice(0,3000), ...(target ? {target} : {}), ...(unit ? {unit} : {}),
          citation:[step.protocolId,step.revisionId,step.stepId].join(' · ') });
      });
      routes.post('/formulas',req=>new FormulaRecords(ctx,actor(req)).publish(publishRequest.parse(req.body)));
      routes.post('/calculations',req=>new FormulaRecords(ctx,actor(req)).calculate(calculateRequest.parse(req.body)));
      routes.get('/options', async (req) => {
        const view = await ctx.sourceReads?.view({ userId: actor(req) });
        if (!view) throw new SourceUnavailable();
        const kinds = [
          'mechanism-model',
          'assertion',
          'source-experiment',
          'measurement-definition',
          'paper-observation',
          'analysis-output-artifact',
        ];
        const choices = [];
        const entries = [...view.entries.values()].filter(
          (e) =>
            kinds.includes(e.kind ?? '') &&
            view.ids.has(e.recordId) &&
            (e.kind !== 'analysis-output-artifact' || e.knowledgeSources?.length),
        );
        for (const r of await view.records(entries.map((e) => e.recordId))) {
          const entry = view.entries.get(r.recordId)!,
            p = object(r.payload);
          if (entry.kind === 'analysis-output-artifact' && !p.datasetDefinition) continue;
          const measure =
            entry.kind === 'paper-observation'
              ? view.entries.get(String(object(p.measurement).id))
              : undefined;
          choices.push({
            id: entry.recordId,
            kind: entry.kind,
            label: String(
              p.title ?? p.statement ?? (measure?.title ? measure.title + ' · ' + p.origin : entry.recordId),
            ),
            ...(entry.kind === 'mechanism-model'
              ? { edges: (p.edges as { id: string }[]).map((e) => e.id) }
              : {}),
          });
        }
        return choices;
      });
      routes.post('/predictions', (req) =>
        new RunKnowledge(ctx, actor(req)).freeze(predictionRequest.parse(req.body)),
      );
      routes.post('/results', (req) =>
        new RunKnowledge(ctx, actor(req)).recordResult(resultRequest.parse(req.body)),
      );
      routes.post('/datasets', (req) =>
        new KnowledgeDataset(ctx, actor(req)).build(datasetRequest.parse(req.body)),
      );
      routes.get<{ Params: { id: string } }>('/datasets/:id', (req) =>
        new KnowledgeDataset(ctx, actor(req)).load(req.params.id),
      );
      routes.post<{ Params: { id: string } }>('/datasets/:id/export', async (req, reply) => {
        const { requestId } = z
          .object({ requestId: z.string().min(1).max(128) })
          .strict()
          .parse(req.body);
        const result = await new KnowledgeDataset(ctx, actor(req)).export(req.params.id, requestId);
        return reply
          .header('Content-Disposition', 'attachment; filename="knowledge-dataset.json"')
          .header('X-Export-Receipt', result.receipt.id)
          .type('application/json')
          .send(result.bytes);
      });
    },
    { prefix: '/knowledge' },
  );
}
