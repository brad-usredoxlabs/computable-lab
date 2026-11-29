import { describe, expect, it, afterEach } from 'vitest';
import { z } from 'zod';
import { recordHarness, BASE } from '../../contracts/recordHarness.js';
import { ToolRegistry } from '../../ai/ToolRegistry.js';
import { decisionRegister } from './decisionRegister.js';
import { jsonResult } from '../helpers.js';
let h:Awaited<ReturnType<typeof recordHarness>>;
afterEach(async()=>{await h?.close();});
describe('MCP record decisions',()=>{
 it('rolls back a structured refusal while retaining validation details',async()=>{
  h=await recordHarness();const registry=new ToolRegistry();
  const refused=jsonResult({success:false,validation:{errors:[{path:'/source',message:'Source required'}]}});
  decisionRegister(h.ctx,{tool(){}} as never,registry,'record_create','Create fixture',{id:z.string()},async({id})=>{
   await h.ctx.store.create({envelope:{recordId:id,schemaId:BASE+'study.schema.yaml',payload:{kind:'study',recordId:id,title:id,shortSlug:'mcp-fixture'}}});
   return refused;
  });
  expect(await registry.get('record_create')!.handler({id:'STU-MCP-REFUSED'})).toEqual(refused);expect(await h.ctx.store.get('STU-MCP-REFUSED')).toBeNull();
 });
 it('uses the authenticated context actor when invoked within a prepared operation',async()=>{
  h=await recordHarness();const registry=new ToolRegistry();
  decisionRegister(h.ctx,{tool(){}} as never,registry,'record_create','Create fixture',{id:z.string()},async({id})=>{
   const result=await h.ctx.store.create({envelope:{recordId:id,schemaId:BASE+'study.schema.yaml',payload:{kind:'study',recordId:id,title:id,shortSlug:'mcp-fixture'}}});
   return jsonResult({success:result.success,actor:h.ctx.store.operationActor?.()});
  });
  const {prepareRecordDecision}=await import('../../transactions/recordOperation.js');
  const value=await prepareRecordDecision(h.ctx.store,{actorId:'USR-CONTRACT',input:{},message:'Prepared MCP decision'},()=>registry.get('record_create')!.handler({id:'STU-MCP-PREPARED'}));
  expect(JSON.parse((value.content[0]as {text:string}).text)).toMatchObject({success:true,actor:'USR-CONTRACT'});expect(await h.ctx.store.get('ACL-STU-MCP-PREPARED')).toBeTruthy();
 });
});
