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
it('sends a question once with identity and timezone and preserves non-ready outcomes',async()=>{
 setCurrentUserId('USR-QUESTION');setSessionToken('question-session')
 const value={queryVersion:2,status:'clarification',planningId:'ACT-QUESTION',resolutions:[],reason:'identity',message:'Which protocol?',choices:[]}
 const fetch=vi.fn().mockResolvedValue({ok:true,json:async()=>value});vi.stubGlobal('fetch',fetch)
 expect(await graph.planGraphQuestion({queryVersion:2,text:'Find analyses using protocol "Preparation"',timeZone:'America/New_York'})).toEqual(value)
 expect(fetch).toHaveBeenCalledTimes(1);const [url,init]=fetch.mock.calls[0];expect(url).toMatch(/\/search\/graph\/plan$/);expect(JSON.parse(init.body)).toMatchObject({queryVersion:2,timeZone:'America/New_York'});expect(new Headers(init.headers).get('x-cl-session')).toBe('question-session')
})
