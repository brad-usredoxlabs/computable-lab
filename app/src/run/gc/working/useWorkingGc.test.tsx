import {act,cleanup,renderHook,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {useWorkingGc} from './useWorkingGc';
const mock=vi.hoisted(()=>({task:null as any,working:vi.fn(),evidence:vi.fn()}));
vi.mock('../../../agent/AgentTaskProvider',()=>({useAgentTask:()=>mock.task}));
vi.mock('../../../shared/api/agentTaskClient',()=>({agentTaskApi:{workingAnalysis:mock.working,workingEvidence:mock.evidence}}));
afterEach(()=>{cleanup();vi.resetAllMocks()});
it('retains a protected-operation reason when a slower successful evidence read completes',async()=>{
 const action={actionId:'working',adapterId:'gc-analysis',input:{runId:'RUN-view'}};
 mock.task={interaction:{conversationId:'CNV-view',actionId:action.actionId},view:{state:{activeTaskId:'task',tasks:[{taskId:'task',currentActionId:action.actionId,actions:[action]}]}},performOperation:vi.fn().mockRejectedValue(new Error('Validated procedure requires pre-run review.'))};
 mock.working.mockResolvedValue({id:'WKA-view',version:1,checkpoint:1,configuration:{standardRef:{id:'standard'},samples:[]},selectedResults:{},jobs:{}});
 let finish!:(value:any)=>void;mock.evidence.mockImplementation(()=>new Promise(resolve=>{finish=resolve}));
 const {result}=renderHook(()=>useWorkingGc('RUN-view'));await waitFor(()=>expect(mock.evidence).toHaveBeenCalledTimes(1));
 await act(async()=>result.current.run());expect(result.current.error).toBe('Validated procedure requires pre-run review.');
 await act(async()=>finish({version:1,checkpoint:1,matrix:{columns:[],rows:[]}}));
 expect(result.current.evidence).toBeTruthy();expect(result.current.error).toBe('Validated procedure requires pre-run review.');
});
