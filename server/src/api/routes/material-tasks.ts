import { matchingReview } from '../../agent-runtime/matchingReview.js'
import {registerChatCorpus} from '../../corpus/ChatCorpus.js';
import {readAgentTask} from '../../agent-runtime/TaskProjection.js';
import {resolveWorkflow} from "../../agent-runtime/WorkflowAdmission.js";
import {AgentTaskRuntime} from "../../agent-runtime/AgentTaskRuntime.js";
import {readJourneyView} from '../../journeys/JourneyViewService.js';
import {taskJourneyDefinition} from '../../journeys/TaskJourneyDefinition.js';
import {CompositionService} from '../../agent-runtime/CompositionService.js';
import type {CompositionProposer} from '../../agent-runtime/compositionTypes.js';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { AppContext } from '../../server.js';
import { AgentRuntimeError } from '../../agent-runtime/AgentTaskRuntime.js';
import { MaterialTaskService, type MaterialTaskCompile } from '../../agent-runtime/MaterialTaskService.js';
import { ChatTaskService } from '../../agent-runtime/ChatTaskService.js';
import type { ConversationBinding } from '../../agent-runtime/types.js';
import {InteractionController} from '../../agent-runtime/InteractionController.js';
import {openGcAnalysisWorkspace} from '../../agent-runtime/WorkspaceTaskEntry.js';
import {OperationConsentError} from '../../policy/OperationConsent.js';
import {RecordDecisionError} from '../../transactions/recordOperation.js';
import {withUserDecision} from '../../provenance/ActionContext.js';
import { PaperIntakeTaskService } from '../../agent-runtime/PaperIntakeTaskService.js';
import {object} from '../../revisions/RecordRevisionService.js';

