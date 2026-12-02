import {describe,it,expect,vi} from 'vitest';
import {SourceReadService,withReadActor} from '../security/SourceReadService.js';
import {GraphEdgeIndex} from './GraphEdgeIndex.js';
import {GraphQueryEngine} from './GraphQueryEngine.js';
import {authorizedGraphView} from './AuthorizedGraphView.js';

const records = new Map<string,any>([
 ['A',{recordId:'A',schemaId:'x',payload:{kind:'material',name:'visible'}}],
 ['B',{recordId:'B',schemaId:'x',payload:{kind:'material',name:'secret'}}],
 ['C',{recordId:'C',schemaId:'x',payload:{kind:'material',name:'visible'}}],
 ['REL',{recordId:'REL',schemaId:'x',payload:{kind:'relationship'}}],
]);
function fixture(){
 const policies = new Map(['A','B','C','REL'].map(id=>[id,{recordId:`ACL-${id}`,schemaId:'x',payload:{kind:'access-policy',recordId:`ACL-${id}`,resourceRef:{id},ownerUserId:id==='B'||id==='REL'?'bob':'alice',visibility:'private',grants:[]}}]));
 const get=vi.fn(async(id:string)=>records.get(id)??null);
 const store:any={get,list:vi.fn(async(q:any)=>q?.kind==='access-policy'?[...policies.values()]:[])};
 const metadata:any={query:async()=>[...records.values()].map(e=>({recordId:e.recordId,schemaId:'x',kind:e.payload.kind,title:e.payload.name,path:'x',status:'filed'})),get:async(id:string)=>(await metadata.query()).find((e:any)=>e.recordId===id)??null};
 const access=new SourceReadService(store,metadata);
 const index=GraphEdgeIndex.inMemory();
 for(const e of records.values())index.addNode({id:e.recordId,type:e.payload.kind,label:e.payload.name??e.recordId});
 index.addNode({id:'well:B:p:A1',type:'well',label:'secret well',source:{recordId:'B'}});
 index.addEdge({source:'A',verb:'refers_to',target:'B',provenance:{recordId:'A'}});
 index.addEdge({source:'B',verb:'refers_to',target:'C',provenance:{recordId:'B'}});
 index.addEdge({source:'A',verb:'uses',target:'C',provenance:{recordId:'REL'}});
 return {access,index,policies,get,store};
}
describe('authorized retrieval',()=>{
 it('requires a trusted actor, never a model argument',async()=>{const {access}=fixture();await expect(access.view()).rejects.toThrow(/actor/i);});
 it('filters nodes, private intermediates and edge owners before every graph operation',async()=>{
 const {access,index,get}=fixture();
 await withReadActor({userId:'alice'},async()=>{
  const view=await access.view();const engine=new GraphQueryEngine({index:await authorizedGraphView(index,view),store:view.store});
  expect((await engine.execute({op:'find',type:'material'})).objects.map(n=>n.id)).toEqual(['A','C']);
  expect((await engine.execute({op:'get',objectId:'B'})).summary.count).toBe(0);
  expect((await engine.execute({op:'find',type:'well'})).summary.count).toBe(0);
  expect((await engine.execute({op:'get',objectId:'A'})).relationships).toEqual([]);
  expect((await engine.execute({op:'path',from:'A',to:'C',maxDepth:3})).relationships).toEqual([]);
  expect((await engine.execute({op:'lineage',object:'A',direction:'down',depth:3})).objects).toEqual([]);
  expect((await engine.execute({op:'traverse',start:'A',relationship:'refers_to',depth:3})).objects.map(n=>n.id)).toEqual(['A']);
  expect((await engine.execute({op:'neighborhood',objects:['A'],depth:3})).objects.map(n=>n.id)).toEqual(['A']);
  expect((await engine.execute({op:'aggregate',query:{op:'find',type:'material'},measures:[{name:'total',field:'id',op:'count'}]})).summary.count).toBe(2);
  expect((await engine.execute({op:'resolve',term:'secret',type:'material'})).objects).toEqual([]);
  expect((await engine.execute({op:'exists',query:{op:'find',type:'material',where:[{field:'name',operator:'=',value:'secret'}]}})).summary.count).toBe(0);
 });
 expect(get.mock.calls.some(([id])=>id==='B')).toBe(false);
 index.close();
 });
 it('rechecks permissions on the next read without loading any source bodies',async()=>{
 const {access,policies,get,index}=fixture();
 await withReadActor({userId:'bob'},async()=>{expect(await (await access.view()).canRead('B')).toBe(true);});
 policies.get('B')!.payload.ownerUserId='alice';
 await withReadActor({userId:'bob'},async()=>{expect(await (await access.view()).canRead('B')).toBe(false);});
 expect(get).not.toHaveBeenCalled();index.close();
 });
 it('refuses stale source metadata and cannot replace a native owner with another concurrent actor',async()=>{
  const {access,store,index}=fixture();
  const facade=access.contextualStore('alice','alice');
  await withReadActor({userId:'bob'},async()=>{expect(await facade.get('B')).toBeNull();expect(await facade.get('A')).toMatchObject({recordId:'A'});});
  const stale=new SourceReadService(store,{query:async()=>[],isCurrent:async()=>false});
  await expect(withReadActor({userId:'alice'},()=>stale.view())).rejects.toThrow(/stale/);index.close();
 });

});
