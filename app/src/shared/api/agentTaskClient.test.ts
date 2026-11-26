import {afterEach,expect,it,vi} from 'vitest'
import {request} from './client'
import {agentTaskApi} from './agentTaskClient'
vi.mock('./client',()=>({request:vi.fn(async()=>({}))}))
afterEach(()=>{vi.clearAllMocks()})
it('retains keepalive for small metadata and sends large UTF-8 sequence inputs through an awaited foreground request',async()=>{
 const body={taskId:'TASK',actionId:'ACTION',expectedRevision:1,workingValues:{fields:{importText:'>A\nACGT'}}};await agentTaskApi.update('CNV',body);expect(request).toHaveBeenLastCalledWith('/agent/interactions/CNV/update',expect.objectContaining({keepalive:true,body:JSON.stringify(body)}));
 const large={...body,workingValues:{fields:{importText:'>supplied\n'+'A'.repeat(70000)}}};await agentTaskApi.update('CNV',large);expect(request).toHaveBeenLastCalledWith('/agent/interactions/CNV/update',expect.objectContaining({keepalive:false,body:JSON.stringify(large)}));
 const unicode={...body,workingValues:{fields:{label:'λ'.repeat(32000)}}};await agentTaskApi.update('CNV',unicode);expect(request).toHaveBeenLastCalledWith('/agent/interactions/CNV/update',expect.objectContaining({keepalive:false,body:JSON.stringify(unicode)}));
});
