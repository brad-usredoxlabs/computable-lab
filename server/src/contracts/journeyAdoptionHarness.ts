import {expect} from 'vitest';
import type {AppContext} from '../server.js';
import type {projectAgentTask} from '../agent-runtime/TaskProjection.js';
import {readJourneyView} from '../journeys/JourneyViewService.js';
import {contentHash} from '../revisions/RecordRevisionService.js';
import {AgentTaskRuntime} from '../agent-runtime/AgentTaskRuntime.js';

/** Called after actual native acceptance in each family's own conformance fixture. */
export async function expectControllerJourney(ctx:AppContext,root:string,actor:string,view:ReturnType<typeof projectAgentTask>,adapter:string){
 expect(view.projection.journeyDefinition).toBe('controller');
 const runtime=new AgentTaskRuntime(ctx,root,actor),state=await runtime.get(view.state.conversationId),science=contentHash(await ctx.store.list({}));
 const result=await readJourneyView(ctx,root,actor,'controller',{conversationId:view.state.conversationId,taskId:view.projection.taskId});
 const task=view.state.tasks.find(item=>item.taskId===view.projection.taskId)!;
 const accepted=task.actions.filter(action=>action.adapterId===adapter&&['consumed','result-ready'].includes(action.status));
 expect(accepted.length).toBeGreaterThan(0);
 for(const action of accepted){
  const step=result.lanes.flatMap(lane=>lane.steps).find(item=>item.id==='action:'+action.actionId)!;
  expect(step).toMatchObject({completion:'saved',freshness:'current',pendingChanges:null,board:adapter,canOpen:false});
  expect(step.sources.map(source=>source.recordId).sort()).toEqual(Object.values(action.boundResult!.references).map(ref=>ref.recordId).sort());
 }
 expect(contentHash(await ctx.store.list({}))).toBe(science);
 expect(await runtime.get(view.state.conversationId)).toEqual(state);
 return result;
}
