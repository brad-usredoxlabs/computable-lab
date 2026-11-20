import {join} from 'node:path';
import type {AppContext} from '../server.js';
import {object} from '../revisions/RecordRevisionService.js';
import {AgentTaskRuntime,AgentRuntimeError} from './AgentTaskRuntime.js';
import {loadInteractionAdapters} from './InteractionAdapters.js';
import {InteractionController} from './InteractionController.js';
import {loadWorkstateTabKindMapping} from '../drafts/workstateCompile.js';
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
/** Only an accepted native review can establish a declared workspace interaction. */
export async function acceptedWorkspaceTask(ctx:AppContext,actor:string,draft:{id:string;revision:number;input:{adapter:string;taskOwner?:{conversationId:string;taskId:string}};compiled:{reviewHash:string;result:Record<string,unknown>}}){
 if(!draft.input.taskOwner)return;
 const registry=await loadInteractionAdapters(ctx),entry=Object.entries(registry.adapters).find(([,spec])=>spec.implemented&&spec.discovery?.workspaceEntry?.reviewAdapter===draft.input.adapter&&acceptedActiveTab(draft.compiled.result,spec.discovery.workspaceEntry,spec.surface));
 if(!entry)return;
 return new InteractionController(ctx,taskRoot(ctx),actor).nativeStart({adapterId:entry[0],input:{taskOwner:draft.input.taskOwner,review:{draftId:draft.id,revision:draft.revision,reviewHash:draft.compiled.reviewHash}}});
}