import {draftRequest} from '../../agent-runtime/PiDraft.js';
export function registerMaterialTaskRoutes(app: FastifyInstance, ctx: AppContext, root: string, getCompile: () => MaterialTaskCompile | undefined, getProposer:()=>CompositionProposer|undefined=()=>undefined, getModel:()=>import('../../knowledge/InquiryRead.js').InquiryModel|undefined=()=>undefined) {
  registerChatCorpus(app,ctx,root,getModel)
  app.post('/agent/pi-draft', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const { userId } = await ctx.localIdentityService.resolveRequestUser(request, {
      requireSessionIdentity: true,
    });
    if (!userId) return reply.code(401).send({ error: 'Sign in to inspect working drafts.' });
    const parsed = draftRequest.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid draft selector.' });
    try {
      return await new InteractionController(ctx, root, userId, getCompile()).piDraft(parsed.data);
    } catch (error) {
      if (error instanceof AgentRuntimeError || error instanceof OperationConsentError)
        return reply.code(error.status).send({ message: error.message });
      return reply.code(409).send({ error: 'Draft unavailable. Refresh before retrying.' });
    }
  });
  app.get('/agent/paper-drafts',async(request,reply)=>{
    reply.header('Cache-Control','no-store');
    const {userId}=await ctx.localIdentityService.resolveRequestUser(request,{requireExplicitIdentity:true});
    if(!userId)return reply.code(401).send({error:'Select or sign in as a lab user to open paper drafts.'});
    return new PaperIntakeTaskService(ctx,root,userId).openDrafts();
  });
  const interaction=async(request:FastifyRequest,reply:FastifyReply,work:(controller:InteractionController)=>Promise<unknown>)=>{
    try{const actor=await ctx.localIdentityService.resolveRequestUser(request);if(!actor.userId)throw new AgentRuntimeError('Select or sign in as a lab user.',401);const perform=()=>work(new InteractionController(ctx,root,actor.userId!,getCompile())),review=object(object(request.body).review);return request.method==='POST'&&request.routeOptions.url?.endsWith('/:id/save')?await withUserDecision(actor.userId,review,perform):await perform()}
    catch(error){const typed=error instanceof AgentRuntimeError||error instanceof OperationConsentError||error instanceof RecordDecisionError;return reply.code(typed?error.status:409).send({error:'AGENT_INTERACTION',message:(error as Error).message,...(error instanceof AgentRuntimeError&&'decision' in error?{decision:error.decision}:{})})}
  };
  app.post<{Params:{id:string}}>('/agent/plans/:id',async(request,reply)=>{
    try {
      const {userId}=await ctx.localIdentityService.resolveRequestUser(request);
      if(!userId)throw new AgentRuntimeError('Select or sign in as a lab user.',401);
      await new AgentTaskRuntime(ctx,root,userId).updatePlan(request.params.id,object(request.body));
      return await readAgentTask(ctx,root,userId,request.params.id);
    } catch(error) {
      return reply.code(error instanceof AgentRuntimeError?error.status:409).send({error:'AGENT_PLAN',message:(error as Error).message});
    }
  });
  for(const operation of ['compile','start','reject','defer'] as const)app.post<{Params:{id:string}}>(`/agent/compositions/:id/${operation}`,async(request,reply)=>{
    try{const actor=await ctx.localIdentityService.resolveRequestUser(request);if(!actor.userId)throw new AgentRuntimeError('Select or sign in as a lab user.',401);return await new CompositionService(ctx,root,actor.userId,getCompile(),getProposer())[operation](request.params.id,request.body);}
    catch(error){return reply.code(error instanceof AgentRuntimeError?error.status:409).send({error:'AGENT_COMPOSITION',message:(error as Error).message});}
  });
  app.get<{Params:{component:string};Querystring:{conversationId?:string;actionId?:string}}>('/agent/workflows/:component',async(request,reply)=>{
    reply.header('Cache-Control','no-store');
    try{
      const actor=await ctx.localIdentityService.resolveRequestUser(request);if(!actor.userId)throw new AgentRuntimeError('Select or sign in as a lab user.',401);
      if(!ctx.validator.validate(request.query,'https://computable-lab.com/schema/computable-lab/workflow/workflow-admission.schema.yaml#/$defs/query').valid)throw new AgentRuntimeError('Invalid retained workflow selector.',400);
      const {conversationId,actionId}=request.query;let action;
      if(conversationId){const state=await new AgentTaskRuntime(ctx,root,actor.userId).get(conversationId);action=state.tasks.flatMap(t=>t.actions).find(a=>a.actionId===actionId&&a.adapterId===request.params.component);if(!action)throw new AgentRuntimeError('The retained workflow is unavailable.',404);}
      else if(actionId)throw new AgentRuntimeError('Choose the original workflow conversation.',400);
      return {workflow:resolveWorkflow(ctx,request.params.component,action)??null};
    }catch(error){return reply.code(error instanceof AgentRuntimeError?error.status:409).send({error:'WORKFLOW_UNAVAILABLE',message:(error as Error).message});}
  });
  app.post('/agent/interactions/start',async(request,reply)=>interaction(request,reply,controller=>controller.start(request.body)));
  app.get<{Params:{id:string}}>('/agent/interactions/:id/continuation',async(request,reply)=>{reply.header('Cache-Control','no-store');return interaction(request,reply,controller=>controller.componentContext(request.params.id,request.query))});
  app.post<{Params:{id:string}}>('/agent/interactions/:id/transition',async(request,reply)=>interaction(request,reply,controller=>controller.transition(request.params.id,request.body)));
  app.post<{Params:{id:string}}>('/agent/interactions/:id/resume',async(request,reply)=>interaction(request,reply,controller=>controller.resumeComponent(request.params.id,request.body)));
  app.post<{Params:{id:string}}>('/agent/interactions/:id/compile',async(request,reply)=>interaction(request,reply,controller=>controller.dispatch(request.params.id,'compileReview',request.body)));
  app.get<{Params:{id:string}}>('/agent/interactions/:id/review',async(request,reply)=>interaction(request,reply,controller=>controller.dispatch(request.params.id,'review')));
  app.post<{Params:{runId:string}}>('/runs/:runId/gc-analysis/open',async(request,reply)=>{try{const actor=await ctx.localIdentityService.resolveRequestUser(request);if(!actor.userId)throw new AgentRuntimeError('Select or sign in as a lab user.',401);return await openGcAnalysisWorkspace(ctx,root,actor.userId,request.params.runId,request.body)}catch(error){return reply.code(error instanceof AgentRuntimeError?error.status:409).send({error:'GC_ANALYSIS_ENTRY',message:(error as Error).message})}});
  app.post<{Params:{runId:string}}>('/runs/:runId/gc-review/open',async(request,reply)=>{try{const actor=await ctx.localIdentityService.resolveRequestUser(request);if(!actor.userId)throw new AgentRuntimeError('Select or sign in as a lab user.',401);return await openGcAnalysisWorkspace(ctx,root,actor.userId,request.params.runId,request.body,'gc-review')}catch(error){return reply.code(error instanceof AgentRuntimeError?error.status:409).send({error:'GC_REVIEW_ENTRY',message:(error as Error).message})}});
  app.get<{Params:{id:string}}>('/agent/interactions/:id/working-analysis/evidence',async(request,reply)=>{reply.header('Cache-Control','no-store');return interaction(request,reply,controller=>controller.dispatch(request.params.id,'workingEvidence',request.query))});
  app.get<{Params:{id:string}}>('/agent/interactions/:id/working-analysis',async(request,reply)=>{reply.header('Cache-Control','no-store');return interaction(request,reply,controller=>controller.dispatch(request.params.id,'workingAnalysis'))});
  app.post<{Params:{id:string}}>('/agent/interactions/:id/operations',async(request,reply)=>interaction(request,reply,controller=>controller.dispatch(request.params.id,'performOperation',request.body)));
  for(const operation of ['update','select','save','advance','dependency','compileReview','reject','revise'] as const)app.post<{Params:{id:string}}>(`/agent/interactions/:id/${operation}`,async(request,reply)=>interaction(request,reply,controller=>controller.dispatch(request.params.id,operation,request.body)));
  const run = async (request: FastifyRequest, reply: FastifyReply, action: (service: MaterialTaskService) => Promise<unknown>) => {
    try {
      const actor = await ctx.localIdentityService.resolveRequestUser(request);
      if (!actor.userId) throw new AgentRuntimeError('Select or sign in as a lab user.', 401);
      return await action(new MaterialTaskService(ctx, root, actor.userId, getCompile()));
    } catch (error) {
      const status = error instanceof AgentRuntimeError ? error.status : 409;
      return reply.code(status).send({ error: 'MATERIAL_TASK', message: (error as Error).message });
    }
  };
  app.post('/agent/material-tasks/start', async (request, reply) => run(request, reply, service => service.start(request.body)));
  app.get<{Params:{id:string;requestId:string}}>('/agent/chat-tasks/:id/pending-review/:requestId', async (request,reply) => {
    reply.header('Cache-Control','no-store')
    const {userId}=await ctx.localIdentityService.resolveRequestUser(request)
    if (!userId) return reply.code(401).send({error:'Select a lab user.'})
    const runtime=new AgentTaskRuntime(ctx,root,userId)
    const current=await runtime.get(request.params.id)
    const {binding}=current
    if (!binding.scope || !['browser','event-editor'].includes(binding.endpoint)) return null
    const other=await runtime.findByBinding({...binding,endpoint:binding.endpoint==='browser'?'event-editor':'browser'})
    if (!other || !matchingReview(current,other,request.params.requestId)) return null
    const view=await readAgentTask(ctx,root,userId,other.conversationId)
    const match=matchingReview(current,view.state,request.params.requestId)
    return match ? {route:view.projection.route,title:match.title} : null
  })
  app.post<{Body:{binding:ConversationBinding}}>('/agent/chat-tasks/attach', async (request,reply) => {
    try{
      const actor=await ctx.localIdentityService.resolveRequestUser(request);
      if(!actor.userId)throw new AgentRuntimeError('Select or sign in as a lab user.',401);
      return {view:await new ChatTaskService(ctx,root).attach(actor.userId,request.body?.binding)};
    }catch(error){return reply.code(error instanceof AgentRuntimeError?error.status:409).send({error:'CHAT_TASK',message:(error as Error).message})}
  });
  app.get<{Params:{id:string}}>('/agent/material-tasks/:id', async (request, reply) => interaction(request, reply, controller => controller.get(request.params.id)));
  app.get<{Params:{id:string}}>('/agent/chat-tasks/:id', async (request, reply) => interaction(request, reply, async controller => {
    const view=await controller.get(request.params.id),task=view.state.tasks.find(t=>t.taskId===view.projection.taskId);
    if(!(request.query as {journey?:string}).journey)return view;
    const actor=await ctx.localIdentityService.resolveRequestUser(request);
    const definition=task&&taskJourneyDefinition(task);
    if(task&&definition)return {...view,projection:{...view.projection,journey:await readJourneyView(ctx,root,actor.userId!,definition,{conversationId:request.params.id,taskId:task.taskId})}};
    return view;
  }));
  app.get<{Params:{id:string}}>('/agent/material-tasks/:id/review', async (request, reply) => run(request, reply, service => service.review(request.params.id)));
  for (const action of ['update','select','save','advance'] as const) {
    app.post<{Params:{id:string}}>(`/agent/material-tasks/:id/${action}`, async (request, reply) => interaction(request, reply, controller => controller.dispatch(request.params.id,action,request.body)));
  }
  app.post<{Params:{id:string}}>('/agent/material-tasks/:id/settle',async(request,reply)=>run(request,reply,service=>service.settle(request.params.id,request.body)));
}
