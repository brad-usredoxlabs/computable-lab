import {resolveWorkflow} from "./WorkflowAdmission.js";
import {join} from 'node:path';
import type {AppContext} from '../server.js';
import {object,contentHash,token} from '../revisions/RecordRevisionService.js';
import {AgentTaskRuntime,AgentRuntimeError} from './AgentTaskRuntime.js';
import {projectAgentTask} from './TaskProjection.js';
import {interactionAdapter,loadInteractionAdapters} from './InteractionAdapters.js';
import {InteractionController} from './InteractionController.js';
import {loadWorkstateTabKindMapping,compileWorkstateIntent,workstateDepsFromContext} from '../drafts/workstateCompile.js';
import {loadDefaultSurfacesRegistry} from '../surfaces/surfaces.js';
import {resolveOperationConsent} from './OperationConsent.js';
import type {ComponentContract} from './InteractionAdapters.js';
export const taskRoot=(ctx:AppContext)=>process.env.AI_THREADS_ROOT||join(ctx.workspaceRoot,'var/ai-threads');
export function acceptedActiveTab(result:Record<string,unknown>,entry:NonNullable<ComponentContract['workspaceEntry']>,surface:string){
 const session=object(result.sessionDocument),mapping=Object.values(loadWorkstateTabKindMapping(surface)),tabs=(Array.isArray(session.tabs)?session.tabs:[]).map(object);
 // Same last-tab fallback as the native sessionDocumentToState projection.
 return (session.activeTabId?tabs:tabs.slice(-1)).find(tab=>tab.kind===entry.tabKind&&mapping.some(map=>map.tabKind===tab.kind&&(!session.activeTabId||session.activeTabId===`${map.idPrefix}:${tab[entry.scopeField]}`)));
}
export async function validateTaskOwner(ctx:AppContext,actor:string,raw:unknown){
 const owner=raw as {conversationId:string;taskId:string},state=await new AgentTaskRuntime(ctx,taskRoot(ctx),actor).get(owner.conversationId);
 if(state.activeTaskId!==owner.taskId)throw new AgentRuntimeError('The original conversation task changed. Review this request again.');
 return state;
}
/** Compile presentation without a draft or inference. Scientific bindings retain
 * their existing review path; this grants no write or execution authority. */
export async function projectWorkspaceTask(ctx:AppContext,root:string,actor:string,owner:{conversationId:string;taskId:string},raw:unknown,expectedActionId?:string){
 const intent=object(raw),tabs=Array.isArray(intent.tabs)?intent.tabs.map(object):[];
 if(intent.protocolHandoff||tabs.some(tab=>tab.protocol))return null;
 const state=await new AgentTaskRuntime(ctx,root,actor).get(owner.conversationId),task=state.tasks.find(t=>t.taskId===owner.taskId);
 if(state.activeTaskId!==owner.taskId||!task||task.currentActionId!==expectedActionId)throw new AgentRuntimeError('The working surface changed while this workspace was prepared.',409);
 const consent=await resolveOperationConsent(ctx,{component:'workstate',operation:'compose-workstate'},{actor,scope:{organizationId:ctx.appConfig?.lab?.policyBundleId??'POL-SANDBOX'},trigger:'user-request'});
 if(!consent.automaticPathEligible)throw new AgentRuntimeError('Workspace presentation is not admitted by the active policy.',403);
 const compiled=await compileWorkstateIntent({...intent,operation:'compose-workstate'},workstateDepsFromContext(ctx,undefined,{readActor:actor}));
 if(!compiled.ok)throw new AgentRuntimeError(compiled.diagnostics.map(d=>d.path+': '+d.message).join('; '),422);
 if(compiled.result.protocolSelection)throw new AgentRuntimeError('A scientific protocol binding requires its native review.',409);
 const document=compiled.result.sessionDocument,sources=[];
 for(const tab of document.tabs)for(const map of Object.values(loadWorkstateTabKindMapping()))if(map.tabKind===tab.kind&&typeof tab[map.idField]==='string'){
  const source=await ctx.store.get(String(tab[map.idField]));if(!source||!await ctx.authorizationService.canAccess(actor,'read',source))throw new AgentRuntimeError('Workspace source access denied.',403);
  sources.push({recordId:source.recordId,revision:token(source)!});
 }
 const candidates=tabs.flatMap(tab=>Object.values(loadWorkstateTabKindMapping(String(tab.surface))).flatMap(map=>document.tabs.filter(t=>t.kind===map.tabKind&&(!document.activeTabId?t===document.tabs.at(-1):document.activeTabId===`${map.idPrefix}:${t[map.idField]}`)).map(projected=>({surfaceId:String(tab.surface),input:projected}))));
 const index=object(intent.activeTab).index,preferred=typeof index==='number'?tabs[index]:undefined;
 const active=candidates.find(c=>c.surfaceId===preferred?.surface)??candidates.at(-1);
 if(!active||!loadDefaultSurfacesRegistry(ctx.schemaDir).get(active.surfaceId))throw new AgentRuntimeError('The requested workspace has no registered destination.',422);
 const component=Object.entries((await loadInteractionAdapters(ctx)).adapters).find(([,spec])=>spec.implemented&&spec.surface===active.surfaceId&&spec.discovery?.workspaceEntry?.admission==='projection');
 if(component&&resolveWorkflow(ctx,component[0])?.presentation==='evidence-first'){const entry=component[1].discovery!.workspaceEntry!;await new InteractionController(ctx,root,actor).nativeStart({adapterId:component[0],input:{taskOwner:owner,[entry.scopeField]:active.input[entry.scopeField]}});}
 return {sessionDocument:document,surfaceId:active.surfaceId,input:active.input,sources,key:contentHash([owner,document,active])};
}
/** Compatibility for scientific workspace drafts already using native Save. */
export async function acceptedWorkspaceTask(ctx:AppContext,actor:string,draft:{id:string;revision:number;input:{adapter:string;taskOwner?:{conversationId:string;taskId:string}};compiled:{reviewHash:string;result:Record<string,unknown>}}){
 if(!draft.input.taskOwner)return;
 const registry=await loadInteractionAdapters(ctx),entry=Object.entries(registry.adapters).find(([,spec])=>spec.implemented&&spec.discovery?.workspaceEntry?.reviewAdapter===draft.input.adapter&&acceptedActiveTab(draft.compiled.result,spec.discovery.workspaceEntry,spec.surface));
 if(!entry)return;
 return new InteractionController(ctx,taskRoot(ctx),actor).nativeStart({adapterId:entry[0],input:{taskOwner:draft.input.taskOwner,review:{draftId:draft.id,revision:draft.revision,reviewHash:draft.compiled.reviewHash}}});
}

