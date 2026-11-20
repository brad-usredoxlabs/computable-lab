import {z} from 'zod';
import type {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import type {AppContext} from '../../server.js';
import type {ToolRegistry} from '../../ai/ToolRegistry.js';
import {dualRegister} from './dualRegister.js';
import {discoverComponents} from '../../agent-runtime/ComponentCatalogue.js';

export function registerComponentCatalogueTool(server:McpServer,ctx:AppContext,registry?:ToolRegistry){
 dualRegister(server,registry,'component_catalogue','Read Conversation Controller component contracts, typed inputs/outputs, prerequisites, native review and installation availability. Does not start tasks, authorize actions, save records or run engines.',{
  query:z.string().max(200).optional(),componentId:z.string().regex(/^[a-z][a-z0-9-]*$/).optional(),availability:z.enum(['all','installed']).optional(),
 },async args=>{
  try{return {content:[{type:'text' as const,text:JSON.stringify(await discoverComponents(ctx,args))}]};}
  catch(error){return {isError:true,content:[{type:'text' as const,text:error instanceof Error?error.message:'Component discovery unavailable.'}]};}
 });
}
