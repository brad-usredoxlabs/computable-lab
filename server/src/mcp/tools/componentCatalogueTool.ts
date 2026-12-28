import { componentInventory, installedBundles, previewRequest, previewHelp } from '../../compiler/bundles.js';
import {z} from 'zod';
import type {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import type {AppContext} from '../../server.js';
import type {ToolRegistry} from '../../ai/ToolRegistry.js';
import {dualRegister} from './dualRegister.js';
import {discoverComponents} from '../../agent-runtime/ComponentCatalogue.js';
import {loadDefaultSurfacesRegistry} from '../../surfaces/surfaces.js';
import {boundedDiscovery,contractTool,createSurfaceDiscovery,discoveryPolicy,lookupTool} from '../../ai/surfaceDiscovery.js';

const sections=Object.keys(discoveryPolicy.sections) as [string,...string[]];
/** Shared read-only lookup. MCP and in-process chat build the same resolver over
 * the same registry and catalogue, so equivalent requests agree by construction. */
function discoveryFor(ctx:AppContext){
 let resolver:ReturnType<typeof createSurfaceDiscovery>|undefined;
 return()=>resolver??=createSurfaceDiscovery(loadDefaultSurfacesRegistry(ctx.schemaDir),()=>discoverComponents(ctx,{view:'contracts'}));
}
const text=(value:unknown)=>({content:[{type:'text' as const,text:typeof value==='string'?value:JSON.stringify(value)}]});
/** Neither tool accepts an argument it does not declare, so an execution or
 * identity attempt is refused rather than silently dropped. */
const only=(args:Record<string,unknown>,allowed:readonly string[])=>
 Object.keys(args).every(key=>allowed.includes(key));
const failure=(error:unknown)=>({isError:true,content:[{type:'text' as const,text:error instanceof Error?error.message:'Component discovery unavailable.'}]});

/** Migration note for existing MCP callers: `query`, `componentId` and
 * `availability` keep returning the full administrative catalogue. Section
 * inspection now goes through `ids` + `section`, which returns only the declared
 * fields of the named sections with a per-component revision, and is bounded by
 * the same response budget as the in-process chat tool. */
export function registerComponentCatalogueTool(server:McpServer,ctx:AppContext,registry?:ToolRegistry){
 const discovery=discoveryFor(ctx);
 const bundles=installedBundles();
 dualRegister(server,registry,'preview_component',previewHelp,previewRequest.shape,async args=>{
  const result=await bundles.request(args);
  return {...text(result),...('diagnostics' in result && result.diagnostics?{isError:true}:{})};
 });
 dualRegister(server,registry,'component_catalogue','Read declared Conversation Controller component sections by component or surface ID. Returns canonical IDs, the requested fields and a revision per component; unknown IDs are reported and oversized reads are refused. Use view=inventory alone for native, reserved and preview declarations. Omit ids/section for the full administrative catalogue. Read-only: does not start tasks, authorize actions, save records or run engines.',{
  ids:z.array(z.string().min(1).max(160)).max(discoveryPolicy.batchSize).optional(),
  section:z.enum(sections).optional(),
  view:z.enum(['contracts','inventory']).optional(),
  query:z.string().max(200).optional(),componentId:z.string().regex(/^[a-z][a-z0-9-]*$/).optional(),availability:z.enum(['all','installed']).optional(),
 },async args=>{
  try{
   if(!only(args,['ids','section','view','query','componentId','availability']))return failure(new Error('Unknown component_catalogue argument.'));
   if(args.view==='inventory')return only(args,['view'])?text(componentInventory()):failure(new Error('Use inventory on its own.'));
   // Section inspection shares the chat implementation, parser and budget.
   if(args.ids!==undefined||args.section!==undefined)
    return text(boundedDiscovery(await discovery().read(contractTool.function.name,{ids:args.ids,section:args.section})));
   return text(await discoverComponents(ctx,{...(args.view?{view:args.view}:{}),...(args.query!==undefined?{query:args.query}:{}),...(args.componentId!==undefined?{componentId:args.componentId}:{}),...(args.availability!==undefined?{availability:args.availability}:{})}));
  }
  catch(error){return failure(error);}
 });
 dualRegister(server,registry,lookupTool.function.name,discoveryPolicy.surfaceTool+' Registered destinations only. Read-only: does not open a surface or start a task.',{
  query:z.string().min(1).max(256).optional(),ids:z.array(z.string().min(1).max(160)).max(discoveryPolicy.batchSize).optional(),
 },async args=>{
  try{
   if(!only(args,['query','ids']))return failure(new Error('Unknown lookup_surfaces argument.'));
   if(args.query===undefined&&args.ids===undefined)return failure(new Error('Provide a query or registered IDs.'));
   return text(boundedDiscovery(discovery().resolve(args.query!==undefined?{query:args.query}:{ids:args.ids!})));
  }
  catch(error){return failure(error);}
 });
}