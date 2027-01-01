/**
 * The source-read projection is a committed metadata snapshot: a fork commit
 * landing mid-request makes verify() refuse the stale snapshot with the named
 * 503 "Source metadata is stale; refresh the projection before establishing a
 * result." (SourceReadService.ts). GET /records/:id must refresh the projection
 * and retry once instead of surfacing that transient as a failure, and a
 * still-stale read must propagate as its typed 503 — never a 500 that
 * misreports the failure class.
 *
 * Why this exists: the full-UI lifecycle e2e caught two page reads landing in
 * a fork window and surfacing as 500 INTERNAL_ERROR (the honesty gate forbids
 * any 5xx). The underlying error was the documented fail-closed 503; the
 * handler's catch-all 500 was the lie, and the missing projection refresh was
 * the transient's only honest exit.
 */
import {describe,it,expect} from 'vitest';
import type {FastifyRequest,FastifyReply} from 'fastify';
import type {RecordEnvelope,RecordStore} from '../../store/types.js';
import {createRecordHandlers} from './RecordHandlers.js';
import {ReadAccessError} from '../../security/SourceReadService.js';

const SCHEMA_ID='https://computable-lab.com/schema/computable-lab/labware-definition.schema.yaml';
const ID='lbw-def-generic-96-well-plate';
const stored=():RecordEnvelope=>({recordId:ID,schemaId:SCHEMA_ID,payload:{kind:'labware-definition',id:'96-well-plate'},meta:{kind:'labware-definition',path:'records/labware-definition/lbw-def-generic-96-well-plate.yaml'}});
const okStore={async get(){return stored()},async list(){return[]},async create(){return{success:true}},async update(){return{success:true}},async delete(){return{success:true}}};
const staleError=()=>new ReadAccessError('Source metadata is stale; refresh the projection before establishing a result.',503);
/** Fake source-read service handing out queued views; each view's store.get
 *  behaves per the queued behaviour list (throw or resolve). */
function fakeSourceReads(behaviours:Array<'ok'|'stale'|'boom'>,gated?:{isStale:()=>boolean}){
 let call=0;
 const views=behaviours.map(behaviour=>({
  ids:new Set([ID]),
  store:{
   async get(){
    // A gated view stays stale until the projection is rebuilt (the fake
    // indexManager's rebuild flips the gate) — modelling a metadata cache
    // that lags the repo head until something rescans the repo.
    if(gated?.isStale())throw staleError();
    if(behaviour==='stale')throw staleError();
    if(behaviour==='boom')throw new Error('projection exploded');
    return stored();
   },
   async list(){return[]},
   async create(){return{success:true}},
   async update(){return{success:true}},
   async delete(){return{success:true}},
  },
  canRead:async()=>true,
 }));
 return {
  service:{async view(){return views[Math.min(call++,views.length-1)]}},
  get calls(){return call},
 };
}
/** Reads stay open to a resolved local user (the e2e's x-user-id actor). */
const securityOptions=(service:unknown)=>({
 sourceReads:service as never,
 identityService:{resolveRequestUser:async()=>({userId:'USR-STALE',isSystem:false})},
});
async function getRecord(handlers:ReturnType<typeof createRecordHandlers>,id:string){
 const reply={statusCode:200,status(code:number){this.statusCode=code;return this}}as unknown as FastifyReply;
 const request={params:{id},query:{},method:'GET'}as unknown as FastifyRequest;
 return handlers.getRecord(request,reply).then(body=>({body,status:reply.statusCode}));
}
const object=(value:unknown):Record<string,any>=>value&&typeof value==='object'?value as Record<string,any>:{};
describe('GET /records/:id — a stale source projection refreshes and retries, never lies about its class',()=>{
 it('refreshes the projection and retries once when a fork commit lands mid-request',async()=>{
  const sourceReads=fakeSourceReads(['stale','ok']);
  const{body,status}=await getRecord(createRecordHandlers(okStore as unknown as RecordStore,undefined,undefined,undefined,undefined,undefined,securityOptions(sourceReads.service)),ID);
  expect(status).toBe(200);
  expect(object(body).record?.recordId, 'the refreshed projection serves the record').toBe(ID);
  // Without the refresh-and-retry the first (stale) view's refusal ends the
  // request and no further view is ever minted; canAccess also reads a view,
  // so the refresh is proven by >=2 mints rather than an exact count.
  expect(sourceReads.calls, 'the transient costs a projection refresh and retry').toBeGreaterThanOrEqual(2);
 },30000);
 it('propagates a still-stale read as its typed 503, never a 500',async()=>{
  const{body,status}=await getRecord(createRecordHandlers(okStore as unknown as RecordStore,undefined,undefined,undefined,undefined,undefined,securityOptions(fakeSourceReads(['stale','stale']).service)),ID);
  expect(status).toBe(503);
  expect(String(object(body).message)).toContain('Source metadata is stale');
 },30000);
 it('rebuilds the projection before retrying when the metadata cache lags the repo head',async()=>{
  let rebuilt=false;
  const sourceReads=fakeSourceReads(['ok'],{isStale:()=>!rebuilt});
  const indexManager={rebuild:async()=>{rebuilt=true}};
  const{status}=await getRecord(createRecordHandlers(okStore as unknown as RecordStore,indexManager as never,undefined,undefined,undefined,undefined,securityOptions(sourceReads.service)),ID);
  // Re-minting the view alone re-reads the stale cache and would end in the
  // honest 503; only a projection rebuild (rescan of the repo snapshot,
  // cache republish) lets the retry catch up.
  expect(status, 'the refresh-and-retry rebuilds the projection so it catches up').toBe(200);
 },30000);
 it('keeps 500 INTERNAL_ERROR for genuine unknown read failures',async()=>{
  const{status}=await getRecord(createRecordHandlers(okStore as unknown as RecordStore,undefined,undefined,undefined,undefined,undefined,securityOptions(fakeSourceReads(['boom']).service)),ID);
  expect(status).toBe(500);
 },30000);
});