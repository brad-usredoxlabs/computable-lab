// @vitest-environment node
import {afterEach,expect,it,vi} from 'vitest'
import {graphSearch,graphPlanSearch,createGraphCollection,createGraphSelection,graphAiContext,graphContext} from './graphSearchClient'
import * as graph from './graphSearchClient'
import {setCurrentUserId,setSessionToken} from './base'
afterEach(()=>{vi.unstubAllGlobals();setCurrentUserId(null);setSessionToken(null)})
it('authenticates every existing graph endpoint through the common browser request path',async()=>{
 setCurrentUserId('USR-GRAPH');setSessionToken('graph-session')
 const fetch=vi.fn().mockResolvedValue({ok:true,json:async()=>({})});vi.stubGlobal('fetch',fetch)
 await graphSearch({op:'find',type:'protocol'});await graphPlanSearch('Find protocols');await createGraphCollection(['PRT-SOURCE']);await createGraphSelection('collection:1',['PRT-SOURCE']);await graphAiContext('selection:1','Inspect');await graphContext('MAT-SOURCE')
 for(const [,init]of fetch.mock.calls){const headers=new Headers(init.headers);expect(headers.get('x-user-id')).toBe('USR-GRAPH');expect(headers.get('x-cl-session')).toBe('graph-session')}
})
it('uses shared version-2 contracts and preserves repairable query errors',async()=>{
 setCurrentUserId('USR-GRAPH')
 const fetch=vi.fn().mockResolvedValueOnce({ok:true,json:async()=>({queryVersions:[1,2],readOnly:true,catalog:{}})}).mockResolvedValueOnce({ok:false,status:400,json:async()=>({queryVersion:2,error:{code:'unbound-parameter',message:'Bind the parameter.',recovery:'repair-query'}})})
 vi.stubGlobal('fetch',fetch)
 expect(await (graph as any).graphQueryCapabilities()).toMatchObject({queryVersions:[1,2]})
 await expect((graph as any).graphQuery({queryVersion:2,op:'match',match:{nodes:[],edges:[]},return:[]})).rejects.toMatchObject({code:'unbound-parameter',details:{queryVersion:2,error:{recovery:'repair-query'}}})
})
