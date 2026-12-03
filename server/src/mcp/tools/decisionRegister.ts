import type { AppContext } from '../../server.js';
import { recordDecision, RecordDecisionError } from '../../transactions/recordOperation.js';
import { dualRegister } from './dualRegister.js';
import { errorResult, jsonResult } from '../helpers.js';
import type { McpServer, ToolCallback } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToolRegistry } from '../../ai/ToolRegistry.js';
import type { z } from 'zod';
import {randomUUID} from 'node:crypto';
import {currentReadActor} from '../../security/SourceReadService.js';
import {currentAction} from '../../provenance/ActionContext.js';

const writes = new Set(['record_create','record_update','record_delete','library_promote','ownership_policy_update','tree_file_record']);
class ToolRefused extends Error {constructor(readonly result:any){super('Tool decision refused.');}}
/** The stdio/legacy tool surface is explicitly a service principal. HTTP authoring binds its session actor. */
export function decisionRegister<T extends Record<string,z.ZodTypeAny>>(ctx:AppContext,server:McpServer,registry:ToolRegistry|undefined,name:string,description:string,shape:T,handler:ToolCallback<T>):void {
  // These registered mutation shapes all take arguments; the SDK also permits zero-argument callbacks.
  const wrapped=(async(args:any,extra:any)=>{
    const execute=()=>recordDecision(ctx.store,{input:args,message:'MCP '+name},async()=>{
      const result=await handler(args,extra);
      let refused=Boolean(result.isError);
      for(const item of result.content??[])if(item.type==='text'&&typeof item.text==='string'){
        try{const value=JSON.parse(item.text);if(value&&typeof value==='object'&&(value.success===false||value.ok===false))refused=true;}catch{}
      }
      if(refused)throw new ToolRefused(result);
      return result;
    });
    try{
      const provenance=ctx.actionProvenance,actor=currentReadActor()?.userId??currentAction()?.actor;
      // Unbound service/stdio calls remain an explicit legacy coverage gap.
      if(!actor||!provenance?.admits('mcp-decision'))return await execute();
      return await provenance.withOperation(actor,{component:'mcp',operation:name,key:randomUUID(),origin:'api',values:args},()=>ctx.store.withActor!(actor,async()=>{
        const result=await execute();
        for(const item of result.content??[])if(item.type==='text'){
          let value:Record<string,unknown>;try{value=JSON.parse(item.text);}catch{continue;}
          const env=(value.envelope??value.record) as {recordId?:string}|undefined;
          const id=env?.recordId??(typeof args.recordId==='string'?args.recordId:undefined);
          if(id)await provenance.bindCurrent('record/'+id);
        }
        return result;
      }));
    }catch(error){
      if(error instanceof ToolRefused)return error.result;
      if(error instanceof RecordDecisionError)return jsonResult({error:error.message,transaction:error.transaction});
      return errorResult((error as Error).message);
    }
  }) as unknown as ToolCallback<T>;
  dualRegister(server,registry,name,description,shape,writes.has(name)?wrapped:handler);
}