/** A manual Analyze gesture can open its native owner without an AI turn or a
 * workspace card. Existing conversation ownership and retained edits survive. */
export async function openGcAnalysisWorkspace(ctx:AppContext,root:string,actor:string,runId:string,raw:unknown,component:'gc-analysis'|'gc-review'='gc-analysis'){
 const input=object(raw);
 const from = input.fromActionId;
 if (from !== undefined && (component !== 'gc-analysis' || typeof from !== 'string' || !from || !input.conversationId)) throw new AgentRuntimeError('A retained analysis and its conversation are required.',400);
 if(Object.keys(input).some(k=>k!=='conversationId'&&k!=='fromActionId')||input.conversationId!==undefined&&typeof input.conversationId!=='string')throw new AgentRuntimeError('Invalid GC analysis entry.',400);
 const run=await ctx.store.get(runId);
 if(!run||object(run.payload).kind!=='run'||!await ctx.authorizationService.canAccess(actor,'read',run))throw new AgentRuntimeError('This run is unavailable.',403);
 const runtime=new AgentTaskRuntime(ctx,root,actor);
 let state=typeof input.conversationId==='string'?await runtime.get(input.conversationId):await runtime.attach({binding:{endpoint:'event-editor',scope:runId,threadId:component+'-'+contentHash([actor,runId]).slice(0,20)}});
 if (typeof from === 'string') {
  const task = state.tasks.find(t => t.taskId === state.activeTaskId);
  const current = task?.actions.find(a => a.actionId === task.currentActionId);
  if (!task || current?.adapterId !== component || current.input.runId !== runId) throw new AgentRuntimeError('This analysis is no longer current.',409);
  const workflow = resolveWorkflow(ctx, component);
  const actionId = 'workspace-' + contentHash([task.taskId, component, runId, from, 'compare-samples']).slice(0,32);
  if (current.actionId === actionId && current.workspaceSourceActionId === from) return projectAgentTask(ctx,state);
  if (current.actionId !== from || current.status !== 'pending' || current.review || current.workingValues.nativeReview || current.workingValues.pendingCompile) throw new AgentRuntimeError('Finish the current GC review before continuing the comparison.',409);
  if (resolveWorkflow(ctx,component,current)?.presentation !== 'legacy' || workflow?.presentation !== 'evidence-first') throw new AgentRuntimeError('The visual comparison is unavailable for this workflow.',409);
  const spec = await interactionAdapter(ctx,component);
  const next = await runtime.openWorkspace(state.conversationId,{taskId:task.taskId,expectedRevision:state.revision,actionId,capabilityId:spec.capability,surfaceId:spec.surface,input:{runId,entryKind:'presentation'}});
  return projectAgentTask(ctx,next);
 }
 if(!state.activeTaskId)state=(await runtime.command(state.conversationId,{commandId:'open-'+contentHash([runId,state.revision]),expectedRevision:state.revision,command:{type:'start-task',requestId:component+'-'+contentHash([runId,state.revision]),prompt:component==='gc-review'?'Review GC standard':'Compare GC samples',context:{originRoute:'/runs/'+encodeURIComponent(runId),surface:'analysis',editorContext:{runId}}}})).state;
 return new InteractionController(ctx,root,actor).nativeStart({adapterId:component,input:{taskOwner:{conversationId:state.conversationId,taskId:state.activeTaskId},runId}});
}
